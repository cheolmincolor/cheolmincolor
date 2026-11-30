//go:build !darwin

package clean

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

// trashNote is what the Trash item says about itself.
const trashNote = "Emptied, not moved. This cannot be undone."

// FinderTrash has no Finder to ask for here.
func FinderTrash(path string) error { return ErrUnsupported }

// EmptyTrash removes everything inside the Trash folder of home, so the
// trash module can be exercised where there is no Finder. A Trash folder
// that is a symbolic link, or lies under one, is refused: its contents
// would be somewhere else.
func EmptyTrash(home string) error {
	home = filepath.Clean(home)
	dir := DefaultTrashDir(home)
	if link, ok := firstLinkBelow(home, dir); ok {
		return fmt.Errorf("%s is a symbolic link; the Trash is not emptied through it", link)
	}
	entries, err := readDirNoFollow(dir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	var errs []error
	for _, e := range entries {
		if err := os.RemoveAll(filepath.Join(dir, e.Name())); err != nil {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}
