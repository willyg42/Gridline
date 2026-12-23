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

func columnStatistics(t *testing.T, body string) (int, model.ColumnStatistics) {
	t.Helper()
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/column-statistics", bytes.NewBufferString(body))
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	var result model.ColumnStatistics
	if recorder.Code == http.StatusOK {
		if err := json.NewDecoder(recorder.Body).Decode(&result); err != nil {
			t.Fatal(err)
		}
	}
	return recorder.Code, result
}

func TestColumnStatisticsEndpointSummarizesTheFilteredRows(t *testing.T) {
	code, result := columnStatistics(t, `{"column":"region","filters":[{"column":"region","operator":"equals","value":"West"}]}`)
	if code != http.StatusOK {
		t.Fatalf("status = %d", code)
	}
	if result.Kind != "text" || result.Distinct != 1 || result.Rows == 0 || result.Blank != 0 || len(result.TopValues) != 1 || result.TopValues[0].Value != "West" {
		t.Fatalf("result = %+v", result)
	}
	code, result = columnStatistics(t, `{"column":"transactions"}`)
	if code != http.StatusOK || result.Kind != "number" || result.Rows != demo.RowCount || len(result.Histogram) != model.ColumnStatisticsBuckets {
		t.Fatalf("status = %d result = %+v", code, result)
	}
	var total int64
	for _, bucket := range result.Histogram {
		total += bucket.Count
	}
	if total != result.Rows-result.Blank {
		t.Fatalf("every non-blank value is in one bucket: %d of %d", total, result.Rows)
	}
	code, result = columnStatistics(t, `{"column":"business_date"}`)
	if code != http.StatusOK || result.Kind != "date" || result.Minimum != "2025-10-28" || result.Maximum != "2026-10-27" || len(result.Histogram) != model.ColumnStatisticsBuckets {
		t.Fatalf("status = %d result = %+v", code, result)
	}
}

func TestColumnStatisticsEndpointRefusesABadRequest(t *testing.T) {
	if code, _ := columnStatistics(t, `{"column":""}`); code != http.StatusBadRequest {
		t.Fatalf("status = %d", code)
	}
	if code, _ := columnStatistics(t, `not json`); code != http.StatusBadRequest {
		t.Fatalf("status = %d", code)
	}
}
