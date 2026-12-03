package apps

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"howett.net/plist"
)

var fixedNow = time.Date(2026, 12, 3, 10, 0, 0, 0, time.UTC)

func now() time.Time { return fixedNow }

// realTemp is t.TempDir with links resolved: on a Mac the temp folder
// lies under /var, a link to /private/var, and the engine refuses paths
// under a link.
func realTemp(t *testing.T) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return dir
}

func writeFile(t *testing.T, path string, size int, modified time.Time) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, make([]byte, size), 0o644); err != nil {
		t.Fatal(err)
	}
	if !modified.IsZero() {
		if err := os.Chtimes(path, modified, modified); err != nil {
			t.Fatal(err)
		}
	}
}

func mkdir(t *testing.T, path string, modified time.Time) {
	t.Helper()
	if err := os.MkdirAll(path, 0o755); err != nil {
		t.Fatal(err)
	}
	if !modified.IsZero() {
		if err := os.Chtimes(path, modified, modified); err != nil {
			t.Fatal(err)
		}
	}
}

// xmlPlist is an Info.plist in XML form.
func xmlPlist(id, name, display, version, exe string) []byte {
	m := map[string]string{}
	if id != "" {
		m["CFBundleIdentifier"] = id
	}
	if name != "" {
		m["CFBundleName"] = name
	}
	if display != "" {
		m["CFBundleDisplayName"] = display
	}
	if version != "" {
		m["CFBundleShortVersionString"] = version
	}
	if exe != "" {
		m["CFBundleExecutable"] = exe
	}
	data, err := plist.MarshalIndent(m, plist.XMLFormat, "\t")
	if err != nil {
		panic(err)
	}
	return data
}

// binaryPlist is the same in the binary form Xcode writes.
func binaryPlist(id, name, version, exe string) []byte {
	m := map[string]any{"CFBundleIdentifier": id, "CFBundleName": name, "CFBundleShortVersionString": version, "CFBundleExecutable": exe, "LSMinimumSystemVersion": "12.0", "CFBundleVersion": 42}
	data, err := plist.Marshal(m, plist.BinaryFormat)
	if err != nil {
		panic(err)
	}
	return data
}

// writeApp lays out a bundle with the given plist (nil for none) and an
// executable of size bytes, modified a while ago. It returns the path.
func writeApp(t *testing.T, dir, folder string, info []byte, exe string, size int) string {
	t.Helper()
	bundle := filepath.Join(dir, folder+".app")
	old := fixedNow.Add(-3 * 24 * time.Hour)
	if info != nil {
		writeFile(t, filepath.Join(bundle, "Contents", "Info.plist"), 0, old)
		if err := os.WriteFile(filepath.Join(bundle, "Contents", "Info.plist"), info, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if exe == "" {
		exe = folder
	}
	writeFile(t, filepath.Join(bundle, "Contents", "MacOS", exe), size, old)
	mkdir(t, filepath.Join(bundle, "Contents"), old)
	mkdir(t, bundle, old)
	return bundle
}

// fakeApplications builds an Applications folder with a spread of apps
// and returns it with the paths by folder name.
func fakeApplications(t *testing.T) (dir string, paths map[string]string) {
	t.Helper()
	dir = filepath.Join(realTemp(t), "Applications")
	paths = map[string]string{}
	paths["Slack"] = writeApp(t, dir, "Slack", xmlPlist("com.tinyspeck.slackmacgap", "Slack", "", "4.41.0", "Slack"), "", 4000)
	paths["Mail"] = writeApp(t, dir, "Mail", xmlPlist("com.apple.mail", "Mail", "", "16.0", "Mail"), "", 100)
	paths["MailMate"] = writeApp(t, dir, "MailMate", xmlPlist("com.freron.MailMate", "MailMate", "", "2.0", "MailMate"), "", 200)
	paths["G-Care"] = writeApp(t, dir, "G-Care", xmlPlist("app.gcare.desktop", "G-Care", "", "0.2.0", "G-Care"), "", 300)
	paths["Binary"] = writeApp(t, dir, "Binary", binaryPlist("com.example.binary", "Binary App", "7.1", "binary"), "binary", 500)
	paths["NoPlist"] = writeApp(t, dir, "NoPlist", nil, "", 10)
	paths["Photoshop"] = writeApp(t, filepath.Join(dir, "Adobe Photoshop 2026"), "Adobe Photoshop 2026", xmlPlist("com.adobe.Photoshop", "Photoshop", "Adobe Photoshop 2026", "27.0", "Adobe Photoshop 2026"), "", 9000)
	paths["Terminal"] = writeApp(t, filepath.Join(dir, "Utilities"), "Terminal", xmlPlist("com.example.terminal", "Terminal", "", "1", "Terminal"), "", 50)
	paths["Deep"] = writeApp(t, filepath.Join(dir, "Vendor", "Deeper"), "Deep", xmlPlist("com.example.deep", "Deep", "", "1", "Deep"), "", 50)
	writeFile(t, filepath.Join(paths["Binary"], "Contents", "_MASReceipt", "receipt"), 1, time.Time{})
	writeFile(t, filepath.Join(dir, "README.app"), 3, time.Time{}) // a file named like a bundle
	if err := os.Symlink(paths["Slack"], filepath.Join(dir, "Slack Link.app")); err != nil {
		t.Fatal(err)
	}
	return dir, paths
}

func appByName(t *testing.T, apps []App, name string) App {
	t.Helper()
	for _, a := range apps {
		if a.Name == name {
			return a
		}
	}
	t.Fatalf("app %q not listed; have %v", name, appNames(apps))
	return App{}
}

func appNames(apps []App) []string {
	var out []string
	for _, a := range apps {
		out = append(out, a.Name)
	}
	return out
}

func exists(path string) bool {
	_, err := os.Lstat(path)
	return err == nil
}
