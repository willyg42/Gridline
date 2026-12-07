package server

import (
	"net/http"
	"strings"
	"testing"
)

func TestSourceInfoEndpointOnDemoData(t *testing.T) {
	recorder := do(identityApp().routes(), "ana", http.MethodGet, "/api/v1/source-info?source="+demoSource, "")
	body := recorder.Body.String()
	if recorder.Code != http.StatusOK || !strings.Contains(body, `"sample":true`) || !strings.Contains(body, `"creditsPerHour":1`) {
		t.Errorf("%d %s", recorder.Code, body)
	}
	if bad := do(identityApp().routes(), "ana", http.MethodGet, "/api/v1/source-info?source=nope", ""); bad.Code == http.StatusOK {
		t.Error("an unknown source must be refused")
	}
}
