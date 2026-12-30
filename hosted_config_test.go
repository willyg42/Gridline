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

func TestTableRulesNeedStewardsAndVerifiedPeople(t *testing.T) {
	for _, name := range []string{"GRIDLINE_SESSION_TABLE", "GRIDLINE_EXPORT_TABLE", "GRIDLINE_WORKBOOK_TABLE", "GRIDLINE_EXPORT_STAGED", "GRIDLINE_AUDIT_TABLE", "GRIDLINE_AUDIT_REVIEWERS", "GRIDLINE_SCHEDULE_TABLE", "GRIDLINE_STEWARDS"} {
		t.Setenv(name, "")
	}
	t.Setenv("APP_DATA_MODE", "snowflake")
	t.Setenv("GRIDLINE_RULES_TABLE", "GRIDLINE_APP.APP.TABLE_RULES")
	if _, err := sharedStateOptionsFromEnv(true); err == nil || !strings.Contains(err.Error(), "GRIDLINE_STEWARDS") {
		t.Fatalf("rules nobody may set: %v", err)
	}
	t.Setenv("GRIDLINE_STEWARDS", "carla")
	if _, err := sharedStateOptionsFromEnv(false); err == nil || !strings.Contains(err.Error(), "GRIDLINE_IDENTITY=caller") {
		t.Fatalf("stewards nobody is verified as: %v", err)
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

func TestHostedSchedulesNeedCallerIdentityAndAMailServer(t *testing.T) {
	for _, name := range []string{"GRIDLINE_SESSION_TABLE", "GRIDLINE_EXPORT_TABLE", "GRIDLINE_WORKBOOK_TABLE", "GRIDLINE_EXPORT_STAGED", "GRIDLINE_AUDIT_TABLE", "GRIDLINE_AUDIT_REVIEWERS", "GRIDLINE_MAIL_HOST"} {
		t.Setenv(name, "")
	}
	t.Setenv("APP_DATA_MODE", "snowflake")
	t.Setenv("GRIDLINE_SCHEDULE_TABLE", "GRIDLINE_APP.APP.SCHEDULES")
	if _, err := sharedStateOptionsFromEnv(false); err == nil || !strings.Contains(err.Error(), "GRIDLINE_IDENTITY=caller") {
		t.Fatalf("schedules without verified people: %v", err)
	}
	if _, err := sharedStateOptionsFromEnv(true); err == nil || !strings.Contains(err.Error(), "GRIDLINE_MAIL_HOST") {
		t.Fatalf("schedules with nowhere to send: %v", err)
	}
	t.Setenv("GRIDLINE_SCHEDULE_TABLE", "")
	t.Setenv("GRIDLINE_MAIL_HOST", "smtp.example.com")
	t.Setenv("GRIDLINE_MAIL_FROM", "reports@example.com")
	if _, err := sharedStateOptionsFromEnv(true); err == nil || !strings.Contains(err.Error(), "GRIDLINE_SCHEDULE_TABLE") {
		t.Fatalf("a mail server nothing uses: %v", err)
	}
}
