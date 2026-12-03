package apps

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"
)

// fakeLibrary fills ~/Library with files for Mail, MailMate, com.foo.app
// and com.foo.app2, so exact matching can be told from substring
// matching. It returns the home and the system Library stand-in.
func fakeLibrary(t *testing.T) (home, sysLib string) {
	t.Helper()
	home = realTemp(t)
	sysLib = filepath.Join(realTemp(t), "Library")
	lib := filepath.Join(home, "Library")
	old := fixedNow.Add(-2 * 24 * time.Hour)
	j := func(parts ...string) string { return filepath.Join(append([]string{lib}, parts...)...) }
	for _, p := range []string{
		j("Application Support", "com.foo.app", "state.db"),
		j("Application Support", "com.foo.app2", "state.db"),
		j("Application Support", "Foo", "x"),
		j("Application Support", "FooBar", "x"),
		j("Application Support", "mail", "x"),
		j("Application Support", "MailMate", "x"),
		j("Caches", "com.foo.app", "c"),
		j("Caches", "com.foo.application", "c"),
		j("Caches", "foo", "c"),
		j("Caches", "Mail", "c"),
		j("Caches", "MailMate", "c"),
		j("Preferences", "com.foo.app.plist"),
		j("Preferences", "com.foo.app2.plist"),
		j("Preferences", "com.foo.app.sfl2"),
		j("Preferences", "com.foo.app.extra.plist"),
		j("Preferences", "ByHost", "com.foo.app.ABCDEF-1234.plist"),
		j("Preferences", "ByHost", "com.foo.app2.ABCDEF-1234.plist"),
		j("Containers", "com.foo.app", "Data", "x"),
		j("Containers", "com.foo.app2", "Data", "x"),
		j("Group Containers", "ABC123.com.foo.app", "x"),
		j("Group Containers", "group.com.foo.app", "x"),
		j("Group Containers", "ABC123.group.com.foo.app", "x"),
		j("Group Containers", "ABC123.com.foo.app2", "x"),
		j("Group Containers", "ABC123.xcom.foo.app", "x"),
		j("Group Containers", "com.foo.app", "x"),
		j("Logs", "com.foo.app", "l.log"),
		j("Logs", "Foo", "l.log"),
		j("Logs", "Foo Helper", "l.log"),
		j("Saved Application State", "com.foo.app.savedState", "w"),
		j("Saved Application State", "com.foo.app2.savedState", "w"),
		j("HTTPStorages", "com.foo.app", "h"),
		j("WebKit", "com.foo.app", "w"),
		j("Cookies", "com.foo.app.binarycookies"),
		j("Cookies", "com.foo.app2.binarycookies"),
		j("LaunchAgents", "com.foo.app.plist"),
		j("LaunchAgents", "com.foo.app.helper.plist"),
		j("LaunchAgents", "com.foo.app2.plist"),
		j("LaunchAgents", "com.foo.app.txt"),
		j("Application Scripts", "com.foo.app", "s"),
		// system-wide: counted, never listed
		filepath.Join(sysLib, "Application Support", "com.foo.app", "x"),
		filepath.Join(sysLib, "LaunchDaemons", "com.foo.app.daemon.plist"),
		filepath.Join(sysLib, "LaunchAgents", "com.foo.app2.plist"),
		filepath.Join(sysLib, "PrivilegedHelperTools", "com.foo.app.helper"),
	} {
		writeFile(t, p, 10, old)
	}
	// a link in a candidate place is never listed
	if err := os.Symlink(j("Caches", "Mail"), j("Caches", "COM.FOO.APP")); err != nil && !os.IsExist(err) {
		// case-insensitive file systems refuse the second spelling: fine
		t.Log(err)
	}
	if err := os.Symlink(home, j("Logs", "com.foo.app.linked")); err != nil {
		t.Fatal(err)
	}
	return home, sysLib
}

func rel(home string, files []RelatedFile) []string {
	var out []string
	for _, f := range files {
		p, _ := filepath.Rel(filepath.Join(home, "Library"), f.Path)
		out = append(out, f.Category+" "+p)
	}
	return out
}

