package desktop

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestOnlyExportDownloadsAreSavable(t *testing.T) {
	for _, path := range []string{"/api/v1/exports/abc_123-X/download", "/api/v1/export-jobs/job1/files/sales%20(1).csv"} {
		if !isSavableDownload(path) {
			t.Errorf("%s should be savable", path)
		}
	}
	for _, path := range []string{"", "/api/v1/connections", "/api/v1/exports/a/b/download", "/api/v1/export-jobs/j/files/..", "/api/v1/exports/../x/download", "http://x/api/v1/exports/a/download", "/api/v1/export-jobs/j/files/a/b"} {
		if isSavableDownload(path) {
			t.Errorf("%s should be refused", path)
		}
	}
}

func TestSaveDownloadWritesTheBodyToTheChosenFile(t *testing.T) {
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/csv")
		_, _ = w.Write([]byte("a,b\n"))
		w.(http.Flusher).Flush()
		_, _ = w.Write([]byte("1,2\n"))
	})
	destination := filepath.Join(t.TempDir(), "out.csv")
	if err := saveDownload(context.Background(), handler, "/api/v1/exports/id1/download", destination); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(destination)
	if string(data) != "a,b\n1,2\n" {
		t.Fatalf("file holds %q", data)
	}
	entries, _ := os.ReadDir(filepath.Dir(destination))
	if len(entries) != 1 {
		t.Fatalf("a temporary file was left behind: %v", entries)
	}
}

func TestSaveDownloadReportsTheServersReasonAndKeepsTheOldFile(t *testing.T) {
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusGone)
		_, _ = w.Write([]byte(`{"error":"this export link has expired; start the export again"}`))
	})
	destination := filepath.Join(t.TempDir(), "out.csv")
	if err := os.WriteFile(destination, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}
	err := saveDownload(context.Background(), handler, "/api/v1/exports/id1/download", destination)
	if err == nil || !strings.Contains(err.Error(), "expired") {
		t.Fatalf("error = %v", err)
	}
	if data, _ := os.ReadFile(destination); string(data) != "old" {
		t.Fatalf("the earlier file changed: %q", data)
	}
}

func TestSaveDownloadRefusesOtherPaths(t *testing.T) {
	handler := http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Fatal("handler must not run") })
	if err := saveDownload(context.Background(), handler, "/api/v1/connections", filepath.Join(t.TempDir(), "x")); err == nil {
		t.Fatal("expected a refusal")
	}
}
