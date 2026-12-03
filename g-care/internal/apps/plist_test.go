package apps

import (
	"errors"
	"path/filepath"
	"testing"
)

func TestParseInfoXMLAndBinary(t *testing.T) {
	x, err := parseInfo(xmlPlist("com.example.x", "X", "X Pro", "1.2.3", "x-bin"))
	if err != nil {
		t.Fatal(err)
	}
	if x != (bundleInfo{Identifier: "com.example.x", Name: "X", DisplayName: "X Pro", Version: "1.2.3", Executable: "x-bin"}) {
		t.Errorf("xml %+v", x)
	}
	b, err := parseInfo(binaryPlist("com.example.b", "B", "4", "b"))
	if err != nil {
		t.Fatal(err)
	}
	if b != (bundleInfo{Identifier: "com.example.b", Name: "B", Version: "4", Executable: "b"}) {
		t.Errorf("binary %+v", b)
	}
	if _, err := parseInfo([]byte("<plist><dict><key>CFBundleIdentifier</key>")); err == nil {
		t.Error("truncated plist accepted")
	}
	// missing plist
	dir := realTemp(t)
	bundle := writeApp(t, dir, "Bare", nil, "", 1)
	if _, err := readInfo(bundle); !errors.Is(err, errNoPlist) {
		t.Errorf("missing: %v", err)
	}
	// unknown keys are ignored, missing ones empty
	writeFile(t, filepath.Join(bundle, "Contents", "Info.plist"), 0, fixedNow)
	if err := writeInfo(bundle, xmlPlist("", "OnlyName", "", "", "")); err != nil {
		t.Fatal(err)
	}
	info, err := readInfo(bundle)
	if err != nil || info.Identifier != "" || info.Name != "OnlyName" {
		t.Errorf("partial: %+v %v", info, err)
	}
}
