package snowflake

import (
	"context"
	"database/sql/driver"
	"errors"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

func lookupTestProvider(info lookupInfo, err error) *Provider {
	provider := pivotTestProvider(nil)
	provider.lookupInfoFor = func(source string, keyColumns []string, returnColumn string) (lookupInfo, error) {
		if source != "DB.REF.REGIONS" || keyColumns[0] != "CODE" || len(keyColumns) != 1+len(info.more) {
			return lookupInfo{}, errors.New("unexpected lookup " + source + " " + strings.Join(keyColumns, ","))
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
	if _, err := provider.lookupDetails("REGIONS", []string{"CODE"}, "MANAGER"); err == nil || !strings.Contains(err.Error(), "DATABASE.SCHEMA.TABLE") {
		t.Fatalf("a bare table name: %v", err)
	}
	if _, err := provider.lookupDetails("A.B", []string{"CODE"}, "MANAGER"); err == nil {
		t.Fatal("two parts are refused")
	}
}

func forecastLookup() lookupInfo {
	info := textLookup()
	info.more = []snowflakeColumn{{name: "ITEM", databaseType: "TEXT", ui: model.Column{Key: "ITEM", Label: "Item", Type: "text"}}, {name: "WEEK", databaseType: "DATE", ui: model.Column{Key: "WEEK", Label: "Week", Type: "date"}}}
	return info
}

func TestALookupOnSeveralKeysMatchesEachOfThem(t *testing.T) {
	provider := lookupTestProvider(forecastLookup(), nil)
	spec := model.CalculatedColumnSpec{Key: "calc_units", Name: "Units", Type: "text", Expression: `=LOOKUP([Region], "DB.REF.REGIONS", "CODE", "MANAGER", [Status] & "x", "ITEM", [net_sales], "WEEK")`}
	compiled, _, err := provider.compileCalculations([]model.CalculatedColumnSpec{spec})
	if err != nil {
		t.Fatal(err)
	}
	sql := compiled[0].expression.SQL
	for _, want := range []string{
		`FROM (SELECT "CODE" AS "__lookup_key", "ITEM" AS "__lookup_key_2", "WEEK" AS "__lookup_key_3", "MANAGER" AS "__lookup_value" FROM DB.REF.REGIONS)`,
		`WHERE TO_VARCHAR("__lookup_key") = TO_VARCHAR("REGION") AND TO_VARCHAR("__lookup_key_2") = TO_VARCHAR((COALESCE(TO_VARCHAR("STATUS"), '') || COALESCE(TO_VARCHAR(?), ''))) AND TO_DATE("__lookup_key_3") = TRY_TO_DATE(TO_VARCHAR(`,
	} {
		if !strings.Contains(sql, want) {
			t.Errorf("the lookup holds %s:\n%s", want, sql)
		}
	}
	if args := compiled[0].expression.Args; len(args) != 1 || args[0] != "x" {
		t.Errorf("the second key's argument: %#v", args)
	}
	for name, expression := range map[string]string{
		"a value without its key column": `=LOOKUP([Region], "DB.REF.REGIONS", "CODE", "MANAGER", [Status])`,
		"a key column not quoted":        `=LOOKUP([Region], "DB.REF.REGIONS", "CODE", "MANAGER", [Status], [Status])`,
		"more than four keys":            `=LOOKUP([Region], "DB.REF.REGIONS", "CODE", "MANAGER", 1, "A", 2, "B", 3, "C", 4, "D")`,
	} {
		if _, _, err := provider.compileCalculations([]model.CalculatedColumnSpec{{Key: "c", Name: "U", Type: "text", Expression: expression}}); err == nil || !strings.Contains(err.Error(), "LOOKUP expects") {
			t.Errorf("%s is refused with the usage: %v", name, err)
		}
	}
}

func TestSeveralLookupKeysAreCheckedForUniquenessTogether(t *testing.T) {
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "HAVING COUNT(*) > 1", Columns: []string{"E"}, Rows: [][]driver.Value{{"S1 / SKU9"}}},
		fakesql.Response{Match: "COUNT_IF", Columns: []string{"R", "K", "D"}, Rows: [][]driver.Value{{int64(10), int64(10), int64(9)}}},
	)
	provider := &Provider{db: db}
	table := &Provider{db: db, source: "DB.PLAN.FORECAST"}
	table.sourceMetadata.Identifier = "DB.PLAN.FORECAST"
	keys := []snowflakeColumn{{name: "LOCATION", ui: model.Column{Label: "Location"}}, {name: "ITEM", ui: model.Column{Label: "Item"}}}
	err := provider.checkLookupKey(context.Background(), table, keys)
	if err == nil || !strings.Contains(err.Error(), `the lookup columns "Location" and "Item" together are not unique in DB.PLAN.FORECAST: 1 of its 10 keys repeat`) || !strings.Contains(err.Error(), "(for example S1 / SKU9)") {
		t.Fatalf("a repeated pair is refused, with an example: %v", err)
	}
	if len(fake.Calls) == 0 || !strings.Contains(fake.Calls[0].Query, `COUNT_IF("LOCATION" IS NOT NULL AND "ITEM" IS NOT NULL), COUNT(DISTINCT "LOCATION", "ITEM")`) {
		t.Errorf("the pair is counted together: %+v", fake.Calls)
	}
}
