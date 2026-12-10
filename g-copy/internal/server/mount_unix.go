//go:build darwin || linux

package server

import (
	"path/filepath"
	"syscall"
)

// isMountPoint reports whether p is the top of a mounted filesystem.
func isMountPoint(p string) bool {
	var a, b syscall.Stat_t
	if syscall.Stat(p, &a) != nil || syscall.Stat(filepath.Dir(p), &b) != nil {
		return false
	}
	return a.Dev != b.Dev
}
