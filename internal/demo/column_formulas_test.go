package demo

import (
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

// The browser's check of a formula being typed is tested with the same list
// (web/calculated-column-engine.test.js), so it cannot call valid what is
// refused here.
func TestTheDemoTakesTheFormulasTheBrowsersCheckDoes(t *testing.T) {
	data, err := os.ReadFile("../formula/testdata/column-formulas.json")
	if err != nil {
		t.Fatal(err)
	}
	var formulas struct{ Taken, Refused []string }
	if err := json.Unmarshal(data, &formulas); err != nil {
		t.Fatal(err)
	}
	columns := strings.NewReplacer("[Pay]", "[Net sales]", "[Units]", "[Transactions]", "[Day]", "[Business date]")
	compile := func(expression string) error {
		_, err := tableFor([]model.CalculatedColumnSpec{{Key: "__calculated__x", Name: "X", Expression: columns.Replace(expression), Type: "text", Ranges: map[string][]any{"quotas!A2:A3": {"West", "East"}, "quotas!B2:B3": {1.0, 2.0}, "quotas!B2:B4": {1.0, 2.0, 3.0}}}})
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
