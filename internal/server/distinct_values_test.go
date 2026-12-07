package server

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

func TestDistinctValuesEndpointIsBoundedAndFiltered(t *testing.T) {
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	body := bytes.NewBufferString(`{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","column":"region","search":"west","limit":2}`)
	request := httptest.NewRequest(http.MethodPost, "/api/v1/distinct-values", body)
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var result model.DistinctValueResult
	if err := json.NewDecoder(recorder.Body).Decode(&result); err != nil {
		t.Fatal(err)
	}
	if len(result.Values) != 2 || result.Values[0].Value != "Midwest" || result.Values[1].Value != "Southwest" {
		t.Fatalf("unexpected distinct values: %#v", result.Values)
	}
}
