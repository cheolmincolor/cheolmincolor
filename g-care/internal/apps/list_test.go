package apps

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func writeInfo(bundle string, data []byte) error {
	return os.WriteFile(filepath.Join(bundle, "Contents", "Info.plist"), data, 0o644)
}

func TestListFindsAppsSkipsUtilitiesAndSystem(t *testing.T) {
	dir, paths := fakeApplications(t)
	home := realTemp(t)
	userApps := filepath.Join(home, "Applications")
	mine := writeApp(t, userApps, "Mine", xmlPlist("com.me.mine", "Mine", "", "0.1", "Mine"), "", 20)
	running := []string{"  1 /sbin/launchd", "  42 " + paths["MailMate"] + "/Contents/MacOS/MailMate"}
	apps, err := List(Options{Home: home, Dirs: []string{dir, userApps, filepath.Join(home, "Missing"), "/System/Applications"}, Running: func() []string { return running }, Sizes: NewSizeCache(time.Minute), Now: now})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"Adobe Photoshop 2026", "Binary App", "G-Care", "Mail", "MailMate", "Mine", "NoPlist", "Slack"}
	if got := appNames(apps); !reflect.DeepEqual(got, want) {
		t.Fatalf("names %v, want %v (sorted by name; Utilities, deeper folders, links and plain files skipped)", got, want)
	}
	slack := appByName(t, apps, "Slack")
	if slack.Path != paths["Slack"] || slack.ID != "com.tinyspeck.slackmacgap" || slack.Version != "4.41.0" || slack.Executable != "Slack" || slack.Bytes != int64(4000+len(xmlPlist("com.tinyspeck.slackmacgap", "Slack", "", "4.41.0", "Slack"))) || slack.Store || !slack.Removable || slack.Reason != "" {
		t.Errorf("Slack %+v", slack)
	}
	if mail := appByName(t, apps, "Mail"); mail.Removable || mail.Reason != ReasonApple {
		t.Errorf("Mail %+v", mail)
	}
	if mm := appByName(t, apps, "MailMate"); mm.Removable || mm.Reason != ReasonRunning {
		t.Errorf("MailMate %+v", mm)
	}
	if gc := appByName(t, apps, "G-Care"); gc.Removable || gc.Reason != ReasonSelf {
		t.Errorf("G-Care %+v", gc)
	}
	if b := appByName(t, apps, "Binary App"); !b.Store || b.ID != "com.example.binary" || b.Version != "7.1" || b.Executable != "binary" || !b.Removable {
		t.Errorf("Binary %+v", b)
	}
	if np := appByName(t, apps, "NoPlist"); np.Removable || np.Reason != ReasonNoID || np.ID != "" || np.Path != paths["NoPlist"] {
		t.Errorf("NoPlist %+v", np)
	}
	if ps := appByName(t, apps, "Adobe Photoshop 2026"); ps.Path != paths["Photoshop"] || ps.ID != "com.adobe.Photoshop" {
		t.Errorf("Photoshop (display name, one level down) %+v", ps)
	}
	if m := appByName(t, apps, "Mine"); m.Path != mine || !m.Removable {
		t.Errorf("Mine %+v", m)
	}
	data, _ := json.Marshal(slack)
	for _, key := range []string{`"path"`, `"name"`, `"id"`, `"version"`, `"executable"`, `"bytes"`, `"store":false`, `"removable":true`, `"reason":""`} {
		if !strings.Contains(string(data), key) {
			t.Errorf("JSON lacks %s: %s", key, data)
		}
	}
	if data, _ := json.Marshal(App{}); strings.Contains(string(data), "executable") {
		t.Errorf("executable must be omitted when empty: %s", data)
	}
	// a custom self id
	apps, _ = List(Options{Home: home, Dirs: []string{dir}, SelfBundleID: "com.tinyspeck.slackmacgap", Running: func() []string { return nil }, Sizes: NewSizeCache(time.Minute), Now: now})
	if s := appByName(t, apps, "Slack"); s.Reason != ReasonSelf {
		t.Errorf("custom self: %+v", s)
	}
	if gc := appByName(t, apps, "G-Care"); gc.Reason != "" {
		t.Errorf("G-Care with another self id: %+v", gc)
	}
}

func TestListDefaults(t *testing.T) {
	if got := DefaultDirs("/Users/me"); !reflect.DeepEqual(got, []string{"/Applications", "/Users/me/Applications"}) {
		t.Errorf("DefaultDirs %v", got)
	}
	for _, p := range DefaultDirs("/Users/me") {
		if strings.HasPrefix(p, "/System") {
			t.Error("/System/Applications must not be a default")
		}
	}
	if DefaultSelfBundleID != "app.gcare.desktop" {
		t.Error("self id")
	}
	// an app under /System handed in through Dirs is still dropped
	dir := realTemp(t)
	apps, err := List(Options{Home: dir, Dirs: []string{dir}, Running: func() []string { return nil }, Sizes: NewSizeCache(time.Minute)})
	if err != nil || len(apps) != 0 {
		t.Errorf("empty folder: %v %v", apps, err)
	}
}

