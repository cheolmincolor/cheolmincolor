package apps

import (
	"errors"
	"path/filepath"
	"strings"
	"time"

	"gcare/internal/clean"
)

// Prepare turns an app and its related files into a finished
// clean.ScanSnapshot (module id clean.ModApp, named after the app, one
// item per path with ids from clean.ItemID), ready for clean.StartApply.
// An app that is not removable is refused with a *NotRemovableError
// carrying its Reason; so is a bundle that is a symbolic link or lies
// under /System or /Volumes, whatever a says. The .app bundle is one
// item, moved by a single rename; related files outside the home folder
// are refused by the engine.
func Prepare(home string, a App, related []RelatedFile) (clean.ScanSnapshot, error) {
	if why := removableReason(a); why != "" {
		return clean.ScanSnapshot{}, &NotRemovableError{App: a.Name, Reason: why}
	}
	return Listing(home, a, related)
}

// Listing is Prepare without the removable check: the snapshot of an
// app that may not be removed, so its files can still be shown (an app
// without a bundle id has its name-only matches listed, unselected).
// Every item of a non-removable app is unselected whatever related
// says. The bundle is still held to clean.NewSnapshotForApp's rules (a
// plain .app folder outside the system folders and other volumes).
// The caller must not hand such a snapshot to clean.StartApply: the
// server keeps App.Removable and refuses the removal.
func Listing(home string, a App, related []RelatedFile) (clean.ScanSnapshot, error) {
	if len(related) == 0 || related[0].Path != a.Path || related[0].Category != CategoryApp {
		return clean.ScanSnapshot{}, errors.New("the related files must start with the app bundle")
	}
	removable := a.Removable && a.Reason == ""
	items := make([]clean.Item, 0, len(related))
	for _, f := range related {
		items = append(items, clean.Item{Path: f.Path, Bytes: f.Bytes, Files: f.Files, Modified: f.Modified, Safe: f.Safe && removable, Note: f.Category})
	}
	return clean.NewSnapshotForApp(home, clean.AppInfo{Name: a.Name, ID: a.ID, Path: a.Path}, items, time.Now)
}

// removableReason is a's own Reason, or the rules that do not need a
// process list, checked again: a list made some time ago, or a request
// that forged Removable, still cannot remove Apple's apps, G-Care, an
// app on another volume or one without a bundle id.
func removableReason(a App) string {
	if !a.Removable || a.Reason != "" {
		if a.Reason != "" {
			return a.Reason
		}
		return ReasonNoID
	}
	if why := reason(a, DefaultSelfBundleID, nil); why != "" {
		return why
	}
	if !filepath.IsAbs(a.Path) || a.Path != filepath.Clean(a.Path) || !strings.HasSuffix(a.Path, ".app") {
		return ReasonNoID
	}
	if isWithin("/System", a.Path) {
		return ReasonApple
	}
	return ""
}