func TestRelatedExactMatchAndCategories(t *testing.T) {
	home, sysLib := fakeLibrary(t)
	bundle := writeApp(t, filepath.Join(realTemp(t), "Applications"), "Foo", xmlPlist("com.foo.app", "Foo", "", "1", "Foo"), "", 100)
	app := App{Path: bundle, Name: "Foo", ID: "com.foo.app", Removable: true}
	files, admin, err := related(home, sysLib, app)
	if err != nil {
		t.Fatal(err)
	}
	if files[0].Path != bundle || files[0].Category != CategoryApp || files[0].Files != 2 || files[0].Bytes <= 100 || !files[0].Safe || files[0].Modified.IsZero() {
		t.Errorf("bundle entry %+v", files[0])
	}
	got := rel(home, files[1:])
	want := []string{
		"support Application Support/com.foo.app",
		"support Application Support/Foo",
		"cache Caches/com.foo.app",
		"cache Caches/foo",
		"prefs Preferences/com.foo.app.plist",
		"prefs Preferences/com.foo.app.sfl2",
		"prefs Preferences/ByHost/com.foo.app.ABCDEF-1234.plist",
		"container Containers/com.foo.app",
		"container Group Containers/com.foo.app", // the exact id first, the rest in folder order
		"container Group Containers/ABC123.com.foo.app",
		"container Group Containers/ABC123.group.com.foo.app",
		"container Group Containers/group.com.foo.app",
		"logs Logs/com.foo.app",
		"logs Logs/Foo",
		"state Saved Application State/com.foo.app.savedState",
		"cache HTTPStorages/com.foo.app",
		"cache WebKit/com.foo.app",
		"other Cookies/com.foo.app.binarycookies",
		"login LaunchAgents/com.foo.app.helper.plist",
		"login LaunchAgents/com.foo.app.plist",
		"other Application Scripts/com.foo.app",
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("related:\n got %s\nwant %s", strings.Join(got, "\n     "), strings.Join(want, "\n      "))
	}
	for _, f := range files {
		if !f.Safe || f.Bytes == 0 || f.Files == 0 || f.Modified.IsZero() {
			t.Errorf("entry %+v", f)
		}
		if strings.Contains(f.Path, "app2") || strings.Contains(f.Path, "application") || strings.Contains(f.Path, "FooBar") || strings.Contains(f.Path, "Helper") || strings.Contains(f.Path, "xcom") || strings.Contains(f.Path, "linked") {
			t.Errorf("substring match: %s", f.Path)
		}
	}
	sort.Strings(admin)
	wantAdmin := []string{
		filepath.Join(sysLib, "Application Support", "com.foo.app"),
		filepath.Join(sysLib, "LaunchDaemons", "com.foo.app.daemon.plist"),
		filepath.Join(sysLib, "PrivilegedHelperTools", "com.foo.app.helper"),
	}
	if !reflect.DeepEqual(admin, wantAdmin) {
		t.Errorf("admin-only %v, want %v", admin, wantAdmin)
	}
	data, _ := json.Marshal(files[1])
	for _, key := range []string{`"path"`, `"category":"support"`, `"bytes"`, `"files"`, `"modified"`, `"safe":true`} {
		if !strings.Contains(string(data), key) {
			t.Errorf("JSON lacks %s: %s", key, data)
		}
	}
}

