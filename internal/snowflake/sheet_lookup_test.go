package snowflake

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/formula"
)

func compileWithRanges(t *testing.T, expression string, ranges map[string][]any) (sqlExpression, error) {
	t.Helper()
	node, err := formula.Parse(expression)
	if err != nil {
		return sqlExpression{}, err
	}
	if err := formula.BindRanges(node, ranges); err != nil {
		return sqlExpression{}, err
	}
	return compileFormulaNode(node, func(reference string) (sqlExpression, error) {
		return sqlExpression{SQL: quoteSnowflakeIdentifier(reference)}, nil
	})
}

func TestASheetLookupBecomesACaseOfBoundKeysAndResults(t *testing.T) {
	ranges := map[string][]any{
		"quotas!A2:A5": {"Avery", "blake", "", "AVERY"},
		"quotas!B2:B5": {120000.0, 95000.0, 1.0, 7.0},
	}
	got, err := compileWithRanges(t, `=XLOOKUP([Rep], Quotas!$A$2:A5, quotas!B2:B5, 0)`, ranges)
	if err != nil {
		t.Fatal(err)
	}
	wantSQL := `(CASE UPPER(TRIM(TO_VARCHAR("Rep"))) WHEN ? THEN ? WHEN ? THEN ? ELSE ? END)`
	wantArgs := []any{"AVERY", 120000.0, "BLAKE", 95000.0, 0.0}
	if got.SQL != wantSQL || !reflect.DeepEqual(got.Args, wantArgs) {
		t.Fatalf("got %q %#v\nwant %q %#v", got.SQL, got.Args, wantSQL, wantArgs)
	}
	// Results of mixed kinds are text; with no fourth argument a miss is NULL.
	got, err = compileWithRanges(t, `=XLOOKUP([Rep], 'Q4 targets'!A1:A2, 'Q4 targets'!B1:B2)`, map[string][]any{
		"q4 targets!A1:A2": {"x", 1001.0}, "q4 targets!B1:B2": {"Tier 1", 2.0},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(got.SQL, "ELSE NULL END)") || !reflect.DeepEqual(got.Args, []any{"X", "Tier 1", "1001", "2"}) {
		t.Fatalf("mixed results: %q %#v", got.SQL, got.Args)
	}
}

// supply (round 26): a lookup on Region and Month needed a pasted key column.
func TestASheetLookupMatchesOnRangesJoinedWithAmpersand(t *testing.T) {
	ranges := map[string][]any{
		"targets!A2:A3": {"Central", "West"},
		"targets!B2:B3": {"2026-10", "2026-11"},
		"targets!C2:C3": {501.0, 77.0},
	}
	got, err := compileWithRanges(t, `=XLOOKUP([Region]&"|"&[Month], Targets!A2:A3&"|"&Targets!B2:B3, Targets!C2:C3)`, ranges)
	if err != nil {
		t.Fatal(err)
	}
	wantArgs := []any{"|", "CENTRAL|2026-10", 501.0, "WEST|2026-11", 77.0}
	if !strings.Contains(got.SQL, "WHEN ? THEN ? WHEN ? THEN ?") || !reflect.DeepEqual(got.Args, wantArgs) {
		t.Fatalf("got %q %#v", got.SQL, got.Args)
	}
	for formulaText, want := range map[string]string{
		`=XLOOKUP([Region], Targets!A2:A3&Targets!C2:C3&Targets!B2:B2, Targets!C2:C3)`: "same size",
		`=XLOOKUP([Region], Targets!A2:A3&[Region], Targets!C2:C3)`:                    "looks up in a range of a blank sheet",
		`=XLOOKUP([Region], Targets!A2:A3+1, Targets!C2:C3)`:                           "looks up in a range of a blank sheet",
	} {
		if _, err := compileWithRanges(t, formulaText, map[string][]any{"targets!A2:A3": {"a", "b"}, "targets!C2:C3": {1.0, 2.0}, "targets!B2:B2": {"x"}}); err == nil || !strings.Contains(err.Error(), want) {
			t.Fatalf("%s: got %v, want an error with %q", formulaText, err, want)
		}
	}
}

func TestASheetRangeIsRefusedOutsideALookupOrWhenNotSent(t *testing.T) {
	ranges := map[string][]any{"quotas!A2:A3": {"a", "b"}, "quotas!B2:B4": {1.0, 2.0, 3.0}}
	for formulaText, want := range map[string]string{
		`=SUM(Quotas!A2:A3)`: "not supported",
		`=Quotas!A2:A3`:      "only inside XLOOKUP",
		`=XLOOKUP([Rep], Quotas!A2:A3, Quotas!B2:B4)`: "same size",
		`=XLOOKUP([Rep], Plan!A2:A3, Quotas!A2:A3)`:   "were not sent",
		`=XLOOKUP([Rep], [Rep], Quotas!A2:A3)`:        "looks up in a range of a blank sheet",
	} {
		if _, err := compileWithRanges(t, formulaText, ranges); err == nil || !strings.Contains(err.Error(), want) {
			t.Fatalf("%s: got %v, want an error with %q", formulaText, err, want)
		}
	}
}

// The browser's check of a formula being typed is tested with the same list
// (web/calculated-column-engine.test.js), so it cannot call valid what is
// refused here.
func TestTheWarehouseTakesTheFormulasTheBrowsersCheckDoes(t *testing.T) {
	data, err := os.ReadFile("../formula/testdata/column-formulas.json")
	if err != nil {
		t.Fatal(err)
	}
	var formulas struct{ Taken, Refused []string }
	if err := json.Unmarshal(data, &formulas); err != nil {
		t.Fatal(err)
	}
	compile := func(expression string) error {
		node, err := formula.Parse(expression)
		if err != nil {
			return err
		}
		if err := formula.BindRanges(node, map[string][]any{"quotas!A2:A3": {"a", "b"}, "quotas!B2:B3": {1.0, 2.0}, "quotas!B2:B4": {1.0, 2.0, 3.0}}); err != nil {
			return err
		}
		node, err = formula.ReplaceWholeColumns(node, func(formula.WholeColumn) (*formula.Node, error) {
			return &formula.Node{Kind: "raw", Raw: &sqlExpression{SQL: "W"}}, nil
		})
		if err != nil {
			return err
		}
		_, err = compileFormulaNode(node, func(reference string) (sqlExpression, error) {
			return sqlExpression{SQL: quoteSnowflakeIdentifier(reference)}, nil
		})
		return err
	}
	for _, expression := range formulas.Taken {
		if err := compile(expression); err != nil {
			t.Errorf("%s: %v", expression, err)
		}
	}
	for _, expression := range formulas.Refused {
		if compile(expression) == nil {
			t.Errorf("%s is taken, though the browser refuses it", expression)
		}
	}
}
