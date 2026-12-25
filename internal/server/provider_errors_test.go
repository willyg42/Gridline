package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func providerErrorResponse(t *testing.T, err error) (int, string) {
	t.Helper()
	recorder := httptest.NewRecorder()
	application{logger: slog.Default()}.writeProviderError(recorder, "test", err)
	var body struct {
		Error string `json:"error"`
	}
	if decodeErr := json.NewDecoder(recorder.Body).Decode(&body); decodeErr != nil {
		t.Fatal(decodeErr)
	}
	return recorder.Code, body.Error
}

func TestASearchOnATableWithoutSearchColumnsSaysWhatToDo(t *testing.T) {
	status, message := providerErrorResponse(t, fmt.Errorf("count matching rows: %w", model.ErrSearchDisabled))
	if status != http.StatusBadRequest || message != model.ErrSearchDisabled.Error() {
		t.Fatalf("status %d, message %q; the person must see how to turn search on", status, message)
	}
}

func TestAnErrorWrittenForThePersonIsShownEvenWhenItNamesSnowflake(t *testing.T) {
	written := "LOOKUP from another Snowflake table runs once you connect to Snowflake"
	status, message := providerErrorResponse(t, fmt.Errorf("validate calculated column: %w", model.ShownError{Message: written}))
	if status != http.StatusBadRequest || message != written {
		t.Fatalf("status %d, message %q; the demo's own explanation must reach the person", status, message)
	}
}

func TestOtherSnowflakeFailuresStayGeneric(t *testing.T) {
	status, message := providerErrorResponse(t, errors.New("query Snowflake pivot: 000904 (42000): invalid identifier"))
	if status != http.StatusBadGateway || strings.Contains(message, "000904") {
		t.Fatalf("status %d, message %q; provider detail belongs in the log", status, message)
	}
}
