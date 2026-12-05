package memapps

import "os/exec"

// platformPS is the real process list: every process, with its resident
// size in kilobytes and the full path of its executable.
func platformPS() func() (string, error) {
	return func() (string, error) {
		out, err := exec.Command("ps", "-axo", "pid=,rss=,comm=").Output()
		return string(out), err
	}
}
