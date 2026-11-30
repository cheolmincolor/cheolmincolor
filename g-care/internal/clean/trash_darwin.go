package clean

import (
	"fmt"
	"os/exec"
	"strings"
)

// appleScriptString quotes s for use inside an AppleScript string literal.
func appleScriptString(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `"`, `\"`)
	return `"` + s + `"`
}

func runOsascript(script string) error {
	out, err := exec.Command("osascript", "-e", script).CombinedOutput()
	if err != nil {
		msg := strings.TrimSpace(string(out))
		if msg == "" {
			msg = err.Error()
		}
		return fmt.Errorf("Finder: %s", msg)
	}
	return nil
}

// FinderTrash asks the Finder to move path to the Trash. The Finder
// handles paths on other volumes (each volume has its own Trash) and
// files the engine cannot rename itself. The first call prompts the user
// to allow G-Care to control the Finder.
func FinderTrash(path string) error {
	return runOsascript(`tell application "Finder" to delete POSIX file ` + appleScriptString(path))
}

// trashNote is what the Trash item says about itself. The Finder empties
// the Trash of every mounted volume, not only the one measured.
const trashNote = "Emptied, not moved, by the Finder, together with the Trash of every other volume. This cannot be undone."

// EmptyTrash asks the Finder to empty the Trash (of every volume). home
// is unused on a Mac.
func EmptyTrash(home string) error {
	return runOsascript(`tell application "Finder" to empty trash`)
}
