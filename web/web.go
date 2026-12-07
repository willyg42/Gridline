// Package web holds the browser application, embedded in the binary.
package web

import "embed"

// Files are the page, scripts, styles and icons served to the browser.
//
//go:embed *.html *.js *.css *.svg app
var Files embed.FS
