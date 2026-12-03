package clean

import (
	"os"
	"path/filepath"
	"strings"
)

// installerExts are the Downloads files the installers module lists.
var installerExts = []string{".dmg", ".pkg", ".zip"}

// protectedCacheNames are cache folders that are never listed and never
// touched: system services keep live state there (iCloud, CloudKit,
// Safari, HomeKit, accounts, Photos, Music), and removing it can sign
// the user out or trigger long re-syncs. Patterns use filepath.Match.
var protectedCacheNames = []string{
	"com.apple.bird",
	"CloudKit",
	"com.apple.Safari*",
	"com.apple.HomeKit",
	"com.apple.akd",
	"com.apple.cloudphotod",
	"com.apple.Music",
	"com.apple.iCloudHelper",
	"com.apple.nsurlsessiond",
}

// skippedNames are folder bookkeeping files that are not worth listing.
var skippedNames = map[string]bool{".DS_Store": true, ".localized": true}

// ProtectedCacheName reports whether a child of the caches folder is on
// the protected list.
func ProtectedCacheName(name string) bool {
	for _, pat := range protectedCacheNames {
		if ok, _ := filepath.Match(pat, name); ok {
			return true
		}
	}
	return false
}

// isHomebrewLock reports whether path is one of Homebrew's lock files or
// its locks folder: removing a lock under a running brew corrupts it.
func isHomebrewLock(home, path string) bool {
	hb := homebrewCache(home)
	if !isWithin(hb, path) || path == hb {
		return false
	}
	rel, _ := filepath.Rel(hb, path)
	for _, part := range strings.Split(rel, string(filepath.Separator)) {
		if part == "locks" || strings.HasSuffix(part, ".lock") {
			return true
		}
	}
	return false
}

// isWithin reports whether path equals dir or is below it. Both must be
// clean absolute paths.
func isWithin(dir, path string) bool {
	if path == dir {
		return true
	}
	return strings.HasPrefix(path, dir+string(filepath.Separator))
}

// firstLinkBelow walks from home down to path and returns the first
// component below home that is a symbolic link, if any. The engine never
// follows links: a root or a parent that is a link (a cache folder moved
// to another disk, say) would otherwise let a path that reads as inside
// the home folder reach outside it. A component that cannot be examined
// is not reported here; the caller's own Lstat says what is wrong with
// it. The home folder itself is not checked: it is where the engine
// starts from.
func firstLinkBelow(home, path string) (link string, found bool) {
	rel, err := filepath.Rel(home, path)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", false
	}
	cur := home
	for _, part := range strings.Split(rel, string(filepath.Separator)) {
		cur = filepath.Join(cur, part)
		info, err := os.Lstat(cur)
		if err != nil {
			return "", false
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return cur, true
		}
	}
	return "", false
}

// ProtectReason says why path must not be touched, or "" if it may be.
// It checks the home boundary, the protected cache names, Homebrew's
// locks and, on disk, whether the path or any folder between it and the
// home folder is a symbolic link.
func ProtectReason(home, path string) string {
	if !filepath.IsAbs(path) || path != filepath.Clean(path) {
		return "not a clean absolute path"
	}
	if home == "" || !isWithin(home, path) || path == home {
		return "outside the home folder"
	}
	if skippedNames[filepath.Base(path)] {
		return "folder bookkeeping file"
	}
	if filepath.Dir(path) == cachesDir(home) && ProtectedCacheName(filepath.Base(path)) {
		return "protected system cache"
	}
	if isHomebrewLock(home, path) {
		return "Homebrew lock"
	}
	if link, ok := firstLinkBelow(home, path); ok {
		if link == path {
			return "symbolic link"
		}
		return "inside a symbolic link"
	}
	return ""
}

// appBundleForbidden are the places an app bundle is never removed
// from, whatever the snapshot says: the system's own apps, and other
// volumes (their Trash is not ours, and a network share may be shared).
var appBundleForbidden = []string{"/System", "/Volumes", "/Library", "/usr", "/bin", "/sbin", "/etc"}

// firstLinkOnPath walks from the root of the file system down to path
// and returns the first component that is a symbolic link, if any.
// It is the out-of-home twin of firstLinkBelow, for the one path an
// uninstall touches outside the home folder.
func firstLinkOnPath(path string) (link string, found bool) {
	cur := string(filepath.Separator)
	for _, part := range strings.Split(strings.TrimPrefix(path, cur), string(filepath.Separator)) {
		if part == "" {
			continue
		}
		cur = filepath.Join(cur, part)
		info, err := os.Lstat(cur)
		if err != nil {
			return "", false
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return cur, true
		}
	}
	return "", false
}

// appBundleReason says why path cannot be the .app bundle of an
// uninstall, or "" if it can: it must be a clean absolute path whose
// last element ends in ".app", a directory (not a link, and under no
// link), and not inside the system folders or another volume. It is the
// only kind of path the engine ever removes outside the home folder.
func appBundleReason(path string) string {
	if !filepath.IsAbs(path) || path != filepath.Clean(path) {
		return "not a clean absolute path"
	}
	if filepath.Ext(path) != ".app" || filepath.Dir(path) == string(filepath.Separator) {
		return "not an app bundle"
	}
	for _, dir := range appBundleForbidden {
		if isWithin(dir, path) {
			return "inside " + dir
		}
	}
	if link, ok := firstLinkOnPath(path); ok {
		if link == path {
			return "symbolic link"
		}
		return "inside a symbolic link"
	}
	info, err := os.Lstat(path)
	if err != nil {
		return err.Error()
	}
	if !info.IsDir() {
		return "not a folder"
	}
	return ""
}

// appProtectReason is ProtectReason for the items of an uninstall
// snapshot: the one path outside the home folder that may be touched is
// the app bundle the snapshot names, and it must still be a plain .app
// folder; everything else is held to the usual home-folder rules.
func appProtectReason(scan ScanSnapshot, path string) string {
	if scan.App.Path != "" && path == scan.App.Path {
		return appBundleReason(path)
	}
	return ProtectReason(scan.Home, path)
}

// rootOf finds the root among roots that lists path, the way the scan
// would: as a direct child for RootChildren and RootFiles roots, as the
// root itself for RootSelf and RootTrash. The sanity rule "a path is only
// touched if it is inside a root of the scan that listed it" is this.
func rootOf(path string, roots []Root) (Root, bool) {
	for _, r := range roots {
		switch r.Kind {
		case RootChildren, RootFiles:
			if filepath.Dir(path) == r.Path && path != r.Path {
				return r, true
			}
		case RootSelf, RootTrash:
			if path == r.Path {
				return r, true
			}
		}
	}
	return Root{}, false
}