func TestRelatedMailIsNotMailMate(t *testing.T) {
	home, sysLib := fakeLibrary(t)
	apps := filepath.Join(realTemp(t), "Applications")
	mail := writeApp(t, apps, "Mail", xmlPlist("com.apple.mail", "Mail", "", "1", "Mail"), "", 100)
	files, _, err := related(home, sysLib, App{Path: mail, Name: "Mail", ID: "com.apple.mail"})
	if err != nil {
		t.Fatal(err)
	}
	got := rel(home, files[1:])
	if want := []string{"support Application Support/mail", "cache Caches/Mail"}; !reflect.DeepEqual(got, want) {
		t.Errorf("Mail: %v, want %v", got, want)
	}
	mm := writeApp(t, apps, "MailMate", xmlPlist("com.freron.MailMate", "MailMate", "", "1", "MailMate"), "", 100)
	files, _, _ = related(home, sysLib, App{Path: mm, Name: "MailMate", ID: "com.freron.MailMate"})
	got = rel(home, files[1:])
	if want := []string{"support Application Support/MailMate", "cache Caches/MailMate"}; !reflect.DeepEqual(got, want) {
		t.Errorf("MailMate: %v, want %v", got, want)
	}
	// com.foo.app2 gets its own files only
	app2 := writeApp(t, apps, "Foo 2", xmlPlist("com.foo.app2", "Foo2", "", "2", "Foo2"), "", 100)
	files, _, _ = related(home, sysLib, App{Path: app2, Name: "Foo2", ID: "com.foo.app2"})
	for _, f := range files[1:] {
		if !strings.Contains(f.Path, "app2") {
			t.Errorf("Foo2 took %s", f.Path)
		}
	}
	if len(files) != 1+8 {
		t.Errorf("Foo2 has %d related files: %v", len(files)-1, rel(home, files[1:]))
	}
}

func TestRelatedNameOnlyIsUnsafe(t *testing.T) {
	home, sysLib := fakeLibrary(t)
	bundle := writeApp(t, filepath.Join(realTemp(t), "Applications"), "Foo", nil, "", 100)
	files, _, err := related(home, sysLib, App{Path: bundle, Name: "Foo", Reason: ReasonNoID})
	if err != nil {
		t.Fatal(err)
	}
	got := rel(home, files[1:])
	if want := []string{"support Application Support/Foo", "cache Caches/foo", "logs Logs/Foo"}; !reflect.DeepEqual(got, want) {
		t.Errorf("name only: %v, want %v", got, want)
	}
	for _, f := range files {
		if f.Safe {
			t.Errorf("%s selected by default without a bundle id", f.Path)
		}
	}
	// the display name and the folder name both count
	bundle2 := writeApp(t, filepath.Join(realTemp(t), "Applications"), "Foo", xmlPlist("com.foo.app", "", "Foo Pro", "1", "Foo"), "", 100)
	files, _, _ = related(home, sysLib, App{Path: bundle2, Name: "Foo Pro", ID: "com.foo.app"})
	names := strings.Join(rel(home, files), "\n")
	if !strings.Contains(names, "support Application Support/Foo\n") || !strings.Contains(names, "logs Logs/Foo\n") {
		t.Errorf("folder name not matched:\n%s", names)
	}
}

func TestRelatedRefusals(t *testing.T) {
	home, sysLib := fakeLibrary(t)
	apps := filepath.Join(realTemp(t), "Applications")
	bundle := writeApp(t, apps, "Foo", xmlPlist("com.foo.app", "Foo", "", "1", "Foo"), "", 100)
	link := filepath.Join(apps, "Link.app")
	if err := os.Symlink(bundle, link); err != nil {
		t.Fatal(err)
	}
	if _, _, err := related(home, sysLib, App{Path: link, Name: "Link", ID: "com.foo.app"}); err == nil || !strings.Contains(err.Error(), "symbolic link") {
		t.Errorf("linked bundle: %v", err)
	}
	if _, _, err := related(home, sysLib, App{Path: filepath.Join(apps, "Nope.app"), Name: "Nope"}); err == nil {
		t.Error("missing bundle")
	}
	if _, _, err := related("", sysLib, App{Path: bundle}); err == nil {
		t.Error("no home")
	}
	if _, _, err := related(home, sysLib, App{Path: "relative.app"}); err == nil {
		t.Error("relative path")
	}
	// an empty Library: just the bundle, no admin paths, no error
	files, admin, err := related(realTemp(t), filepath.Join(realTemp(t), "Library"), App{Path: bundle, Name: "Foo", ID: "com.foo.app"})
	if err != nil || len(files) != 1 || len(admin) != 0 || admin == nil {
		t.Errorf("empty library: %v %v %v", files, admin, err)
	}
}

