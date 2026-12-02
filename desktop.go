//go:build desktop

package main

import (
	"context"
	"os"
	"strings"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
)

// Desktop builds (go build -tags desktop,production) show Gridline in a native
// window. The same HTTP handler serves the window in-process, so no network
// port is opened at all. On Windows add -ldflags "-H=windowsgui" to hide the
// console window.
func init() {
	desktopRunner = runDesktop
}

func runDesktop(app gridlineRuntime) error {
	// The window serves requests under a synthetic host name; allow it in
	// addition to the loopback names the local-only guard already accepts.
	hosts := append([]string{"wails.localhost"}, strings.Split(os.Getenv("GRIDLINE_ALLOWED_HOSTS"), ",")...)
	return wails.Run(&options.App{
		Title:     "Gridline",
		Width:     1440,
		Height:    900,
		MinWidth:  980,
		MinHeight: 640,
		AssetServer: &assetserver.Options{
			Handler: localGuard(hosts, app.handler),
		},
		BackgroundColour: &options.RGBA{R: 244, G: 246, B: 250, A: 255},
		OnShutdown: func(_ context.Context) {
			closeProvider(app.manager.Provider())
		},
	})
}
