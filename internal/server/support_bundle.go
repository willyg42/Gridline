package server

import (
	"archive/zip"
	"bytes"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"
)

// supportLogLines is how many recent log lines the support bundle keeps.
const supportLogLines = 1000

// LogBuffer keeps the most recent log lines in memory so a support bundle can
// include them even when the process has no console (the desktop window).
type LogBuffer struct {
	mu      sync.Mutex
	lines   []string
	max     int
	partial string
	tee     io.Writer
}

// NewLogBuffer returns a buffer that keeps at most max lines.
func NewLogBuffer(max int) *LogBuffer {
	if max <= 0 {
		max = supportLogLines
	}
	return &LogBuffer{max: max}
}

// Tee also sends every line to writer from now on, after the lines already kept.
func (buffer *LogBuffer) Tee(writer io.Writer) {
	buffer.mu.Lock()
	defer buffer.mu.Unlock()
	for _, line := range buffer.lines {
		_, _ = writer.Write([]byte(line + "\n"))
	}
	buffer.tee = writer
}

// Write implements io.Writer; it never fails, so it is safe beside other writers.
func (buffer *LogBuffer) Write(data []byte) (int, error) {
	buffer.mu.Lock()
	defer buffer.mu.Unlock()
	if buffer.tee != nil {
		_, _ = buffer.tee.Write(data)
	}
	text := buffer.partial + string(data)
	parts := strings.Split(text, "\n")
	buffer.partial = parts[len(parts)-1]
	for _, line := range parts[:len(parts)-1] {
		if line == "" {
			continue
		}
		buffer.lines = append(buffer.lines, line)
	}
	if extra := len(buffer.lines) - buffer.max; extra > 0 {
		buffer.lines = append([]string(nil), buffer.lines[extra:]...)
	}
	return len(data), nil
}

// Lines returns a copy of the kept lines, oldest first.
func (buffer *LogBuffer) Lines() []string {
	buffer.mu.Lock()
	defer buffer.mu.Unlock()
	return append([]string(nil), buffer.lines...)
}

// supportInfo is what the support bundle reports about this process.
type supportInfo struct {
	version string
	logs    *LogBuffer
	// logDir holds the previous run's log file, when there is one.
	logDir string
	// openFolder shows a folder in the file manager; nil uses the system's.
	openFolder func(string) error
}

// WithVersion names the server's version in the files it writes, where there
// is no support bundle to say it.
func WithVersion(version string) RuntimeOption {
	return func(app *application) { app.version = version }
}

func (app application) versionText() string {
	if app.version == "" && app.support != nil {
		return app.support.version
	}
	return app.version
}

// WithSupportBundle (logDir may be empty) turns on GET /api/v1/support-bundle: a zip with the version,
// the platform and the recent log lines with secrets removed. Use it for local
// runs only; a hosted deployment should not hand its logs to every caller.
func WithSupportBundle(version string, logs *LogBuffer, logDir string) RuntimeOption {
	return func(app *application) {
		app.support = &supportInfo{version: version, logs: logs, logDir: logDir}
	}
}

var redactions = []struct {
	pattern *regexp.Regexp
	replace string
}{
	{regexp.MustCompile(`-----BEGIN [A-Z ]+-----.*?-----END [A-Z ]+-----`), "[redacted key]"},
	{regexp.MustCompile(`(?i)\bBearer\s+[A-Za-z0-9._~+/=-]+`), "Bearer [redacted]"},
	{regexp.MustCompile(`(?i)("[^"]*(?:password|passphrase|token|secret|authorization|private_?key|api_?key|access_?key|credential)[^"]*"\s*:\s*)"(?:[^"\\]|\\.)*"`), `$1"[redacted]"`},
	{regexp.MustCompile(`(?i)\b(password|passphrase|token|secret|authorization|private_?key|api_?key)\b(\s*[=:]\s*)[^\s,;"&]+`), "$1$2[redacted]"},
	{regexp.MustCompile(`(?i)([?&](?:token|access_token|code|password|key)=)[^&\s"]+`), "$1[redacted]"},
	{regexp.MustCompile(`eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*`), "[redacted token]"},
}

// redactLine removes secrets and the person's home folder from one log line.
func redactLine(line string) string {
	for _, rule := range redactions {
		line = rule.pattern.ReplaceAllString(line, rule.replace)
	}
	if home, err := os.UserHomeDir(); err == nil && len(home) > 3 {
		line = strings.ReplaceAll(line, home, "~")
		line = strings.ReplaceAll(line, strings.ReplaceAll(home, `\`, `\\`), "~")
		line = strings.ReplaceAll(line, strings.ReplaceAll(home, `\`, `/`), "~")
	}
	return line
}

// buildSupportBundle returns the zip bytes for the bundle.
func (info supportInfo) buildSupportBundle(mode string, managed bool, now time.Time) ([]byte, error) {
	var lines []string
	if info.logs != nil {
		lines = info.logs.Lines()
	}
	previous := readPreviousRunLog(info.logDir, supportLogLines)
	summary := fmt.Sprintf(`Gridline support bundle
Created: %s
Version: %s
Platform: %s/%s
Go: %s
Data mode: %s
Managed: %t
Log lines: %d (most recent, oldest first)
Previous run lines: %d (previous-run.jsonl; the run before this one, for a crash or restart)

Secrets, tokens, passwords and key material are removed from the log lines and
your home folder is shortened to ~. Error messages can still name tables or
accounts, so read logs.jsonl before sending it.
`, now.UTC().Format(time.RFC3339), info.version, runtime.GOOS, runtime.GOARCH, runtime.Version(), mode, managed, len(lines), len(previous))
	var logText strings.Builder
	for _, line := range lines {
		logText.WriteString(redactLine(line))
		logText.WriteByte('\n')
	}
	var previousText strings.Builder
	for _, line := range previous {
		previousText.WriteString(redactLine(line))
		previousText.WriteByte('\n')
	}
	var buffer bytes.Buffer
	archive := zip.NewWriter(&buffer)
	files := []struct{ name, body string }{{"summary.txt", summary}, {"logs.jsonl", logText.String()}}
	if len(previous) > 0 {
		files = append(files, struct{ name, body string }{"previous-run.jsonl", previousText.String()})
	}
	for _, file := range files {
		writer, err := archive.Create(file.name)
		if err != nil {
			return nil, err
		}
		if _, err := writer.Write([]byte(file.body)); err != nil {
			return nil, err
		}
	}
	if err := archive.Close(); err != nil {
		return nil, err
	}
	return buffer.Bytes(), nil
}

func (app application) handleSupportBundle(w http.ResponseWriter, _ *http.Request) {
	if app.support == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "a support bundle is not available here"})
		return
	}
	now := time.Now()
	data, err := app.support.buildSupportBundle(app.supportMode, app.supportManaged, now)
	if err != nil {
		app.logger.Error("support bundle failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "the support bundle could not be created"})
		return
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="gridline-support-%s.zip"`, now.Format("20060102-150405")))
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(data)
}
