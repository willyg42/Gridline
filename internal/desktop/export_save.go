package desktop

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// savableDownload names the only paths the page may ask the window to save: a
// direct export's one-time download and a prepared export's file. The page
// never supplies a destination; the person chooses it in a save dialog.
var savableDownload = regexp.MustCompile(`^/api/v1/(?:exports/[A-Za-z0-9_-]+/download|export-jobs/[A-Za-z0-9_-]+/files/[A-Za-z0-9._%~() -]+)$`)

// isSavableDownload reports whether path is a download the window may save.
func isSavableDownload(path string) bool {
	return savableDownload.MatchString(path) && !strings.Contains(path, "..")
}

// failureLimit bounds how much of a refused download's body is kept to explain it.
const failureLimit = 4 << 10

// downloadSink receives a handler's response: a successful body goes to the
// file as it is produced, so nothing is held in memory; any other status keeps
// only a short message.
type downloadSink struct {
	header  http.Header
	status  int
	file    io.Writer
	failure bytes.Buffer
}

func (sink *downloadSink) Header() http.Header { return sink.header }

func (sink *downloadSink) WriteHeader(status int) {
	if sink.status == 0 {
		sink.status = status
	}
}

func (sink *downloadSink) Write(data []byte) (int, error) {
	sink.WriteHeader(http.StatusOK)
	if sink.status == http.StatusOK {
		return sink.file.Write(data)
	}
	if room := failureLimit - sink.failure.Len(); room > 0 {
		sink.failure.Write(data[:min(room, len(data))])
	}
	return len(data), nil
}

// Flush lets a handler that flushes while streaming work with the sink.
func (sink *downloadSink) Flush() {}

// saveDownload runs the download through the application's own handler and
// writes the body to destination, through a temporary file so a failed
// download never leaves half a file where a finished one was.
func saveDownload(ctx context.Context, handler http.Handler, path, destination string) error {
	if !isSavableDownload(path) {
		return errors.New("this download cannot be saved from here")
	}
	if strings.TrimSpace(destination) == "" {
		return errors.New("no file name was chosen")
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, (&url.URL{Scheme: "http", Host: "wails.localhost", Path: path}).String(), nil)
	if err != nil {
		return err
	}
	temporary, err := os.CreateTemp(filepath.Dir(destination), ".gridline-export-*")
	if err != nil {
		return fmt.Errorf("the file could not be saved: %w", err)
	}
	defer os.Remove(temporary.Name())
	sink := &downloadSink{header: http.Header{}, file: temporary}
	handler.ServeHTTP(sink, request)
	if err := temporary.Close(); err != nil {
		return fmt.Errorf("the file could not be saved: %w", err)
	}
	if sink.status != http.StatusOK {
		return errors.New(failureMessage(sink))
	}
	if err := os.Rename(temporary.Name(), destination); err != nil {
		return fmt.Errorf("the file could not be saved: %w", err)
	}
	return nil
}

// failureMessage is the server's own error text when it gave one.
func failureMessage(sink *downloadSink) string {
	text := sink.failure.String()
	if start := strings.Index(text, `"error":"`); start >= 0 {
		rest := text[start+len(`"error":"`):]
		if end := strings.Index(rest, `"`); end > 0 {
			return rest[:end]
		}
	}
	return "the export could not be saved"
}
