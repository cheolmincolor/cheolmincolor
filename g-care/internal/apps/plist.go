package apps

import (
	"errors"
	"os"
	"path/filepath"

	"howett.net/plist"
)

// bundleInfo is what List reads from an app's Info.plist. The format
// (XML or binary) is detected by the library.
type bundleInfo struct {
	Identifier  string `plist:"CFBundleIdentifier"`
	Name        string `plist:"CFBundleName"`
	DisplayName string `plist:"CFBundleDisplayName"`
	Version     string `plist:"CFBundleShortVersionString"`
	Executable  string `plist:"CFBundleExecutable"`
}

// errNoPlist means the bundle has no readable Info.plist.
var errNoPlist = errors.New("no Info.plist")

// readInfo parses Contents/Info.plist of the bundle at path. A missing
// or unreadable plist gives errNoPlist; a malformed one its parse error.
func readInfo(bundle string) (bundleInfo, error) {
	data, err := os.ReadFile(filepath.Join(bundle, "Contents", "Info.plist"))
	if err != nil {
		return bundleInfo{}, errNoPlist
	}
	return parseInfo(data)
}

// parseInfo decodes an Info.plist, XML or binary.
func parseInfo(data []byte) (bundleInfo, error) {
	var info bundleInfo
	if _, err := plist.Unmarshal(data, &info); err != nil {
		return bundleInfo{}, err
	}
	return info, nil
}