func TestListReasonVolume(t *testing.T) {
	a := App{Path: "/Volumes/USB/Tool.app", ID: "com.example.tool"}
	if r := reason(a, DefaultSelfBundleID, nil); r != ReasonVolume {
		t.Errorf("volume: %q", r)
	}
	if r := reason(App{Path: "/Applications/Tool.app", ID: "com.example.tool"}, DefaultSelfBundleID, nil); r != "" {
		t.Errorf("plain: %q", r)
	}
	// self wins over running, apple over volume, noid over running
	if r := reason(App{Path: "/Applications/G-Care.app", ID: DefaultSelfBundleID}, DefaultSelfBundleID, []string{"1 /Applications/G-Care.app/Contents/MacOS/G-Care"}); r != ReasonSelf {
		t.Errorf("self: %q", r)
	}
	if r := reason(App{Path: "/Volumes/X/Safari.app", ID: "com.apple.Safari"}, DefaultSelfBundleID, nil); r != ReasonApple {
		t.Errorf("apple: %q", r)
	}
	if r := reason(App{Path: "/Applications/Odd.app"}, DefaultSelfBundleID, []string{"1 /Applications/Odd.app/Contents/MacOS/Odd"}); r != ReasonNoID {
		t.Errorf("noid: %q", r)
	}
}

func TestSizeCache(t *testing.T) {
	dir := realTemp(t)
	bundle := writeApp(t, dir, "Grow", xmlPlist("com.example.grow", "Grow", "", "1", "Grow"), "", 100)
	c := NewSizeCache(time.Minute)
	clock := fixedNow
	opts := Options{Home: dir, Dirs: []string{dir}, Running: func() []string { return nil }, Sizes: c, Now: func() time.Time { return clock }}
	first, _ := List(opts)
	writeFile(t, filepath.Join(bundle, "Contents", "Resources", "big.bin"), 5000, time.Time{})
	clock = clock.Add(30 * time.Second)
	second, _ := List(opts)
	if first[0].Bytes != second[0].Bytes {
		t.Errorf("size remeasured within the TTL: %d then %d", first[0].Bytes, second[0].Bytes)
	}
	clock = clock.Add(31 * time.Second)
	third, _ := List(opts)
	if third[0].Bytes != first[0].Bytes+5000 {
		t.Errorf("size not refreshed after the TTL: %d, want %d", third[0].Bytes, first[0].Bytes+5000)
	}
	c.Forget()
	writeFile(t, filepath.Join(bundle, "Contents", "Resources", "more.bin"), 1, time.Time{})
	if fourth, _ := List(opts); fourth[0].Bytes != third[0].Bytes+1 {
		t.Errorf("Forget: %d", fourth[0].Bytes)
	}
}

// A listing folder that is itself a link (a user whose ~/Applications
// is one) lists nothing: the engine refuses to remove a bundle under a
// link, so listing its apps as removable would promise what it never
// does. The real folder, listed by its own path, is unaffected.
func TestListSkipsALinkedFolder(t *testing.T) {
	dir, _ := fakeApplications(t)
	home := realTemp(t)
	link := filepath.Join(home, "Applications")
	if err := os.Symlink(dir, link); err != nil {
		t.Fatal(err)
	}
	opts := Options{Home: home, Running: func() []string { return nil }, Sizes: NewSizeCache(time.Minute), Now: now}
	opts.Dirs = []string{link}
	apps, err := List(opts)
	if err != nil || len(apps) != 0 {
		t.Errorf("linked folder listed %v (err %v)", appNames(apps), err)
	}
	opts.Dirs = []string{link, dir}
	apps, err = List(opts)
	if err != nil {
		t.Fatal(err)
	}
	for _, a := range apps {
		if strings.HasPrefix(a.Path, link+"/") {
			t.Errorf("listed through the link: %s", a.Path)
		}
	}
	if len(apps) == 0 || appByName(t, apps, "Slack").Path != filepath.Join(dir, "Slack.app") {
		t.Errorf("the real folder: %v", appNames(apps))
	}
	// the default ~/Applications is the link here: nothing from it, no error
	opts.Dirs = nil
	if _, err := List(opts); err != nil {
		t.Errorf("defaults with a linked ~/Applications: %v", err)
	}
	if findBundles(filepath.Join(dir, "Slack.app", "Contents", "Info.plist")) != nil {
		t.Error("a file is not a folder to list")
	}
}

func TestIdentify(t *testing.T) {
	dir := realTemp(t)
	chrome := writeApp(t, dir, "Google Chrome", xmlPlist("com.google.Chrome", "Chrome", "Google Chrome", "131", "Google Chrome"), "", 10)
	if name, id := Identify(chrome); name != "Google Chrome" || id != "com.google.Chrome" {
		t.Errorf("Identify(Chrome) = %q %q", name, id)
	}
	plain := filepath.Join(dir, "No Plist (Beta).app")
	mkdir(t, filepath.Join(plain, "Contents", "MacOS"), time.Time{})
	if name, id := Identify(plain); name != "No Plist (Beta)" || id != "" {
		t.Errorf("Identify(no plist) = %q %q", name, id)
	}
	if name, id := Identify(filepath.Join(dir, "Missing.app")); name != "Missing" || id != "" {
		t.Errorf("Identify(missing) = %q %q", name, id)
	}
}
