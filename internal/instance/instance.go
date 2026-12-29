// Package instance keeps one Gridline per person on a computer. Two would
// write the same schedules and history files and run each schedule twice, so
// the first holds a lock for as long as it runs, however it ends, and says
// where it is so that a later start goes there.
package instance

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"time"
)

// ErrRunning says another Gridline holds the lock.
var ErrRunning = errors.New("Gridline is already running")

// Running says where the one that runs is. It holds no secret.
type Running struct {
	// Address is a browser version's, such as "http://127.0.0.1:8080".
	Address string `json:"address,omitempty"`
	// Window says it is the desktop app, which has no address: starting
	// Program again brings its window forward.
	Window  bool   `json:"window,omitempty"`
	Program string `json:"program,omitempty"`
	Version string `json:"version,omitempty"`
}

// Lock is held by the one that runs.
type Lock struct {
	dir  string
	file *os.File
}

func placePath(dir string) string { return filepath.Join(dir, "running.json") }

// Take takes the lock of the person whose folder dir is, or answers ErrRunning.
func Take(dir string) (*Lock, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	file, err := os.OpenFile(filepath.Join(dir, "running.lock"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	if err := lockFile(file); err != nil {
		_ = file.Close()
		return nil, err
	}
	// Where an earlier one was, had it not ended well.
	_ = os.Remove(placePath(dir))
	return &Lock{dir: dir, file: file}, nil
}

// Announce says where this one is, once it can be reached.
func (lock *Lock) Announce(running Running) error {
	data, err := json.Marshal(running)
	if err != nil {
		return err
	}
	temp := placePath(lock.dir) + ".tmp"
	if err := os.WriteFile(temp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(temp, placePath(lock.dir))
}

// Release gives the lock back; the system does so too when the process ends.
func (lock *Lock) Release() {
	_ = os.Remove(placePath(lock.dir))
	_ = lock.file.Close()
}

// Find reads where the one that holds the lock is, waiting for one that is
// still starting. It is only to be asked after ErrRunning.
func Find(dir string, wait time.Duration) (Running, bool) {
	for end := time.Now().Add(wait); ; time.Sleep(100 * time.Millisecond) {
		var running Running
		if data, err := os.ReadFile(placePath(dir)); err == nil && json.Unmarshal(data, &running) == nil {
			return running, true
		}
		if time.Now().After(end) {
			return Running{}, false
		}
	}
}
