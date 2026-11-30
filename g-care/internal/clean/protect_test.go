package clean

import (
	"os"
	"path/filepath"
	"testing"
)

func TestProtectedCacheNames(t *testing.T) {
	for _, name := range []string{"com.apple.bird", "CloudKit", "com.apple.Safari", "com.apple.Safari.SafeBrowsing", "com.apple.HomeKit", "com.apple.akd", "com.apple.cloudphotod", "com.apple.Music", "com.apple.iCloudHelper", "com.apple.nsurlsessiond"} {
		if !ProtectedCacheName(name) {
			t.Errorf("%s should be protected", name)
		}
	}
	for _, name := range []string{"com.example.app", "Safari", "com.apple.dt.Xcode", "Homebrew"} {
		if ProtectedCacheName(name) {
			t.Errorf("%s should not be protected", name)
		}
	}
}

func TestProtectReason(t *testing.T) {
	home := fakeHome(t)
	caches := cachesDir(home)
	cases := map[string]string{
		filepath.Join(caches, "com.example.app"):     "",
		filepath.Join(caches, "com.apple.bird"):      "protected system cache",
		filepath.Join(caches, "CloudKit"):            "protected system cache",
		filepath.Join(caches, "linked"):              "symbolic link",
		filepath.Join(caches, "linked", "keep.txt"):  "inside a symbolic link",
		filepath.Join(caches, ".DS_Store"):           "folder bookkeeping file",
		filepath.Join(home, "Documents", "keep.txt"): "", // inside home: the root rule, not this one, keeps it
		home:               "outside the home folder",
		filepath.Dir(home): "outside the home folder",
		"/etc/passwd":      "outside the home folder",
		"relative/path":    "not a clean absolute path",
		caches + "/./x":    "not a clean absolute path",
		filepath.Join(homebrewCache(home), "locks"):                   "Homebrew lock",
		filepath.Join(homebrewCache(home), "locks", "a.lock"):         "Homebrew lock",
		filepath.Join(homebrewCache(home), "downloads", "pkg.tar.gz"): "",
		homebrewCache(home): "",
	}
	for path, want := range cases {
		if got := ProtectReason(home, path); got != want {
			t.Errorf("ProtectReason(%s) = %q, want %q", path, got, want)
		}
	}
	// the protected names only apply directly under the caches folder
	nested := filepath.Join(caches, "com.example.app", "CloudKit")
	if err := os.MkdirAll(nested, 0o755); err != nil {
		t.Fatal(err)
	}
	if got := ProtectReason(home, nested); got != "" {
		t.Errorf("nested CloudKit: %q", got)
	}
}

func TestRootOf(t *testing.T) {
	home := "/Users/x"
	roots := []Root{
		{Path: "/Users/x/Library/Caches", Kind: RootChildren},
		{Path: "/Users/x/.npm/_cacache", Kind: RootSelf},
		{Path: "/Users/x/.Trash", Kind: RootTrash},
	}
	_ = home
	ok := func(p string) bool { _, ok := rootOf(p, roots); return ok }
	for _, p := range []string{"/Users/x/Library/Caches/app", "/Users/x/.npm/_cacache", "/Users/x/.Trash"} {
		if !ok(p) {
			t.Errorf("%s should be inside a root", p)
		}
	}
	for _, p := range []string{"/Users/x/Library/Caches", "/Users/x/Library/Caches/app/deep", "/Users/x/.npm/_cacache/x", "/Users/x/.npm", "/Users/x/.Trash/file", "/Users/x/Documents/a"} {
		if ok(p) {
			t.Errorf("%s should not be inside a root", p)
		}
	}
}

func TestFirstLinkBelow(t *testing.T) {
	home := fakeHome(t)
	caches := cachesDir(home)
	if link, ok := firstLinkBelow(home, filepath.Join(caches, "linked", "keep.txt")); !ok || link != filepath.Join(caches, "linked") {
		t.Errorf("link in the parent chain: %q %v", link, ok)
	}
	if link, ok := firstLinkBelow(home, filepath.Join(caches, "linked")); !ok || link != filepath.Join(caches, "linked") {
		t.Errorf("the path itself: %q %v", link, ok)
	}
	for _, p := range []string{filepath.Join(caches, "com.example.app", "a.bin"), caches, home, filepath.Dir(home), filepath.Join(home, "missing", "x")} {
		if link, ok := firstLinkBelow(home, p); ok {
			t.Errorf("%s: unexpected link %q", p, link)
		}
	}
}
