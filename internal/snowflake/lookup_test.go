package snowflake

import (
	"errors"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func lookupTestProvider(info lookupInfo, err error) *Provider {
	provider := pivotTestProvider(nil)
	provider.lookupInfoFor = func(source, keyColumn, returnColumn string) (lookupInfo, error) {
		if source != "DB.REF.REGIONS" || keyColumn != "CODE" {
			return lookupInfo{}, errors.New("unexpected lookup " + source + " " + keyColumn)
		}
		return info, err
	}
	return provider
}

func textLookup() lookupInfo {
	return lookupInfo{
		identifier: "DB.REF.REGIONS",
		key:        snowflakeColumn{name: "CODE", databaseType: "TEXT", ui: model.Column{Key: "CODE", Label: "Code", Type: "text"}},
		returned:   snowflakeColumn{name: "MANAGER", databaseType: "TEXT", ui: model.Column{Key: "MANAGER", Label: "Manager", Type: "text"}},
	}
}

func TestLookupColumnCompilesToACorrelatedSubqueryOnTheKey(t *testing.T) {
	provider := lookupTestProvider(textLookup(), nil)
	spec := model.CalculatedColumnSpec{Key: "calc_manager", Name: "Manager", Type: "text", Expression: `=LOOKUP([Region], "DB.REF.REGIONS", "CODE", "MANAGER")`}
	compiled, _, err := provider.compileCalculations([]model.CalculatedColumnSpec{spec})
	if err != nil {
		t.Fatal(err)
	}
	want := `(SELECT MAX("__lookup_value") FROM (SELECT "CODE" AS "__lookup_key", "MANAGER" AS "__lookup_value" FROM DB.REF.REGIONS) WHERE TO_VARCHAR("__lookup_key") = TO_VARCHAR("REGION"))`
	if compiled[0].expression.SQL != want || len(compiled[0].expression.Args) != 0 {
		t.Fatalf("lookup SQL = %s %v", compiled[0].expression.SQL, compiled[0].expression.Args)
	}
}

func TestLookupColumnKeyTypesAndArguments(t *testing.T) {
	info := textLookup()
	info.key.ui.Type = "number"
	provider := lookupTestProvider(info, nil)
	compiled, _, err := provider.compileCalculations([]model.CalculatedColumnSpec{{Key: "c", Name: "Manager", Type: "text", Expression: `=IF(LOOKUP([Region] & "x", "DB.REF.REGIONS", "CODE", "MANAGER") = "a", 1, 2)`}})
	if err != nil {
		t.Fatal(err)
	}
	sql := compiled[0].expression.SQL
	if !strings.Contains(sql, `TO_DOUBLE("__lookup_key") = TRY_TO_DOUBLE(TO_VARCHAR((COALESCE(TO_VARCHAR("REGION"), '') || COALESCE(TO_VARCHAR(?), ''))))`) {
		t.Fatalf("numeric key match = %s", sql)
	}
	// The key expression's text argument comes before the later "a" and the IF numbers.
	args := compiled[0].expression.Args
	if len(args) != 4 || args[0] != "x" || args[1] != "a" {
		t.Fatalf("args = %#v", args)
	}
	info.key.ui.Type = "date"
	provider = lookupTestProvider(info, nil)
	compiled, _, err = provider.compileCalculations([]model.CalculatedColumnSpec{{Key: "c", Name: "M", Type: "text", Expression: `=LOOKUP([Region], "DB.REF.REGIONS", "CODE", "MANAGER")`}})
	if err != nil || !strings.Contains(compiled[0].expression.SQL, `TO_DATE("__lookup_key") = TRY_TO_DATE(TO_VARCHAR("REGION"))`) {
		t.Fatalf("date key match: %v %v", err, compiled)
	}
}

func TestLookupColumnRefusesBadUseWithAReason(t *testing.T) {
	notUnique := errors.New(`the lookup column "Code" is not unique in DB.REF.REGIONS: 2 of its 9 keys repeat (for example EU)`)
	for name, test := range map[string]struct {
		expression string
		info       lookupInfo
		err        error
		want       string
	}{
		"too few arguments": {`=LOOKUP([Region], "DB.REF.REGIONS", "CODE")`, textLookup(), nil, "LOOKUP expects"},
		"a column as table": {`=LOOKUP([Region], [Region], "CODE", "MANAGER")`, textLookup(), nil, "LOOKUP expects"},
		"an empty column":   {`=LOOKUP([Region], "DB.REF.REGIONS", "", "MANAGER")`, textLookup(), nil, "LOOKUP expects"},
		"a repeated key":    {`=LOOKUP([Region], "DB.REF.REGIONS", "CODE", "MANAGER")`, lookupInfo{}, notUnique, "is not unique"},
		"an unknown local":  {`=LOOKUP([Nope], "DB.REF.REGIONS", "CODE", "MANAGER")`, textLookup(), nil, "unknown column [Nope]"},
	} {
		provider := lookupTestProvider(test.info, test.err)
		_, _, err := provider.compileCalculations([]model.CalculatedColumnSpec{{Key: "c", Name: "M", Type: "text", Expression: test.expression}})
		if err == nil || !strings.Contains(err.Error(), test.want) {
			t.Errorf("%s: error = %v, want %q", name, err, test.want)
		}
	}
}

func TestLookupSourceMustBeThreePartsAndInTheCatalog(t *testing.T) {
	provider := pivotTestProvider(nil)
	if _, err := provider.lookupDetails("REGIONS", "CODE", "MANAGER"); err == nil || !strings.Contains(err.Error(), "DATABASE.SCHEMA.TABLE") {
		t.Fatalf("a bare table name: %v", err)
	}
	if _, err := provider.lookupDetails("A.B", "CODE", "MANAGER"); err == nil {
		t.Fatal("two parts are refused")
	}
}
