package memapps

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// readProc lists the processes under root (a Linux /proc): the name
// from comm and the resident size from statm. A process that ends while
// it is read is skipped. Built everywhere so it is tested everywhere;
// only the Linux engine calls it.
func readProc(root string) ([]Proc, error) {
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil, err
	}
	page := uint64(os.Getpagesize())
	var procs []Proc
	for _, e := range entries {
		pid, err := strconv.Atoi(e.Name())
		if err != nil || pid <= 0 {
			continue
		}
		dir := filepath.Join(root, e.Name())
		comm, err := os.ReadFile(filepath.Join(dir, "comm"))
		if err != nil {
			continue
		}
		statm, err := os.ReadFile(filepath.Join(dir, "statm"))
		if err != nil {
			continue
		}
		f := strings.Fields(string(statm))
		if len(f) < 2 {
			continue
		}
		pages, err := strconv.ParseUint(f[1], 10, 64)
		if err != nil {
			continue
		}
		procs = append(procs, Proc{PID: pid, RSS: pages * page, Comm: strings.TrimSpace(string(comm))})
	}
	return procs, nil
}
