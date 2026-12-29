package main

import (
	"io"
	"log/slog"
	"strings"
	"testing"
)

func TestTheAuditLogNeedsCallerIdentity(t *testing.T) {
	for _, name := range []string{"GRIDLINE_SESSION_TABLE", "GRIDLINE_EXPORT_TABLE", "GRIDLINE_WORKBOOK_TABLE", "GRIDLINE_EXPORT_STAGED", "GRIDLINE_DEMO_HOSTED"} {
		t.Setenv(name, "")
	}
	t.Setenv("APP_DATA_MODE", "snowflake")
	t.Setenv("GRIDLINE_AUDIT_REVIEWERS", "ana")
	if _, err := sharedStateOptionsFromEnv(true); err == nil || !strings.Contains(err.Error(), "GRIDLINE_AUDIT_TABLE") {
		t.Fatalf("reviewers without a log: %v", err)
	}
	t.Setenv("GRIDLINE_AUDIT_TABLE", "GRIDLINE_APP.APP.AUDIT_LOG")
	if _, err := sharedStateOptionsFromEnv(false); err == nil || !strings.Contains(err.Error(), "GRIDLINE_IDENTITY=caller") {
		t.Fatalf("a log without verified people: %v", err)
	}
}

func TestTheHostedDemoIsRefusedWithRealData(t *testing.T) {
	isolateUserFolders(t)
	t.Setenv("GRIDLINE_DEMO_HOSTED", "on")
	t.Setenv("APP_DATA_MODE", "snowflake")
	if _, err := newRuntime(slog.New(slog.NewTextHandler(io.Discard, nil))); err == nil || !strings.Contains(err.Error(), "APP_DATA_MODE=demo") {
		t.Fatalf("err = %v", err)
	}
}
