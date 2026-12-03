//go:build !darwin

package apps

// RunningProcesses has no Mac process list to read here; tests inject
// Options.Running instead.
func RunningProcesses() []string { return nil }
