package server

import (
	"errors"
	"strings"
	"testing"
)

func TestASnowflakeErrorSaysWhatToDo(t *testing.T) {
	for message, want := range map[string]string{
		"list Snowflake sources: 090073 (22000): Warehouse 'GRIDLINE_TEST_WH' cannot be resumed because resource monitor 'M' has exceeded its quota.": "Snowflake has stopped the warehouse GRIDLINE_TEST_WH: its credit quota is used up",
		"read page: 000630 (57014): Statement reached its statement or warehouse timeout of 120 second(s) and was canceled.":                          "ran longer than its time limit",
		"000606 (57P03): No active warehouse selected in the current session.":                                                                        "No warehouse is chosen",
		"390114 (08001): Authentication token has expired.  The user must authenticate again.":                                                        "sign-in has expired",
		"002003 (02000): SQL compilation error: Object 'DB.S.T' does not exist or not authorized.":                                                    "cannot find this table",
		"002003 (02000): Warehouse 'BIG\nWH' does not exist or not authorized.":                                                                       "cannot use the warehouse BIG WH",
	} {
		if got := warehouseProblem(errors.New(message)); !strings.Contains(got, want) {
			t.Errorf("warehouseProblem(%q) = %q, want it to contain %q", message, got, want)
		}
	}
	if got := warehouseProblem(errors.New("list Snowflake sources: 100035: something internal")); got != "" {
		t.Errorf("an error only the log explains: %q", got)
	}
	if got := warehouseProblem(nil); got != "" {
		t.Errorf("no error: %q", got)
	}
}
