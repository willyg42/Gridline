package server

import (
	"io"
	"log/slog"
	"net/http"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
)

func TestDemoPivotWithRowsOnlyAnswersThroughTheHandler(t *testing.T) {
	handler := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}.routes()
	response := do(handler, "", http.MethodPost, "/api/v1/pivot", `{"rows":["region"],"measures":[{"function":"count"}],"limit":500}`)
	if response.Code != http.StatusOK {
		t.Fatalf("status %d: %s", response.Code, response.Body.String())
	}
	if !strings.Contains(response.Body.String(), `"columns":[]`) && !strings.Contains(response.Body.String(), `"columns":null`) {
		t.Fatalf("body = %s", response.Body.String())
	}
}
