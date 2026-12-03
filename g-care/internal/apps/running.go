package apps

import "strings"

// IsRunning reports whether one of the processes in psLines (the output
// of `ps -axo pid=,comm=`, one process per line) runs from inside the
// app bundle at appPath: its command path starts with
// "<appPath>/Contents/MacOS/". Helper processes inside the bundle's
// frameworks are not counted; the main executable is always there when
// the app is open.
func IsRunning(psLines []string, appPath string) bool {
	prefix := appPath + "/Contents/MacOS/"
	for _, line := range psLines {
		if strings.HasPrefix(commOf(line), prefix) {
			return true
		}
	}
	return false
}

// commOf takes the command path out of a ps line: the text after the
// first field (the pid). The command may itself contain spaces.
func commOf(line string) string {
	line = strings.TrimLeft(line, " \t")
	i := strings.IndexAny(line, " \t")
	if i < 0 {
		return ""
	}
	return strings.TrimSpace(line[i+1:])
}
