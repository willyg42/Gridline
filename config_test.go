package main

import "testing"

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
	if options, err := sharedStateOptionsFromEnv(); err != nil || options != nil {
		t.Fatalf("options = %v, %v", options, err)
	}
	t.Setenv("GRIDLINE_SESSION_TABLE", "GRIDLINE_APP.APP.QUERY_SESSIONS")
	t.Setenv("APP_DATA_MODE", "demo")
	if _, err := sharedStateOptionsFromEnv(); err == nil {
		t.Fatal("a session table without Snowflake must be refused")
	}
	t.Setenv("GRIDLINE_SESSION_TABLE", "")
	t.Setenv("GRIDLINE_EXPORT_TABLE", "GRIDLINE_APP.APP.EXPORT_TICKETS")
	if _, err := sharedStateOptionsFromEnv(); err == nil {
		t.Fatal("an export table without Snowflake must be refused")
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
