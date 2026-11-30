package clean

import "path/filepath"

// cachesDir is the folder whose children are the app caches.
func cachesDir(home string) string { return filepath.Join(home, "Library", "Caches") }

// homebrewCache is where Homebrew keeps its downloads and locks.
func homebrewCache(home string) string { return filepath.Join(cachesDir(home), "Homebrew") }

// DefaultTrashDir is the user's Trash folder.
func DefaultTrashDir(home string) string { return filepath.Join(home, ".Trash") }

func moduleRoots(id, home string) []Root {
	j := func(parts ...string) string { return filepath.Join(append([]string{home}, parts...)...) }
	switch id {
	case ModCaches:
		return []Root{{Path: cachesDir(home), Kind: RootChildren, Contents: true}}
	case ModLogs:
		return []Root{{Path: j("Library", "Logs"), Kind: RootChildren}}
	case ModInstallers:
		return []Root{{Path: j("Downloads"), Kind: RootFiles, Exts: installerExts, AgeLimit: true}}
	case ModDevCaches:
		var roots []Root
		for _, p := range []string{
			j("Library", "Developer", "Xcode", "DerivedData"),
			j("Library", "Developer", "CoreSimulator", "Caches"),
			homebrewCache(home),
			j(".npm", "_cacache"),
			j("Library", "Caches", "Yarn"),
			j("Library", "pnpm", "store"),
			j("Library", "Caches", "pip"),
			j("Library", "Caches", "go-build"),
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
