//go:build desktop

package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// Desktop builds (go build -tags desktop,production) show Gridline in a native
// window. The same HTTP handler serves the window in-process, so no network
// port is opened at all. On Windows add -ldflags "-H=windowsgui" to hide the
// console window.
func init() {
	desktopRunner = runDesktop
}

// DesktopFiles is the window's file capability: native save and open dialogs
// for workbook files, a recent-files list, autosave to the file the person
// chose, and "Show in folder". It is bound into the page as
// window.go.main.DesktopFiles; the page falls back to a download and a file
// picker when it is absent, so the same code runs in a browser. It holds no
// product logic, and the page can never name a path to write: autosave goes to
// the file bound by a save or a confirmed open.
type DesktopFiles struct {
	ctx    context.Context
	recent *recentWorkbooks
	close  closeGate
}

var workbookFilter = wailsruntime.FileFilter{DisplayName: "Gridline workbooks (*" + workbookFileExtension + ")", Pattern: "*" + workbookFileExtension}

// SaveWorkbook asks where to save and writes the workbook text there, then
// binds the window to that file. It returns the saved path, or "" if the
// person cancelled.
func (files *DesktopFiles) SaveWorkbook(suggestedName, content string) (string, error) {
	path, err := wailsruntime.SaveFileDialog(files.ctx, wailsruntime.SaveDialogOptions{
		Title:           "Save workbook",
		DefaultFilename: suggestedName,
		Filters:         []wailsruntime.FileFilter{workbookFilter},
	})
	if err != nil || path == "" {
		return "", err
	}
	saved, err := writeWorkbookFile(path, content)
	if err == nil {
		files.recent.record(saved)
	}
	return saved, err
}

// OpenWorkbook asks which workbook file to open and returns its name and text,
// or empty values if the person cancelled. The file is bound for autosave only
// when the page confirms with BindOpenedWorkbook.
func (files *DesktopFiles) OpenWorkbook() (map[string]string, error) {
	path, err := wailsruntime.OpenFileDialog(files.ctx, wailsruntime.OpenDialogOptions{
		Title:   "Open workbook",
		Filters: []wailsruntime.FileFilter{workbookFilter},
	})
	if err != nil || path == "" {
		return map[string]string{}, err
	}
	content, err := readWorkbookFile(path)
	if err != nil {
		return nil, err
	}
	files.recent.offer(path)
	return map[string]string{"name": filepath.Base(path), "content": content}, nil
}

// OpenRecentWorkbook reads a file from the recent list, offered like OpenWorkbook.
func (files *DesktopFiles) OpenRecentWorkbook(path string) (map[string]string, error) {
	return files.recent.openRecent(path)
}

// BindOpenedWorkbook binds the file last offered by an open, once the person
// has agreed to replace the workbook.
func (files *DesktopFiles) BindOpenedWorkbook() (string, error) {
	return files.recent.bindOffered()
}

// StartNewWorkbook unbinds the window from its file, once the person has agreed
// to replace the workbook with a new one.
func (files *DesktopFiles) StartNewWorkbook() {
	files.recent.unbind()
}

// RecentWorkbooks lists the recent files that still exist.
func (files *DesktopFiles) RecentWorkbooks() []map[string]string {
	return recentEntries(files.recent)
}

// CurrentWorkbook is the file this window autosaves to: its name and path, or
// empty values before the first save or open.
func (files *DesktopFiles) CurrentWorkbook() map[string]string {
	path := files.recent.currentPath()
	if path == "" {
		return map[string]string{}
	}
	return map[string]string{"name": filepath.Base(path), "path": path}
}

// AutosaveWorkbook writes the workbook to the bound file. It returns "" and
// does nothing when the window has no file yet.
func (files *DesktopFiles) AutosaveWorkbook(content string) (string, error) {
	return files.recent.autosave(content)
}

// ShowWorkbookInFolder reveals the bound file in the system file manager.
func (files *DesktopFiles) ShowWorkbookInFolder() error {
	return revealInFolder(files.recent.currentPath())
}

// defaultRecentStorage is where the list lives, or "" when the platform has no
// per-user config folder.
func defaultRecentStorage() string {
	dir, err := os.UserConfigDir()
	if err != nil || dir == "" {
		return ""
	}
	return filepath.Join(dir, "Gridline", "recent-workbooks.json")
}

