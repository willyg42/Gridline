//go:build !windows && !darwin && !linux

package instance

import "os"

// lockFile keeps no lock where Gridline is not released for.
func lockFile(*os.File) error { return nil }
