package clean

import "path/filepath"

// The Linux tables exist so the engine can be developed and tested where
// the Mac paths do not exist. They mirror the macOS layout with XDG paths.

// cachesDir is the folder whose children are the app caches.
func cachesDir(home string) string { return filepath.Join(home, ".cache") }

// homebrewCache is where Homebrew (Linuxbrew) keeps its downloads and locks.
func homebrewCache(home string) string { return filepath.Join(cachesDir(home), "Homebrew") }

// DefaultTrashDir is the user's Trash folder (the files part of the
// freedesktop Trash).
func DefaultTrashDir(home string) string {
	return filepath.Join(home, ".local", "share", "Trash", "files")
}

func moduleRoots(id, home string) []Root {
	j := func(parts ...string) string { return filepath.Join(append([]string{home}, parts...)...) }
	switch id {
	case ModCaches:
		return []Root{{Path: cachesDir(home), Kind: RootChildren, Contents: true}}
	case ModLogs:
		return []Root{
			{Path: j(".local", "state", "log"), Kind: RootChildren},
			{Path: j(".xsession-errors"), Kind: RootSelf},
		}
	case ModInstallers:
		return []Root{{Path: j("Downloads"), Kind: RootFiles, Exts: installerExts, AgeLimit: true}}
	case ModDevCaches:
		var roots []Root
		for _, p := range []string{
			homebrewCache(home),
			j(".npm", "_cacache"),
			j(".cache", "yarn"),
			j(".local", "share", "pnpm", "store"),
			j(".cache", "pip"),
			j(".cache", "go-build"),
			j(".cargo", "registry", "cache"),
		} {
			// Homebrew: contents only, so a running brew keeps its locks
			// folder (moveContents skips what ProtectReason names).
			roots = append(roots, Root{Path: p, Kind: RootSelf, Contents: p == homebrewCache(home)})
		}
		return roots
	case ModTrash:
		return []Root{{Path: DefaultTrashDir(home), Kind: RootTrash}}
	}
	return nil
}
