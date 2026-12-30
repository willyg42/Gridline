// Package signin starts Gridline when its person signs in to this computer, at
// their wish only: one entry of their own, which needs no administrator, in
// the place the system keeps such entries (the user's Run key on Windows, a
// launch agent on macOS, an autostart entry on Linux).
package signin

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// BackgroundFlag is the argument an entry starts Gridline with: no browser
// opens, and the desktop window starts minimised.
const BackgroundFlag = "-background"

// FolderEnv names a folder that stands in for the system's own place, so that
// tests and test servers register nothing that starts.
const FolderEnv = "GRIDLINE_SIGN_IN_FOLDER"

// Status is what is registered now.
type Status struct {
	// Found says there is an entry, and Program is what it starts.
	Found   bool
	Program string
	// Disabled says the person turned the entry off in the system's own
	// settings, which is theirs to undo there.
	Disabled bool
}

// Registrar keeps the one entry.
type Registrar interface {
	Status() (Status, error)
	TurnOn(program string) error
	TurnOff() error
}

// ForThisComputer is the registrar of this system, or nil where there is none.
// pretend says it is a stand-in folder, which starts nothing.
func ForThisComputer() (registrar Registrar, pretend bool) {
	if dir := strings.TrimSpace(os.Getenv(FolderEnv)); dir != "" {
		format, ok := formats[runtime.GOOS]
		if !ok {
			return nil, true
		}
		return folderEntry{dir: dir, format: format}, true
	}
	return systemRegistrar(), false
}

// Temporary says whether a program runs from a place that is emptied: a build
// by `go run` or a test, a file opened inside an archive, or a disk image's
// private copy. An entry for it would soon start nothing.
func Temporary(program string) bool {
	paths := withResolved(program)
	for _, path := range paths {
		for _, part := range strings.Split(filepath.ToSlash(path), "/") {
			if strings.HasPrefix(part, "go-build") || part == "AppTranslocation" {
				return true
			}
		}
	}
	for _, temp := range withResolved(os.TempDir()) {
		for _, path := range paths {
			if inside(path, temp) {
				return true
			}
		}
	}
	return false
}

// withResolved is a path as given and with its links and short names resolved.
func withResolved(path string) []string {
	paths := []string{filepath.Clean(path)}
	if resolved, err := filepath.EvalSymlinks(path); err == nil && resolved != paths[0] {
		paths = append(paths, resolved)
	}
	return paths
}

func inside(path, dir string) bool {
	relative, err := filepath.Rel(dir, path)
	return err == nil && relative != "." && relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator))
}

// SameProgram says whether two paths name the same file.
func SameProgram(a, b string) bool {
	if filepath.Clean(a) == filepath.Clean(b) {
		return true
	}
	first, err := os.Stat(a)
	if err != nil {
		return false
	}
	second, err := os.Stat(b)
	return err == nil && os.SameFile(first, second)
}

// folderEntry keeps the entry as a file in a folder: how macOS and Linux do
// it, and what stands in for the system's place in tests.
type folderEntry struct {
	dir    string
	format entryFormat
}

func (entry folderEntry) path() string { return filepath.Join(entry.dir, entry.format.file) }

func (entry folderEntry) Status() (Status, error) {
	data, err := os.ReadFile(entry.path())
	if errors.Is(err, fs.ErrNotExist) {
		return Status{}, nil
	}
	if err != nil {
		return Status{}, err
	}
	program, disabled := entry.format.parse(string(data))
	return Status{Found: true, Program: program, Disabled: disabled}, nil
}

func (entry folderEntry) TurnOn(program string) error {
	content, err := entry.format.render(program)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(entry.dir, 0o700); err != nil {
		return err
	}
	temp := entry.path() + ".tmp"
	if err := os.WriteFile(temp, []byte(content), 0o600); err != nil {
		return err
	}
	return os.Rename(temp, entry.path())
}

func (entry folderEntry) TurnOff() error {
	err := os.Remove(entry.path())
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	return err
}
