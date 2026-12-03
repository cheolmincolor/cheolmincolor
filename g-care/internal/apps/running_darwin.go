package apps

import (
	"os/exec"
	"strings"
)

// RunningProcesses lists the running processes as `ps -axo pid=,comm=`
// prints them, one per line, for IsRunning. On failure it returns nil:
// then nothing counts as running, and the Finder refuses to move an
// open app's bundle anyway.
func RunningProcesses() []string {
	out, err := exec.Command("ps", "-axo", "pid=,comm=").Output()
	if err != nil {
		return nil
	}
	return strings.Split(strings.TrimRight(string(out), "\n"), "\n")
}
