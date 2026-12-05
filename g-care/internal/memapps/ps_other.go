//go:build !darwin

package memapps

// platformPS is nil here: without .app bundles the engine reads /proc
// and sums the processes by name (readProc, GroupByName).
func platformPS() func() (string, error) { return nil }
