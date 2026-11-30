package clean

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

// ErrCrossDevice means the path is on another volume than the Trash
// folder, so it cannot be renamed there. On a Mac the caller falls back
// to FinderTrash, which uses the volume's own Trash.
var ErrCrossDevice = errors.New("the file is on another volume than the Trash")

// ErrUnsupported is returned by the Finder helpers where there is no
// Finder.
var ErrUnsupported = errors.New("not supported on this system")

// Mover moves a path to the Trash or deletes it for good. Tests supply a
// fake; the engine uses NewMover.
type Mover interface {
	// Trash moves path into the Trash and returns where it ended up.
	Trash(path string) (newPath string, err error)
	// Delete removes path permanently.
	Delete(path string) error
}

// FileMover is the default Mover: a rename into TrashDir, which keeps
// the file recoverable and is instant on the same volume.
type FileMover struct {
	TrashDir string           // where trashed files go
	Now      func() time.Time // for the collision suffix; nil means time.Now
}

// NewMover returns the default mover for the given home folder.
func NewMover(home string, now func() time.Time) *FileMover {
	return &FileMover{TrashDir: DefaultTrashDir(filepath.Clean(home)), Now: now}
}

func (m *FileMover) now() time.Time {
	if m.Now != nil {
		return m.Now()
	}
	return time.Now()
}

// Trash renames path into the Trash folder. A name that is already there
// gets a Finder-style " HH.MM.SS" suffix, then a counter. A path on
// another volume yields ErrCrossDevice.
func (m *FileMover) Trash(path string) (string, error) {
	if m.TrashDir == "" {
		return "", errors.New("no Trash folder")
	}
	if err := os.MkdirAll(m.TrashDir, 0o700); err != nil {
		return "", err
	}
	info, err := os.Lstat(path)
	if err != nil {
		return "", err
	}
	base := filepath.Base(path)
	stem, ext := base, ""
	if !info.IsDir() {
		ext = filepath.Ext(base)
		stem = strings.TrimSuffix(base, ext)
		if stem == "" { // a dotfile like ".bashrc": no extension
			stem, ext = base, ""
		}
	}
	stamp := m.now().Format("15.04.05")
	var lastErr error
	for i := 0; i < 1000; i++ {
		name := base
		switch {
		case i == 1:
			name = stem + " " + stamp + ext
		case i > 1:
			name = fmt.Sprintf("%s %s %d%s", stem, stamp, i, ext)
		}
		dest := filepath.Join(m.TrashDir, name)
		err := renameNoReplace(path, dest)
		if err == nil {
			return dest, nil
		}
		if errors.Is(err, syscall.EEXIST) || errors.Is(err, os.ErrExist) || errors.Is(err, syscall.ENOTEMPTY) {
			lastErr = err
			continue
		}
		if errors.Is(err, syscall.EXDEV) {
			return "", fmt.Errorf("%w: %s", ErrCrossDevice, path)
		}
		return "", err
	}
	return "", fmt.Errorf("cannot find a free name in the Trash: %w", lastErr)
}

// Delete removes path for good.
func (m *FileMover) Delete(path string) error {
	return os.RemoveAll(path)
}

// renameIfAbsent is the fallback where the file system cannot refuse an
// existing target itself. It is a check and then a rename, so a name
// that appears in the Trash between the two is replaced; the window is
// confined to the Trash folder and to volumes without the atomic form.
func renameIfAbsent(from, to string) error {
	if _, err := os.Lstat(to); err == nil {
		return &os.LinkError{Op: "rename", Old: from, New: to, Err: syscall.EEXIST}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return os.Rename(from, to)
}

// ClassifyRename says whether err from a rename is a cross-device error.
// A synthesised &os.LinkError{Err: syscall.EXDEV} counts too.
func ClassifyRename(err error) error {
	if err == nil {
		return nil
	}
	if errors.Is(err, syscall.EXDEV) {
		return fmt.Errorf("%w: %v", ErrCrossDevice, err)
	}
	return err
}

// readDirNoFollow opens dir as a directory, refusing a symbolic link in
// its place, and lists its entries from that handle: what was checked
// is what is read, even if a link is put at dir in the meantime.
func readDirNoFollow(dir string) ([]os.DirEntry, error) {
	f, err := os.OpenFile(dir, os.O_RDONLY|syscall.O_DIRECTORY|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return f.ReadDir(-1)
}

// moveContents trashes or deletes every child of dir and keeps dir
// itself. It goes on after a failure and returns all the errors joined.
// Children on the protected list (Homebrew locks, symlinks) are kept.
// The folder is opened without following links and each child is
// checked right before it is moved; the move itself is by path, so a
// link swapped in for dir between that check and the rename is the one
// window left open.
func moveContents(home, dir string, mv Mover, permanent bool, onCrossDevice func(string) error) error {
	entries, err := readDirNoFollow(dir)
	if err != nil {
		return err
	}
	var errs []error
	for _, e := range entries {
		child := filepath.Join(dir, e.Name())
		if skippedNames[e.Name()] {
			continue
		}
		if why := ProtectReason(home, child); why != "" {
			continue
		}
		if err := moveOne(child, mv, permanent, onCrossDevice); err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", e.Name(), err))
		}
	}
	return errors.Join(errs...)
}

// moveOne trashes or deletes one path, with the Finder fallback for
// another volume.
func moveOne(path string, mv Mover, permanent bool, onCrossDevice func(string) error) error {
	if permanent {
		return mv.Delete(path)
	}
	_, err := mv.Trash(path)
	if errors.Is(err, ErrCrossDevice) && onCrossDevice != nil {
		return onCrossDevice(path)
	}
	return err
}
