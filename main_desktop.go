//go:build desktop

package main

import (
	"github.com/willyg42/gridline/internal/desktop"
)

// Desktop builds (go build -tags desktop,production) show Gridline in a native
// window. The same HTTP handler serves the window in-process, so no network
// port is opened at all. On Windows add -ldflags "-H=windowsgui" to hide the
// console window.
func init() {
	desktopRunner, desktopHandOver = desktop.Run, desktop.HandOver
}
