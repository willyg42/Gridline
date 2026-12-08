package main

import "testing"

func TestCallerIdentityIsOffByDefault(t *testing.T) {
	t.Setenv("GRIDLINE_IDENTITY", "")
	t.Setenv("APP_DATA_MODE", "snowflake")
	if caller, err := callerIdentityFromEnv(); err != nil || caller {
		t.Fatalf("caller = %v, %v", caller, err)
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