func TestGroupContainerRule(t *testing.T) {
	m := groupContainer("com.vendor.app")
	for name, want := range map[string]bool{
		"com.vendor.app":               true,
		"COM.Vendor.App":               true,
		"ABC123.com.vendor.app":        true,
		"group.com.vendor.app":         true,
		"ABC123.group.com.vendor.app":  true,
		"ABC123.com.vendor.app2":       false,
		"ABC123.com.vendor.app.shared": false,
		"ABC123.xcom.vendor.app":       false,
		"com.vendor.application":       false,
		".com.vendor.app":              false,
		"":                             false,
	} {
		if got := m(name); got != want {
			t.Errorf("groupContainer(%q) = %v, want %v", name, got, want)
		}
	}
	if groupContainer("")("anything") {
		t.Error("empty id matches")
	}
	e := idWithExt("com.foo.app")
	for name, want := range map[string]bool{"com.foo.app.plist": true, "com.foo.app.sfl2": true, "com.foo.app": false, "com.foo.app2.plist": false, "com.foo.app.extra.plist": false, "com.foo.app.": false} {
		if e(name) != want {
			t.Errorf("idWithExt(%q) = %v", name, !want)
		}
	}
	p := idDotPlist("com.foo.app")
	for name, want := range map[string]bool{"com.foo.app.plist": true, "com.foo.app.helper.plist": true, "com.foo.app.PLIST": true, "com.foo.app2.plist": false, "com.foo.app.txt": false, "com.foo.app": false} {
		if p(name) != want {
			t.Errorf("idDotPlist(%q) = %v", name, !want)
		}
	}
}

// A sibling bundle id that extends this app's id is another app:
// "com.google.Chrome.canary.<uuid>" is not Chrome's ByHost file, and
// "com.google.Chrome.canary.helper" not its login item. One segment
// after the id ("<uuid>", "helper") is this app's; two are not.
func TestIDDotPlistWholeID(t *testing.T) {
	m := idDotPlist("com.google.Chrome")
	for name, want := range map[string]bool{
		"com.google.Chrome.plist":                     true,
		"com.google.Chrome.ABCD-1234.plist":           true,
		"com.google.Chrome.helper.plist":              true,
		"COM.GOOGLE.CHROME.helper.PLIST":              true,
		"com.google.Chrome.canary.ABCD-1234.plist":    false,
		"com.google.Chrome.canary.helper.plist":       false,
		"com.google.Chrome.canary.plist":              true, // one segment: cannot be told from a helper by name
		"com.google.Chrome":                           false,
		"com.google.Chromecast.plist":                 false,
		"com.google.Chrome.txt":                       false,
		"com.google.Chrome..plist":                    true,
		"xcom.google.Chrome.plist":                    false,
		"com.google.Chrome.helper.plist.bak":          false,
		"com.google.Chrome.canary.helper.plist.plist": false,
	} {
		if got := m(name); got != want {
			t.Errorf("%q: %v, want %v", name, got, want)
		}
	}
	if idDotPlist("")("x.plist") {
		t.Error("an empty id must match nothing")
	}
	// on disk: the look-alike's ByHost preference and login item stay
	home, sysLib := fakeLibrary(t)
	lib := filepath.Join(home, "Library")
	old := fixedNow.Add(-2 * 24 * time.Hour)
	writeFile(t, filepath.Join(lib, "Preferences", "ByHost", "com.foo.app.canary.ABCDEF-1234.plist"), 10, old)
	writeFile(t, filepath.Join(lib, "LaunchAgents", "com.foo.app.canary.helper.plist"), 10, old)
	bundle := writeApp(t, filepath.Join(realTemp(t), "Applications"), "Foo", xmlPlist("com.foo.app", "Foo", "", "1", "Foo"), "", 100)
	files, _, err := related(home, sysLib, App{Path: bundle, Name: "Foo", ID: "com.foo.app", Removable: true})
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range files {
		if strings.Contains(f.Path, "canary") {
			t.Errorf("another app's file listed: %s", f.Path)
		}
	}
	got := strings.Join(rel(home, files), "\n")
	for _, want := range []string{"prefs Preferences/ByHost/com.foo.app.ABCDEF-1234.plist", "login LaunchAgents/com.foo.app.helper.plist", "login LaunchAgents/com.foo.app.plist"} {
		if !strings.Contains(got, want) {
			t.Errorf("own file missing: %s\n%s", want, got)
		}
	}
}
