package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestLoginTokenJoinsServiceAndCallerWithADot(t *testing.T) {
	if got := loginToken("svc", "caller"); got != "svc.caller" {
		t.Fatalf("got %q", got)
	}
}

func TestLoginTokenFallsBackToTheServiceTokenAlone(t *testing.T) {
	for _, caller := range []string{"", "  ", "\n"} {
		if got := loginToken(" svc\n", caller); got != "svc" {
			t.Fatalf("caller %q: got %q", caller, got)
		}
	}
}

func TestHeaderReportNeverContainsTheToken(t *testing.T) {
	h := http.Header{}
	h.Set(userHeader, "ANALYST")
	h.Set(tokenHeader, "secret-token-value")
	report := reportHeaders(h)
	if !report.TokenPresent || report.TokenLength != len("secret-token-value") || report.User != "ANALYST" {
		t.Fatalf("unexpected report: %+v", report)
	}
	if strings.Contains(strings.ToLower(jsonOf(t, report)), "secret-token-value") {
		t.Fatal("the report leaked the token")
	}
}

func TestHeaderReportWithoutHeaders(t *testing.T) {
	report := reportHeaders(http.Header{})
	if report.UserPresent || report.EmailPresent || report.TokenPresent || report.TokenLength != 0 {
		t.Fatalf("unexpected report: %+v", report)
	}
}

func jsonOf(t *testing.T, v any) string {
	t.Helper()
	data, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}
