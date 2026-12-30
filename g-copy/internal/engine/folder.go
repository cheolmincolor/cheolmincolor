package engine

// The folder between a destination and a card's own folder, typically
// project and shooting day: SSD/Film/Day03/A001. Two cards named A001 from
// two days then never meet. The day is what the person set: a night shoot
// goes on in the same folder after midnight.

import (
	"errors"
	"strings"
	"unicode"
)

// CleanFolder brings a folder path relative to a destination into the form
// "a/b/c", or says what is wrong with it. "" means none.
func CleanFolder(p string) (string, error) {
	var out []string
	for _, part := range strings.Split(p, "/") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		switch {
		case strings.ContainsAny(part, `\:`) || strings.ContainsFunc(part, unicode.IsControl):
			return "", errors.New(`The day folder cannot contain \ or :`)
		case strings.HasPrefix(part, "."):
			return "", errors.New("A name in the day folder cannot start with a dot")
		case part == ReplacedDirName || part == RemovedDirName || IsJunk(part):
			return "", errors.New("G-Copy or the system uses this folder name itself: " + part)
		case len(part) > 200:
			return "", errors.New("The day folder's name is too long")
		}
		out = append(out, part)
	}
	return strings.Join(out, "/"), nil
}

// SharesFolder reports whether two backups can write into the same folder of
// a destination, so that one has to wait for the other.
func SharesFolder(a, b Options) bool {
	dest := false
	for _, x := range a.Destinations {
		for _, y := range b.Destinations {
			dest = dest || x == y
		}
	}
	fa, _ := CleanFolder(a.Folder)
	fb, _ := CleanFolder(b.Folder)
	if !dest {
		return false
	}
	if !a.Subfolder || !b.Subfolder { // one of them fills the folder itself, with anything
		return strings.HasPrefix(pathKey(fa)+"/", pathKey(fb)+"/") || strings.HasPrefix(pathKey(fb)+"/", pathKey(fa)+"/") || fa == "" || fb == ""
	}
	if pathKey(fa) != pathKey(fb) {
		return false
	}
	names := map[string]bool{}
	for _, s := range a.Sources {
		names[pathKey(sourceName(strings.TrimRight(s, "/")))] = true
	}
	for _, s := range b.Sources {
		if names[pathKey(sourceName(strings.TrimRight(s, "/")))] {
			return true
		}
	}
	return false
}
