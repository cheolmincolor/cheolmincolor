package memapps

import "os/exec"

// platformPS is the real process list: every process, with its resident
// size in kilobytes and the full path of its executable. -ww: the last
// column is never cut to the terminal's width, so a long path keeps its
// /Contents/MacOS/ part.
func platformPS() func() (string, error) {
	return func() (string, error) {
		out, err := exec.Command("ps", "-ww", "-axo", "pid=,rss=,comm=").Output()
		return string(out), err
	}
}
