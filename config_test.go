package main

import (
	"strings"
	"testing"
)

func TestCallerIdentityIsOffByDefault(t *testing.T) {
	t.Setenv("GRIDLINE_IDENTITY", "")
	t.Setenv("APP_DATA_MODE", "snowflake")
	if caller, err := callerIdentityFromEnv(); err != nil || caller {
		t.Fatalf("caller = %v, %v", caller, err)
	}
}

func TestSharedStateIsOffUnlessATableIsNamed(t *testing.T) {
	t.Setenv("GRIDLINE_SESSION_TABLE", "")
	t.Setenv("GRIDLINE_EXPORT_TABLE", "")
	t.Setenv("GRIDLINE_WORKBOOK_TABLE", "")
	if options, err := sharedStateOptionsFromEnv(false); err != nil || options != nil {
		t.Fatalf("options = %v, %v", options, err)
	}
	t.Setenv("GRIDLINE_SESSION_TABLE", "GRIDLINE_APP.APP.QUERY_SESSIONS")
	t.Setenv("APP_DATA_MODE", "demo")
	if _, err := sharedStateOptionsFromEnv(false); err == nil {
		t.Fatal("a session table without Snowflake must be refused")
	}
	t.Setenv("GRIDLINE_SESSION_TABLE", "")
	t.Setenv("GRIDLINE_EXPORT_TABLE", "GRIDLINE_APP.APP.EXPORT_TICKETS")
	if _, err := sharedStateOptionsFromEnv(false); err == nil {
		t.Fatal("an export table without Snowflake must be refused")
	}
}

func TestWorkbooksNeedCallerIdentity(t *testing.T) {
	t.Setenv("GRIDLINE_SESSION_TABLE", "")
	t.Setenv("GRIDLINE_EXPORT_TABLE", "")
	t.Setenv("GRIDLINE_WORKBOOK_TABLE", "GRIDLINE_APP.APP.WORKBOOKS")
	t.Setenv("APP_DATA_MODE", "snowflake")
	_, err := sharedStateOptionsFromEnv(false)
	if err == nil || !strings.Contains(err.Error(), "GRIDLINE_IDENTITY=caller") {
		t.Fatalf("workbooks without caller identity must be refused, got %v", err)
	}
}

func TestStagedExportsAreOffByDefault(t *testing.T) {
	t.Setenv("GRIDLINE_SESSION_TABLE", "")
	t.Setenv("GRIDLINE_EXPORT_TABLE", "")
	t.Setenv("GRIDLINE_WORKBOOK_TABLE", "")
	t.Setenv("GRIDLINE_EXPORT_STAGED", "")
	if options, err := sharedStateOptionsFromEnv(false); err != nil || options != nil {
		t.Fatalf("options = %v, %v", options, err)
	}
	t.Setenv("GRIDLINE_EXPORT_STAGED", "On")
	if options, err := sharedStateOptionsFromEnv(false); err != nil || len(options) != 1 {
		t.Fatalf("staged exports with jobs in this process: %v, %v", options, err)
	}
	t.Setenv("GRIDLINE_EXPORT_STAGED", "yes")
	if _, err := sharedStateOptionsFromEnv(false); err == nil {
		t.Fatal("an unknown value must be refused")
	}
}

func TestCallerIdentityNeedsSnowflakeMode(t *testing.T) {
	t.Setenv("GRIDLINE_IDENTITY", "caller")
	t.Setenv("APP_DATA_MODE", "demo")
	if _, err := callerIdentityFromEnv(); err == nil {
		t.Fatal("caller identity without Snowflake must be refused")
	}
	t.Setenv("APP_DATA_MODE", "snowflake")
	if caller, err := callerIdentityFromEnv(); err != nil || !caller {
		t.Fatalf("caller = %v, %v", caller, err)
	}
	t.Setenv("GRIDLINE_IDENTITY", "header")
	if _, err := callerIdentityFromEnv(); err == nil {
		t.Fatal("an unknown identity mode must be refused")
	}
}
