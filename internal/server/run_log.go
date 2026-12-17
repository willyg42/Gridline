package server

import (
	"bufio"
	"os"
	"path/filepath"
	"sync"
)

const (
	runLogName      = "gridline.log"
	previousLogName = "gridline.previous.log"
	// runLogMaxBytes stops a runaway run from filling the disk: the file stops
	// growing at this size.
	runLogMaxBytes = 5 << 20
)

// DefaultLogDir is where a local run keeps its log files.
func DefaultLogDir() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "Gridline", "logs"), nil
}

// RunLog writes one run's log lines to a file. The file the last run left is
// kept beside it as the previous run's log, so a support bundle can show what
// happened before a crash or restart. Only the current and the previous run are
// kept. It is for local runs; a hosted deployment logs to its console.
type RunLog struct {
	mu      sync.Mutex
	file    *os.File
	written int64
	max     int64
}

// OpenRunLog starts a log in dir, moving the file a previous run left to the
// previous-run name.
func OpenRunLog(dir string) (*RunLog, error) {
	return openRunLog(dir, runLogMaxBytes)
}

func openRunLog(dir string, max int64) (*RunLog, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	current := filepath.Join(dir, runLogName)
	if _, err := os.Stat(current); err == nil {
		_ = os.Remove(filepath.Join(dir, previousLogName))
		if err := os.Rename(current, filepath.Join(dir, previousLogName)); err != nil {
			return nil, err
		}
	}
	file, err := os.OpenFile(current, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return nil, err
	}
	return &RunLog{file: file, max: max}, nil
}

// Write implements io.Writer. It never fails and stops writing at the size limit.
func (log *RunLog) Write(data []byte) (int, error) {
	log.mu.Lock()
	defer log.mu.Unlock()
	if log.file != nil && log.written < log.max {
		n, _ := log.file.Write(data)
		log.written += int64(n)
	}
	return len(data), nil
}

// Close closes the file.
func (log *RunLog) Close() {
	log.mu.Lock()
	defer log.mu.Unlock()
	if log.file != nil {
		_ = log.file.Close()
		log.file = nil
	}
}

// readPreviousRunLog returns the last maxLines lines of the previous run's log.
func readPreviousRunLog(dir string, maxLines int) []string {
	if dir == "" || maxLines <= 0 {
		return nil
	}
	file, err := os.Open(filepath.Join(dir, previousLogName))
	if err != nil {
		return nil
	}
	defer file.Close()
	var lines []string
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 64*1024), 1<<20)
	for scanner.Scan() {
		lines = append(lines, scanner.Text())
		if len(lines) > maxLines {
			lines = lines[1:]
		}
	}
	return lines
}
