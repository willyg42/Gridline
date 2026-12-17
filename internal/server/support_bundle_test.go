package server

import (
	"archive/zip"
	"bytes"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestRedactLineRemovesSecrets(t *testing.T) {
	home, _ := os.UserHomeDir()
	cases := map[string]string{
		`{"msg":"x","password":"hunter2"}`: "hunter2",
		`{"msg":"x","private_key":"-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----"}`: "abc",
		`connect failed: password=hunter2 for user`:                                               "hunter2",
		`GET /?token=abcdef0123456789 200`:                                                        "abcdef0123456789",
		`Authorization: Bearer abc.def.ghi`:                                                       "abc.def.ghi",
		`jwt eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln done`:                                      "eyJhbGciOiJSUzI1NiJ9",
		`-----BEGIN PRIVATE KEY----- MIIEvQIBADANBg -----END PRIVATE KEY-----`:                    "MIIEvQIBADANBg",
	}
	for line, secret := range cases {
		if got := redactLine(line); strings.Contains(got, secret) {
			t.Errorf("secret %q survived in %q", secret, got)
		}
	}
	if home != "" && len(home) > 3 {
		if got := redactLine("opened " + home + "/profile.json"); strings.Contains(got, home) {
			t.Errorf("home folder survived: %q", got)
		}
	}
	if got := redactLine(`{"msg":"request","path":"/api/v1/count","duration":5}`); got != `{"msg":"request","path":"/api/v1/count","duration":5}` {
		t.Errorf("an ordinary line changed: %q", got)
	}
}

func TestLogBufferKeepsTheLatestLines(t *testing.T) {
	buffer := NewLogBuffer(3)
	_, _ = buffer.Write([]byte("one\ntwo\nthr"))
	_, _ = buffer.Write([]byte("ee\nfour\nfive\n"))
	got := strings.Join(buffer.Lines(), ",")
	if got != "three,four,five" {
		t.Fatalf("kept %q", got)
	}
}

func TestSupportBundleEndpoint(t *testing.T) {
	logs := NewLogBuffer(10)
	_, _ = logs.Write([]byte(`{"msg":"login","password":"hunter2"}` + "\n" + `{"msg":"ok"}` + "\n"))
	app := application{logger: slog.New(slog.NewTextHandler(io.Discard, nil)), supportMode: "demo"}

	missing := httptest.NewRecorder()
	app.routes().ServeHTTP(missing, httptest.NewRequest(http.MethodGet, "/api/v1/support-bundle", nil))
	if missing.Code != http.StatusNotFound {
		t.Fatalf("without the option the bundle must be off, got %d", missing.Code)
	}

	app.support = &supportInfo{version: "v9.9.9", logs: logs}
	rec := httptest.NewRecorder()
	app.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/support-bundle", nil))
	if rec.Code != 200 || rec.Header().Get("Content-Type") != "application/zip" || !strings.Contains(rec.Header().Get("Content-Disposition"), "gridline-support-") {
		t.Fatalf("response: %d %v", rec.Code, rec.Header())
	}
	archive, err := zip.NewReader(bytes.NewReader(rec.Body.Bytes()), int64(rec.Body.Len()))
	if err != nil {
		t.Fatal(err)
	}
	files := map[string]string{}
	for _, file := range archive.File {
		reader, _ := file.Open()
		data, _ := io.ReadAll(reader)
		reader.Close()
		files[file.Name] = string(data)
	}
	if !strings.Contains(files["summary.txt"], "Version: v9.9.9") || !strings.Contains(files["summary.txt"], "Log lines: 2") {
		t.Fatalf("summary: %s", files["summary.txt"])
	}
	if strings.Contains(files["logs.jsonl"], "hunter2") || !strings.Contains(files["logs.jsonl"], `"msg":"ok"`) {
		t.Fatalf("logs: %s", files["logs.jsonl"])
	}
}
