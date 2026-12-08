package desktop

import (
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
)

const maximumRecentWorkbooks = 10

// recentWorkbooks remembers the workbook files the person saved or opened, and
// which one the window is bound to. Binding is what lets the window autosave:
// the page never supplies a path to write, it can only ask to save to the file
// the person already chose. The list is stored as JSON in the user's config
// folder; it holds file paths only, never workbook content.
type recentWorkbooks struct {
	mu        sync.Mutex
	storage   string   // JSON file holding the list; empty keeps it in memory only
	paths     []string // most recent first
	offered   string   // chosen by an open dialog or the recent list, not yet bound
	current   string   // the file this window autosaves to
	requested string   // passed by the system to open, not yet taken by the page
}

func newRecentWorkbooks(storage string) *recentWorkbooks {
	recent := &recentWorkbooks{storage: storage}
	if storage != "" {
		if data, err := os.ReadFile(storage); err == nil {
			_ = json.Unmarshal(data, &recent.paths)
		}
	}
	return recent
}

func (recent *recentWorkbooks) saveLocked() {
	if recent.storage == "" {
		return
	}
	data, err := json.Marshal(recent.paths)
	if err != nil {
		return
	}
	if os.MkdirAll(filepath.Dir(recent.storage), 0o700) != nil {
		return
	}
	_ = os.WriteFile(recent.storage, data, 0o600)
}

func (recent *recentWorkbooks) addLocked(path string) {
	kept := []string{path}
	for _, existing := range recent.paths {
		if existing != path && len(kept) < maximumRecentWorkbooks {
			kept = append(kept, existing)
		}
	}
	recent.paths = kept
	recent.saveLocked()
}

// record notes a file the person just saved to and binds the window to it. A
// file offered by an open stays offered: "Save changes?" can save the current
// workbook between offering a file and binding it.
func (recent *recentWorkbooks) record(path string) {
	recent.mu.Lock()
	defer recent.mu.Unlock()
	recent.current = path
	recent.addLocked(path)
}

// list returns the recent files that still exist, most recent first, and drops
// the ones that were moved or deleted.
func (recent *recentWorkbooks) list() []string {
	recent.mu.Lock()
	defer recent.mu.Unlock()
	kept := make([]string, 0, len(recent.paths))
	for _, path := range recent.paths {
		if info, err := os.Stat(path); err == nil && !info.IsDir() {
			kept = append(kept, path)
		}
	}
	if len(kept) != len(recent.paths) {
		recent.paths = kept
		recent.saveLocked()
	}
	return append([]string(nil), kept...)
}

// offer remembers a file chosen to open. It is bound only when the person
// confirms replacing the workbook, so cancelling can never make the window
// autosave over a file it did not open.
func (recent *recentWorkbooks) offer(path string) {
	recent.mu.Lock()
	defer recent.mu.Unlock()
	recent.offered = path
}

// bindOffered makes the offered file the window's file and returns it.
func (recent *recentWorkbooks) bindOffered() (string, error) {
	recent.mu.Lock()
	defer recent.mu.Unlock()
	if recent.offered == "" {
		return "", errors.New("no workbook file is waiting to be opened")
	}
	recent.current = recent.offered
	recent.offered = ""
	recent.addLocked(recent.current)
	return recent.current, nil
}

// openable reports whether path is in the recent list, so the page can only
// open files the person already chose.
func (recent *recentWorkbooks) openable(path string) bool {
	recent.mu.Lock()
	defer recent.mu.Unlock()
	for _, existing := range recent.paths {
		if existing == path {
			return true
		}
	}
	return false
}

// unbind forgets the window's file, for a new workbook: autosave then waits for
// the next Save, so the blank workbook never overwrites the old file.
func (recent *recentWorkbooks) unbind() {
	recent.mu.Lock()
	defer recent.mu.Unlock()
	recent.current = ""
	recent.offered = ""
}

