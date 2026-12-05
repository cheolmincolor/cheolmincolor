package clean

import "strings"

// AppleScriptString quotes s for use inside an AppleScript string
// literal: backslashes and double quotes are escaped and the result is
// wrapped in double quotes. It is shared with the memory apps' quit
// (internal/memapps), so it lives outside the darwin-only files.
func AppleScriptString(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `"`, `\"`)
	return `"` + s + `"`
}
