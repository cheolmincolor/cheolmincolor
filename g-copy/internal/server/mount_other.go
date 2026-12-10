//go:build !darwin && !linux

package server

func isMountPoint(string) bool { return false }
