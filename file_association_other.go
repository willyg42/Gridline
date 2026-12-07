//go:build desktop && !windows

package main

import "log/slog"

// registerWorkbookFileType does nothing outside Windows: macOS and Linux
// register file types through an app bundle or a desktop entry, which these
// builds do not include yet.
func registerWorkbookFileType(*slog.Logger) {}