// recentEntries is the list shown in the page: names and paths only.
func recentEntries(recent *recentWorkbooks) []map[string]string {
	entries := []map[string]string{}
	for _, path := range recent.list() {
		entries = append(entries, map[string]string{"name": filepath.Base(path), "path": path})
	}
	return entries
}

// beforeClose holds the first close request and asks the page to finish
// saving; the page answers with ReadyToClose. If it does not answer within
// closeWaitLimit the window closes anyway.
func (files *DesktopFiles) beforeClose(ctx context.Context) bool {
	if !files.close.hold() {
		return false
	}
	wailsruntime.EventsEmit(ctx, "gridline:before-close")
	time.AfterFunc(closeWaitLimit, func() {
		files.close.release()
		wailsruntime.Quit(ctx)
	})
	return true
}

// ReadyToClose is called by the page once pending saves have finished.
func (files *DesktopFiles) ReadyToClose() {
	files.close.release()
	wailsruntime.Quit(files.ctx)
}

// DesktopSelfTest receives the self-check's report. It is bound into the page
// only when GRIDLINE_DESKTOP_SELF_TEST=1.
type DesktopSelfTest struct {
	ctx    context.Context
	result chan string
}

// Report records the page's result and closes the window.
func (check *DesktopSelfTest) Report(result string) {
	select {
	case check.result <- result:
	default:
	}
	wailsruntime.Quit(check.ctx)
}

// desktopSelfTestEnv turns the self-check on (see desktop_selftest.go).
const desktopSelfTestEnv = "GRIDLINE_DESKTOP_SELF_TEST"

// desktopSelfTestLimit is how long the check may take before it fails.
const desktopSelfTestLimit = 90 * time.Second

func runDesktop(app gridlineRuntime) error {
	selfTest := os.Getenv(desktopSelfTestEnv) == "1"
	storage := defaultRecentStorage()
	if selfTest {
		// The check must not read or change the person's recent-files list.
		storage = ""
	}
	files := &DesktopFiles{recent: newRecentWorkbooks(storage)}
	bound := []interface{}{files}
	var check *DesktopSelfTest
	windowsOptions := &windows.Options{}
	if selfTest {
		check = &DesktopSelfTest{result: make(chan string, 1)}
		bound = append(bound, check)
		// Page storage goes to a throwaway folder, so the check starts fresh and
		// never touches the workbook kept in the person's window.
		pageStorage, err := os.MkdirTemp("", "gridline-self-test-")
		if err != nil {
			return err
		}
		defer os.RemoveAll(pageStorage)
		windowsOptions.WebviewUserDataPath = pageStorage
	}
	// The window serves requests under a synthetic host name; allow it in
	// addition to the loopback names the local-only guard already accepts.
	hosts := append([]string{"wails.localhost"}, strings.Split(os.Getenv("GRIDLINE_ALLOWED_HOSTS"), ",")...)
	err := wails.Run(&options.App{
		Title:     "Gridline",
		Width:     1440,
		Height:    900,
		MinWidth:  980,
		MinHeight: 640,
		AssetServer: &assetserver.Options{
			Handler: localGuard(hosts, app.handler),
		},
		BackgroundColour: &options.RGBA{R: 244, G: 246, B: 250, A: 255},
		Bind:             bound,
		Windows:          windowsOptions,
		OnStartup: func(ctx context.Context) {
			files.ctx = ctx
			if check != nil {
				check.ctx = ctx
				time.AfterFunc(desktopSelfTestLimit, func() { wailsruntime.Quit(ctx) })
			}
		},
		OnDomReady: func(ctx context.Context) {
			if check != nil {
				wailsruntime.WindowExecJS(ctx, desktopSelfTestScript)
			}
		},
		OnBeforeClose: func(ctx context.Context) bool {
			if check != nil {
				return false
			}
			return files.beforeClose(ctx)
		},
		OnShutdown: func(_ context.Context) {
			closeProvider(app.manager.Provider())
		},
	})
	if err != nil || check == nil {
		return err
	}
	select {
	case result := <-check.result:
		if err := judgeDesktopSelfTest(result); err != nil {
			return err
		}
		app.logger.Info("desktop self-check passed", "report", result)
		return nil
	default:
		return fmt.Errorf("desktop self-check did not report within %s", desktopSelfTestLimit)
	}
}