func (recent *recentWorkbooks) currentPath() string {
	recent.mu.Lock()
	defer recent.mu.Unlock()
	return recent.current
}

// dialogFolder is where the open and save dialogs start: the folder of the
// file this window autosaves to, else of the most recent file whose folder
// still exists, else "" so the system picks.
func (recent *recentWorkbooks) dialogFolder() string {
	recent.mu.Lock()
	candidates := append([]string{recent.current}, recent.paths...)
	recent.mu.Unlock()
	for _, path := range candidates {
		if path == "" {
			continue
		}
		folder := filepath.Dir(path)
		if info, err := os.Stat(folder); err == nil && info.IsDir() {
			return folder
		}
	}
	return ""
}

// revealArguments is the command that shows a file in the system file manager.
func revealArguments(goos, path string) (string, []string) {
	switch goos {
	case "windows":
		return "explorer", []string{"/select," + path}
	case "darwin":
		return "open", []string{"-R", path}
	default:
		return "xdg-open", []string{filepath.Dir(path)}
	}
}

func revealInFolder(path string) error {
	if path == "" {
		return errors.New("this workbook has not been saved to a file yet")
	}
	if _, err := os.Stat(path); err != nil {
		return errors.New("the file is no longer where it was saved")
	}
	name, args := revealArguments(runtime.GOOS, path)
	// explorer exits non-zero even when it opens the folder, so only a failure
	// to start is reported.
	command := exec.Command(name, args...)
	if err := command.Start(); err != nil {
		return err
	}
	go func() { _ = command.Wait() }()
	return nil
}

// autosave writes content to the window's file and returns its path, or "" when
// the window is not bound to a file.
func (recent *recentWorkbooks) autosave(content string) (string, error) {
	path := recent.currentPath()
	if path == "" {
		return "", nil
	}
	return writeWorkbookFile(path, content)
}

// openRecent reads a file from the recent list and offers it for opening.
func (recent *recentWorkbooks) openRecent(path string) (map[string]string, error) {
	if !recent.openable(path) {
		return nil, errors.New("that file is not in the recent list")
	}
	content, err := readWorkbookFile(path)
	if err != nil {
		return nil, err
	}
	recent.offer(path)
	return map[string]string{"name": filepath.Base(path), "content": content}, nil
}

// requestOpen remembers a file the system asked this window to open: one given
// on the command line by a double-click, or passed on by a second launch. Like
// a file chosen in the open dialog, it is offered when the page takes it and
// bound only once the page agrees to replace the workbook.
func (recent *recentWorkbooks) requestOpen(path string) {
	if path == "" {
		return
	}
	recent.mu.Lock()
	defer recent.mu.Unlock()
	recent.requested = path
}

// takeRequested reads the requested file, offers it for binding and forgets the
// request. It returns empty values when nothing is waiting.
func (recent *recentWorkbooks) takeRequested() (map[string]string, error) {
	recent.mu.Lock()
	path := recent.requested
	recent.requested = ""
	recent.mu.Unlock()
	if path == "" {
		return map[string]string{}, nil
	}
	content, err := readWorkbookFile(path)
	if err != nil {
		return nil, err
	}
	recent.offer(path)
	return map[string]string{"name": filepath.Base(path), "content": content}, nil
}

// requestedWorkbookPath finds the workbook file among command-line arguments,
// made absolute against dir (the launching process's working directory). It
// returns "" when no argument names a workbook file.
func requestedWorkbookPath(args []string, dir string) string {
	for _, arg := range args {
		if strings.HasPrefix(arg, "-") || !strings.EqualFold(filepath.Ext(arg), workbookFileExtension) {
			continue
		}
		if !filepath.IsAbs(arg) && dir != "" {
			arg = filepath.Join(dir, arg)
		}
		if absolute, err := filepath.Abs(arg); err == nil {
			return absolute
		}
		return arg
	}
	return ""
}
