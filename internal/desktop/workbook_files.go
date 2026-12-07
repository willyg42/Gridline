package desktop

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// maxWorkbookFileBytes bounds a workbook file read from disk. A workbook holds
// definitions, formulas and edited cells, never query results, so even a large
// one is far smaller than this.
const maxWorkbookFileBytes = 20 << 20

const workbookFileExtension = ".gridline"

// writeWorkbookFile saves workbook text chosen by the person in a save dialog.
// It adds the .gridline extension when the name has none, replaces the file
// through a temporary file so a failed write never leaves half a workbook, and
// returns the path written.
func writeWorkbookFile(path, content string) (string, error) {
	if strings.TrimSpace(path) == "" {
		return "", errors.New("no file name was chosen")
	}
	if len(content) > maxWorkbookFileBytes {
		return "", errors.New("the workbook is too large to save as a file")
	}
	if filepath.Ext(path) == "" {
		path += workbookFileExtension
	}
	temporary, err := os.CreateTemp(filepath.Dir(path), ".gridline-save-*")
	if err != nil {
		return "", fmt.Errorf("the file could not be saved: %w", err)
	}
	defer os.Remove(temporary.Name())
	if _, err := temporary.WriteString(content); err != nil {
		temporary.Close()
		return "", fmt.Errorf("the file could not be saved: %w", err)
	}
	if err := temporary.Close(); err != nil {
		return "", fmt.Errorf("the file could not be saved: %w", err)
	}
	if err := os.Rename(temporary.Name(), path); err != nil {
		return "", fmt.Errorf("the file could not be saved: %w", err)
	}
	return path, nil
}

// readWorkbookFile reads a workbook file chosen in an open dialog, refusing
// anything larger than maxWorkbookFileBytes.
func readWorkbookFile(path string) (string, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", fmt.Errorf("the file could not be opened: %w", err)
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, maxWorkbookFileBytes+1))
	if err != nil {
		return "", fmt.Errorf("the file could not be read: %w", err)
	}
	if len(data) > maxWorkbookFileBytes {
		return "", errors.New("the file is too large to be a workbook")
	}
	return string(data), nil
}
