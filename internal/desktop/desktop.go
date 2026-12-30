//go:build desktop

package desktop

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"github.com/willyg42/gridline/internal/server"
)

// DesktopFiles is the window's file capability: native save and open dialogs
// for workbook files, a recent-files list, autosave to the file the person
// chose, and "Show in folder". It is bound into the page as
// window.go.desktop.DesktopFiles; the page falls back to a download and a file
// picker when it is absent, so the same code runs in a browser. It holds no
// product logic, and the page can never name a path to write: autosave goes to
// the file bound by a save or a confirmed open.
type DesktopFiles struct {
	ctx    context.Context
	recent *recentWorkbooks
	close  closeGate
	// handler is the application's own handler, used to save an export to a
	// file the person chose.
	handler http.Handler

	exportMu   sync.Mutex
	lastExport string
}

var workbookFilter = wailsruntime.FileFilter{DisplayName: "Gridline workbooks (*" + workbookFileExtension + ")", Pattern: "*" + workbookFileExtension}

// SaveWorkbook asks where to save and writes the workbook text there, then
// binds the window to that file. It returns the saved path, or "" if the
// person cancelled.
func (files *DesktopFiles) SaveWorkbook(suggestedName, content string) (string, error) {
	path, err := wailsruntime.SaveFileDialog(files.ctx, wailsruntime.SaveDialogOptions{
		Title:            "Save workbook",
		DefaultDirectory: files.recent.dialogFolder(),
		DefaultFilename:  suggestedName,
		Filters:          []wailsruntime.FileFilter{workbookFilter},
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
		Title:            "Open workbook",
		DefaultDirectory: files.recent.dialogFolder(),
		Filters:          []wailsruntime.FileFilter{workbookFilter},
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

// TakeRequestedWorkbook returns the name and text of a workbook file the
// system asked this window to open (a double-clicked file), offered like
// OpenWorkbook, or empty values when there is none. Each request is returned once.
func (files *DesktopFiles) TakeRequestedWorkbook() (map[string]string, error) {
	return files.recent.takeRequested()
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

// SaveDownload asks where to save an export and writes it there, then
// remembers the file for ShowExportInFolder. The page names only the download
// (never a destination) and only export downloads are accepted. It returns the
// saved path, or "" if the person cancelled.
func (files *DesktopFiles) SaveDownload(path, suggestedName string) (string, error) {
	if !isSavableDownload(path) {
		return "", errors.New("this download cannot be saved from here")
	}
	files.exportMu.Lock()
	folder := filepath.Dir(files.lastExport)
	files.exportMu.Unlock()
	if folder == "." {
		folder = files.recent.dialogFolder()
	}
	destination, err := wailsruntime.SaveFileDialog(files.ctx, wailsruntime.SaveDialogOptions{
		Title:            "Save export",
		DefaultDirectory: folder,
		DefaultFilename:  filepath.Base(suggestedName),
	})
	if err != nil || destination == "" {
		return "", err
	}
	if err := saveDownload(files.ctx, files.handler, path, destination); err != nil {
		return "", err
	}
	files.exportMu.Lock()
	files.lastExport = destination
	files.exportMu.Unlock()
	return destination, nil
}

// ShowExportInFolder reveals the export saved last.
func (files *DesktopFiles) ShowExportInFolder() error {
	files.exportMu.Lock()
	path := files.lastExport
	files.exportMu.Unlock()
	if path == "" {
		return errors.New("no export has been saved yet")
	}
	return revealInFolder(path)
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

// handOver brings the window forward for a second launch and, when that
// launch named a workbook file, asks the page to take it.
func (files *DesktopFiles) handOver(path string) {
	if files.ctx == nil {
		return
	}
	wailsruntime.WindowUnminimise(files.ctx)
	wailsruntime.WindowShow(files.ctx)
	if path != "" {
		files.recent.requestOpen(path)
		wailsruntime.EventsEmit(files.ctx, "gridline:open-requested")
	}
}

// ReadyToClose is called by the page once pending saves have finished.
func (files *DesktopFiles) ReadyToClose() {
	files.close.release()
	wailsruntime.Quit(files.ctx)
}

// DesktopSelfTest receives the self-check's report. It is bound into the page
// only when GRIDLINE_DESKTOP_SELF_TEST=1.
type DesktopSelfTest struct {
	ctx      context.Context
	result   chan string
	expected string
}

// ExpectedWorkbook is the name of the workbook file the check was started
// with, or "" when it was started without one.
func (check *DesktopSelfTest) ExpectedWorkbook() string {
	return check.expected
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

// singleInstanceID names the one window a person has.
const singleInstanceID = "gridline-desktop-0b6d6a52-9a1e-4a43-9a52-2f0b8f7c6e1d"

// HandOver hands this launch to the window that is open, which comes forward
// and takes the workbook file it names. The window system ends this process
// once that is done, so it returns only when no window answered.
func HandOver() error {
	err := wails.Run(&options.App{
		Title:              "Gridline",
		StartHidden:        true,
		AssetServer:        &assetserver.Options{Handler: http.NotFoundHandler()},
		SingleInstanceLock: &options.SingleInstanceLock{UniqueId: singleInstanceID},
		OnStartup:          func(ctx context.Context) { wailsruntime.Quit(ctx) },
	})
	if err != nil {
		return err
	}
	return errors.New("the open window did not answer")
}

// Run shows the application in its window until it is closed. minimised starts
// it out of the way, on the taskbar or Dock, for a start at sign-in; ready is
// called once a second launch reaches this window.
func Run(app server.Runtime, minimised bool, ready func()) error {
	selfTest := os.Getenv(desktopSelfTestEnv) == "1"
	storage := defaultRecentStorage()
	if selfTest {
		// The check must not read or change the person's recent-files list.
		storage = ""
	}
	files := &DesktopFiles{recent: newRecentWorkbooks(storage), handler: app.Handler}
	// A double-clicked workbook file arrives as a command-line argument.
	if workingDirectory, err := os.Getwd(); err == nil {
		files.recent.requestOpen(requestedWorkbookPath(os.Args[1:], workingDirectory))
	}
	bound := []interface{}{files}
	var check *DesktopSelfTest
	windowsOptions := &windows.Options{}
	if selfTest {
		check = &DesktopSelfTest{result: make(chan string, 1)}
		if workingDirectory, err := os.Getwd(); err == nil {
			if path := requestedWorkbookPath(os.Args[1:], workingDirectory); path != "" {
				check.expected = filepath.Base(path)
			}
		}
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
	// One window per person: launching again (for example by double-clicking
	// another workbook) hands the file to the open window. The self-check runs
	// on its own so it never reaches a window someone is using.
	var singleInstance *options.SingleInstanceLock
	if !selfTest {
		singleInstance = &options.SingleInstanceLock{
			UniqueId: singleInstanceID,
			OnSecondInstanceLaunch: func(launch options.SecondInstanceData) {
				files.handOver(requestedWorkbookPath(launch.Args, launch.WorkingDirectory))
			},
		}
	}
	// Temporary builds (including the local self-check's) never register.
	registerWorkbookFileType(app.Logger)
	// The window serves requests under a synthetic host name; allow it in
	// addition to the loopback names the local-only guard already accepts.
	hosts := append([]string{"wails.localhost"}, strings.Split(os.Getenv("GRIDLINE_ALLOWED_HOSTS"), ",")...)
	startState := options.Normal
	if minimised {
		startState = options.Minimised
	}
	// The window library cannot start a window minimised on macOS: there it
	// starts hidden, and goes to the Dock once its page is there.
	hideFirst := minimised && runtime.GOOS == "darwin"
	var toDock sync.Once
	err := wails.Run(&options.App{
		Title:            "Gridline",
		WindowStartState: startState,
		StartHidden:      hideFirst,
		Width:            1440,
		Height:           900,
		MinWidth:         980,
		MinHeight:        640,
		AssetServer: &assetserver.Options{
			Handler: server.LocalGuard(hosts, app.Handler),
		},
		BackgroundColour:   &options.RGBA{R: 244, G: 246, B: 250, A: 255},
		Bind:               bound,
		Windows:            windowsOptions,
		SingleInstanceLock: singleInstance,
		OnStartup: func(ctx context.Context) {
			files.ctx = ctx
			ready()
			if check != nil {
				check.ctx = ctx
				time.AfterFunc(desktopSelfTestLimit, func() { wailsruntime.Quit(ctx) })
			}
		},
		OnDomReady: func(ctx context.Context) {
			if hideFirst {
				toDock.Do(func() { wailsruntime.WindowMinimise(ctx) })
			}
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
			app.Manager.CloseAll()
		},
	})
	if err != nil || check == nil {
		return err
	}
	select {
	case result := <-check.result:
		required := desktopSelfTestChecks
		if check.expected != "" {
			required = desktopSelfTestFileChecks
		}
		if err := judgeDesktopSelfTest(result, required); err != nil {
			return err
		}
		app.Logger.Info("desktop self-check passed", "report", result)
		return nil
	default:
		return fmt.Errorf("desktop self-check did not report within %s", desktopSelfTestLimit)
	}
}
