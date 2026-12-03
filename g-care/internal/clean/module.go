// Package clean finds the files a Mac can do without (caches, logs, old
// installers, developer caches, the Trash), shows them first, and only
// then moves what the user picked to the Trash.
//
// Two invariants hold everywhere in this package:
//
//   - the engine never touches a path it did not list itself: an apply
//     only accepts item ids from a scan snapshot, and every path is
//     checked again against the protected list and the module roots
//     right before it is moved, and must still be what the scan saw
//     (same kind, modification time and size). Symbolic links are never
//     followed, neither at the path itself nor anywhere between it and
//     the home folder. The one path ever touched outside the home folder
//     is the .app bundle an uninstall snapshot (NewSnapshotForApp) names
//     in its App field, and only as a whole, plain .app folder;
//   - a permission error is never fatal: it is counted and the scan
//     goes on.
package clean

import (
	"io/fs"
	"os"
	"path/filepath"
	"time"
)

// Module is one kind of junk the user can switch on or off.
type Module struct {
	ID               string `json:"id"`
	Name             string `json:"name"`
	Description      string `json:"description"`
	DefaultOn        bool   `json:"defaultOn"`
	PermanentAllowed bool   `json:"permanentAllowed"`
}

// Module ids, in the order Modules returns them.
const (
	ModCaches     = "caches"
	ModLogs       = "logs"
	ModInstallers = "installers"
	ModDevCaches  = "devcaches"
	ModTrash      = "trash"
)

// ModApp is the module id of an app uninstall: a snapshot built by
// NewSnapshotForApp, never by StartScan, whose items are one .app bundle
// and the files that belong to it. It is not in Modules(), so the Clean
// screen never offers it, and it never allows a permanent delete.
const ModApp = "app"

// DefaultInstallerDays is how old a file in Downloads must be before the
// installers module lists it, when Options.InstallerDays is 0.
const DefaultInstallerDays = 30

var modules = []Module{
	{ID: ModCaches, Name: "App caches", Description: "Contents of each app's cache folder. Apps rebuild them as needed.", DefaultOn: true, PermanentAllowed: true},
	{ID: ModLogs, Name: "Logs", Description: "Log files and folders written by apps.", DefaultOn: true, PermanentAllowed: true},
	{ID: ModInstallers, Name: "Old installers", Description: "Disk images, packages and archives in Downloads older than the set number of days.", DefaultOn: true, PermanentAllowed: true},
	{ID: ModDevCaches, Name: "Developer caches", Description: "Xcode DerivedData, simulator caches and the Homebrew, npm, Yarn, pnpm, pip, Go and Cargo caches.", DefaultOn: false, PermanentAllowed: true},
	{ID: ModTrash, Name: "Trash", Description: "What is in the Trash. Emptying it cannot be undone.", DefaultOn: false, PermanentAllowed: false},
}

// Modules lists the modules in their fixed order: caches, logs,
// installers, devcaches, trash.
func Modules() []Module {
	return append([]Module(nil), modules...)
}

// appModule is the module of an uninstall snapshot (see ModApp).
var appModule = Module{ID: ModApp, Name: "Apps", Description: "An app and the files it left in the Library folder."}

// ModuleByID finds a module, ModApp included.
func ModuleByID(id string) (Module, bool) {
	for _, m := range modules {
		if m.ID == id {
			return m, true
		}
	}
	if id == ModApp {
		return appModule, true
	}
	return Module{}, false
}

// RootKind says how a root is turned into items.
type RootKind string

const (
	// RootChildren: each child of the folder is one item. With
	// Root.Contents set, an item that is a folder stands for the folder's
	// contents: the folder itself stays when the item is applied.
	RootChildren RootKind = "children"
	// RootSelf: the folder (or file) itself is one item, if it exists.
	// With Root.Contents set, the item stands for the folder's contents
	// and the folder itself stays (Homebrew: its locks are kept too).
	RootSelf RootKind = "self"
	// RootFiles: each file in the folder whose extension is in Exts, and
	// that is older than the age limit, is one item. Subfolders are not
	// entered.
	RootFiles RootKind = "files"
	// RootTrash: the Trash folder, listed as one pseudo-item that is
	// emptied, never moved.
	RootTrash RootKind = "trash"
)

// Root is one place a module looks, and how.
type Root struct {
	Path     string   `json:"path"`
	Kind     RootKind `json:"kind"`
	Exts     []string `json:"exts,omitempty"`     // RootFiles: lowercase extensions with the dot
	AgeLimit bool     `json:"ageLimit,omitempty"` // RootFiles: only files older than Options.InstallerDays
	Contents bool     `json:"contents,omitempty"` // RootChildren, RootSelf: items are folder contents; the folder is kept
}

// Roots says where the module looks in the given home folder. Roots
// that do not exist are skipped by the scan.
func (m Module) Roots(home string) []Root {
	return moduleRoots(m.ID, home)
}

// Options configure a scan.
type Options struct {
	Home          string                              // the user's home; "" means os.UserHomeDir
	Now           func() time.Time                    // nil means time.Now
	InstallerDays int                                 // age limit for the installers module; 0 means DefaultInstallerDays
	ReadDir       func(string) ([]fs.DirEntry, error) // nil means os.ReadDir (tests use it to inject permission errors)
}

func (o Options) now() time.Time {
	if o.Now != nil {
		return o.Now()
	}
	return time.Now()
}

func (o Options) readDir(path string) ([]fs.DirEntry, error) {
	if o.ReadDir != nil {
		return o.ReadDir(path)
	}
	return os.ReadDir(path)
}

func (o Options) installerDays() int {
	if o.InstallerDays > 0 {
		return o.InstallerDays
	}
	return DefaultInstallerDays
}

// home returns the home folder the options point at, cleaned.
func (o Options) home() (string, error) {
	h := o.Home
	if h == "" {
		var err error
		if h, err = os.UserHomeDir(); err != nil {
			return "", err
		}
	}
	return filepath.Clean(h), nil
}
