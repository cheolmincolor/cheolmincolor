package apps

import (
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// RelatedFile is one path that belongs to an app: the bundle itself or
// something it left in the Library folder.
type RelatedFile struct {
	Path     string    `json:"path"`
	Category string    `json:"category"` // one of the Category* ids
	Bytes    int64     `json:"bytes"`
	Files    int       `json:"files"`
	Modified time.Time `json:"modified"`
	Safe     bool      `json:"safe"` // selected by default
}

// Categories of related files: stable ids the UI translates.
const (
	CategoryApp       = "app"       // the .app bundle
	CategorySupport   = "support"   // Application Support
	CategoryCache     = "cache"     // Caches, HTTPStorages, WebKit
	CategoryPrefs     = "prefs"     // Preferences
	CategoryContainer = "container" // Containers, Group Containers
	CategoryLogs      = "logs"      // Logs
	CategoryState     = "state"     // Saved Application State
	CategoryLogin     = "login"     // LaunchAgents
	CategoryOther     = "other"     // Cookies, Application Scripts
)

// systemLibrary is the system-wide Library folder, whose entries are
// only counted (they need an administrator to remove).
const systemLibrary = "/Library"

// Related finds the files of a under the user's Library folder: the
// bundle first (CategoryApp), then every candidate location that
// exists. Names are compared to the bundle id, the app name and the
// bundle's folder name, case-insensitively and whole: "Mail" never
// matches "MailMate", nor "com.foo.app" "com.foo.app2". Symbolic links
// are not listed. Files are safe (selected by default) when the app has
// a bundle id; an app matched by name alone has them listed unselected.
//
// adminOnly lists the matching paths under /Library, which the engine
// leaves alone: removing them needs an administrator.
func Related(home string, a App) (files []RelatedFile, adminOnly []string, err error) {
	return related(home, systemLibrary, a)
}

// related is Related with the system Library folder as a parameter, so
// tests can supply one.
func related(home, sysLib string, a App) ([]RelatedFile, []string, error) {
	if home == "" || !filepath.IsAbs(home) {
		return nil, nil, errors.New("no home folder")
	}
	home = filepath.Clean(home)
	if a.Path == "" || !filepath.IsAbs(a.Path) {
		return nil, nil, errors.New("the app has no path")
	}
	bundle := filepath.Clean(a.Path)
	info, err := os.Lstat(bundle)
	if err != nil {
		return nil, nil, err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return nil, nil, errors.New(bundle + ": symbolic link")
	}
	if !info.IsDir() {
		return nil, nil, errors.New(bundle + ": not a folder")
	}
	safe := a.ID != ""
	files := []RelatedFile{entry(bundle, CategoryApp, safe)}
	names := matchNames(a)
	seen := map[string]bool{bundle: true}
	for _, c := range userCandidates(filepath.Join(home, "Library"), a.ID, names) {
		for _, path := range c.find() {
			if seen[path] {
				continue
			}
			seen[path] = true
			if li, err := os.Lstat(path); err != nil || li.Mode()&os.ModeSymlink != 0 {
				continue
			}
			files = append(files, entry(path, c.category, safe))
		}
	}
	adminOnly := []string{}
	for _, c := range systemCandidates(sysLib, a.ID, names) {
		for _, path := range c.find() {
			if seen[path] {
				continue
			}
			seen[path] = true
			adminOnly = append(adminOnly, path)
		}
	}
	sort.Strings(adminOnly)
	return files, adminOnly, nil
}

// entry measures path into a RelatedFile.
func entry(path, category string, safe bool) RelatedFile {
	bytes, files, modified, _ := measure(path)
	return RelatedFile{Path: path, Category: category, Bytes: bytes, Files: files, Modified: modified, Safe: safe}
}

// matchNames are the plain names an app's files may be filed under: the
// name from its plist and its folder name, deduplicated.
func matchNames(a App) []string {
	var names []string
	for _, n := range []string{a.Name, folderName(a.Path)} {
		n = strings.TrimSpace(n)
		if n == "" {
			continue
		}
		dup := false
		for _, have := range names {
			if strings.EqualFold(have, n) {
				dup = true
			}
		}
		if !dup {
			names = append(names, n)
		}
	}
	return names
}

// candidate is one place to look and the rule its entries must match.
type candidate struct {
	dir      string
	category string
	id       string // the bundle id, listed first among the matches
	match    func(name string) bool
}

// find lists the entries of the candidate folder that match: the one
// named exactly after the bundle id first, the rest in directory order.
func (c candidate) find() []string {
	entries, err := os.ReadDir(c.dir)
	if err != nil {
		return nil
	}
	var out []string
	for _, e := range entries {
		if c.match(e.Name()) {
			out = append(out, filepath.Join(c.dir, e.Name()))
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		return c.id != "" && strings.EqualFold(filepath.Base(out[i]), c.id) && !strings.EqualFold(filepath.Base(out[j]), c.id)
	})
	return out
}

// Matching rules. All are whole-name comparisons, case-insensitive,
// with the bundle id or a name as one unit: a longer id or name that
// merely begins with it never matches.

// equalsAny: the entry is exactly one of the names.
func equalsAny(names ...string) func(string) bool {
	return func(entry string) bool {
		for _, n := range names {
			if n != "" && strings.EqualFold(entry, n) {
				return true
			}
		}
		return false
	}
}

// idWithExt: "<id>.<ext>" with exactly one extension, like
// "<id>.plist" or "<id>.sfl2"; "<id>" alone or "<id>2.plist" do not match.
func idWithExt(id string) func(string) bool {
	return func(entry string) bool {
		if id == "" || len(entry) <= len(id)+1 || !strings.EqualFold(entry[:len(id)], id) || entry[len(id)] != '.' {
			return false
		}
		return !strings.Contains(entry[len(id)+1:], ".")
	}
}

// idDotPlist: "<id>.plist" or "<id>.<one segment>.plist", as ByHost
// ("<id>.<host uuid>.plist") and LaunchAgents ("<id>.helper.plist")
// name their files. The segment holds no dot: a file of another app
// whose bundle id extends this one ("com.google.Chrome.canary.<uuid>"
// next to "com.google.Chrome.<uuid>") is not swept in.
func idDotPlist(id string) func(string) bool {
	return func(entry string) bool {
		if id == "" || !strings.HasSuffix(strings.ToLower(entry), ".plist") {
			return false
		}
		if len(entry) <= len(id) || !strings.EqualFold(entry[:len(id)], id) || entry[len(id)] != '.' {
			return false
		}
		rest := strings.TrimSuffix(strings.ToLower(entry[len(id)+1:]), ".plist") // "plist" | "<uuid>" | "helper" | "canary.helper"
		return !strings.Contains(rest, ".")
	}
}

// idWithSuffix: "<id><suffix>" exactly, like "<id>.savedState" or
// "<id>.binarycookies".
func idWithSuffix(id, suffix string) func(string) bool {
	return func(entry string) bool {
		return id != "" && strings.EqualFold(entry, id+suffix)
	}
}

// groupContainer: a Group Containers folder is "<team id>.<group>",
// and the group is the bundle id or "group.<bundle id>". So the entry
// matches when it is the id itself, or ends in "." followed by the id:
// "ABC123.com.vendor.app", "group.com.vendor.app",
// "ABC123.group.com.vendor.app". "ABC123.com.vendor.app2" and
// "ABC123.xcom.vendor.app" do not match.
func groupContainer(id string) func(string) bool {
	return func(entry string) bool {
		if id == "" {
			return false
		}
		if strings.EqualFold(entry, id) {
			return true
		}
		suffix := "." + id
		return len(entry) > len(suffix) && strings.EqualFold(entry[len(entry)-len(suffix):], suffix)
	}
}

// userCandidates are the locations under ~/Library, in the order the
// spec lists them.
func userCandidates(lib, id string, names []string) []candidate {
	j := func(parts ...string) string { return filepath.Join(append([]string{lib}, parts...)...) }
	idOrNames := append([]string{id}, names...)
	return []candidate{
		{j("Application Support"), CategorySupport, id, equalsAny(idOrNames...)},
		{j("Caches"), CategoryCache, id, equalsAny(idOrNames...)},
		{j("Preferences"), CategoryPrefs, id, idWithExt(id)}, // <id>.plist, <id>.sfl2 and the like
		{j("Preferences", "ByHost"), CategoryPrefs, id, idDotPlist(id)},
		{j("Containers"), CategoryContainer, id, equalsAny(id)},
		{j("Group Containers"), CategoryContainer, id, groupContainer(id)},
		{j("Logs"), CategoryLogs, id, equalsAny(idOrNames...)},
		{j("Saved Application State"), CategoryState, id, idWithSuffix(id, ".savedState")},
		{j("HTTPStorages"), CategoryCache, id, equalsAny(id)},
		{j("WebKit"), CategoryCache, id, equalsAny(id)},
		{j("Cookies"), CategoryOther, id, idWithSuffix(id, ".binarycookies")},
		{j("LaunchAgents"), CategoryLogin, id, idDotPlist(id)},
		{j("Application Scripts"), CategoryOther, id, equalsAny(id)},
	}
}

// systemCandidates are the same kinds of location under /Library. They
// are only reported, never touched.
func systemCandidates(lib, id string, names []string) []candidate {
	j := func(parts ...string) string { return filepath.Join(append([]string{lib}, parts...)...) }
	idOrNames := append([]string{id}, names...)
	return []candidate{
		{j("Application Support"), CategorySupport, id, equalsAny(idOrNames...)},
		{j("Caches"), CategoryCache, id, equalsAny(idOrNames...)},
		{j("Preferences"), CategoryPrefs, id, idWithExt(id)},
		{j("Logs"), CategoryLogs, id, equalsAny(idOrNames...)},
		{j("LaunchAgents"), CategoryLogin, id, idDotPlist(id)},
		{j("LaunchDaemons"), CategoryLogin, id, idDotPlist(id)},
		{j("PrivilegedHelperTools"), CategoryOther, id, func(e string) bool { return idWithExt(id)(e) || strings.EqualFold(e, id) }},
	}
}
