package clean

import (
	"errors"
	"os"

	"golang.org/x/sys/unix"
)

// renameNoReplace renames, failing with EEXIST if to already exists.
// Volumes that cannot do the atomic form get a check-then-rename.
func renameNoReplace(from, to string) error {
	err := unix.RenamexNp(from, to, unix.RENAME_EXCL)
	if err == nil {
		return nil
	}
	if errors.Is(err, unix.ENOTSUP) || errors.Is(err, unix.EINVAL) {
		return renameIfAbsent(from, to)
	}
	return &os.LinkError{Op: "rename", Old: from, New: to, Err: err}
}
