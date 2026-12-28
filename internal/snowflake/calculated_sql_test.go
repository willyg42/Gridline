package snowflake

import (
	"reflect"
	"strconv"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestCompileCalculatedFormulaUsesBoundLiteralsAndStructuredReferences(t *testing.T) {
	expression, err := compileCalculatedFormula(`=IF([Net Sales] > 100, ROUND([Net Sales] / [Guests], 2), 0)`, func(reference string) (sqlExpression, error) {
		return sqlExpression{SQL: `"` + strings.ReplaceAll(reference, `"`, `""`) + `"`}, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	wantSQL := `IFF(("Net Sales" > ?), ROUND(("Net Sales" / NULLIF("Guests", 0)), ?), ?)`
	if expression.SQL != wantSQL {
		t.Fatalf("SQL = %q; want %q", expression.SQL, wantSQL)
	}
	if !reflect.DeepEqual(expression.Args, []any{float64(100), float64(2), float64(0)}) {
		t.Fatalf("args = %#v", expression.Args)
	}
}

func TestCompileCalculatedFormulaRejectsUnknownFunctions(t *testing.T) {
	_, err := compileCalculatedFormula(`=UNSAFE([Amount])`, func(reference string) (sqlExpression, error) {
		return sqlExpression{SQL: reference}, nil
	})
	if err == nil || !strings.Contains(err.Error(), "not supported") {
		t.Fatalf("error = %v; want unsupported function", err)
	}
}

func TestCompileCalculatedFormulaSupportsGuidedLogicalAndTextFunctions(t *testing.T) {
	expression, err := compileCalculatedFormula(`=IF(AND([Active] = TRUE, [Amount] > 0), LEFT(TRIM([Name]), 3), RIGHT([Name]))`, func(reference string) (sqlExpression, error) {
		return sqlExpression{SQL: `"` + reference + `"`}, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{`("Active" = TRUE) AND ("Amount" > ?)`, `LEFT(TO_VARCHAR(TRIM("Name")), ?)`, `RIGHT(TO_VARCHAR("Name"), 1)`} {
		if !strings.Contains(expression.SQL, expected) {
			t.Fatalf("SQL = %q; want %q", expression.SQL, expected)
		}
	}
}

func TestCompileCalculationsResolvesDependenciesAndCycles(t *testing.T) {
	provider := &Provider{columns: []snowflakeColumn{{name: "Amount", ui: model.Column{Key: "Amount", Label: "Amount", Type: "number"}}}}
	calculations, lookup, err := provider.compileCalculations([]model.CalculatedColumnSpec{
		{Key: "__calculated__tax", Name: "Tax", Expression: `=[Amount] * 0.08`, Type: "currency"},
		{Key: "__calculated__total", Name: "Total", Expression: `=[Amount] + [Tax]`, Type: "currency"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(calculations) != 2 || !strings.Contains(lookup["__calculated__total"].expression.SQL, `"Amount"`) {
		t.Fatalf("compiled calculations = %#v", calculations)
	}
	_, _, err = provider.compileCalculations([]model.CalculatedColumnSpec{
		{Key: "__calculated__a", Name: "A", Expression: `=[B]`, Type: "number"},
		{Key: "__calculated__b", Name: "B", Expression: `=[A]`, Type: "number"},
	})
	if err == nil || !strings.Contains(err.Error(), "circular") {
		t.Fatalf("error = %v; want circular reference", err)
	}
}

func TestCalculatedFilterReusesCompiledExpressionAndArguments(t *testing.T) {
	provider := &Provider{columns: []snowflakeColumn{{name: "Amount", ui: model.Column{Key: "Amount", Label: "Amount", Type: "number"}}}}
	_, lookup, err := provider.compileCalculations([]model.CalculatedColumnSpec{
		{Key: "__calculated__tax", Name: "Tax", Expression: `=[Amount] * 0.08`, Type: "number"},
	})
	if err != nil {
		t.Fatal(err)
	}
	predicate, args, err := provider.buildFilterPredicatesWithCalculations([]model.Filter{
		{Column: "__calculated__tax", Operator: "greater_than", Value: "10"},
	}, lookup)
	if err != nil {
		t.Fatal(err)
	}
	if predicate != `((("Amount" * ?)) > TO_DOUBLE(?))` {
		t.Fatalf("predicate = %q", predicate)
	}
	if !reflect.DeepEqual(args, []any{float64(0.08), "10"}) {
		t.Fatalf("args = %#v", args)
	}
}

func TestCompileCalculatedFormulaFinanceFunctions(t *testing.T) {
	resolve := func(reference string) (sqlExpression, error) { return sqlExpression{SQL: `"` + reference + `"`}, nil }
	cases := []struct {
		formula string
		sql     string
		args    []any
	}{
		{`=IFERROR([A] / [B], 0)`, `COALESCE(("A" / NULLIF("B", 0)), ?)`, []any{float64(0)}},
		{`=IFS([A] < 0, "Loss", TRUE, "Gain")`, `CASE WHEN ("A" < ?) THEN ? WHEN TRUE THEN ? END`, []any{float64(0), "Loss", "Gain"}},
		{`=ISBLANK([A])`, `(COALESCE(TO_VARCHAR("A"), '') = '')`, nil},
		{`=MOD([A], 7)`, `("A" - NULLIF(?, 0) * FLOOR("A" / NULLIF(?, 0)))`, []any{float64(7), float64(7)}},
		{`=FLOOR([A], 5000)`, `(FLOOR(ROUND("A" / ?, 9)) * ?)`, []any{float64(5000), float64(5000)}},
		{`=CEILING([A], [B])`, `(CEIL(ROUND("A" / IFF("B" > 0, "B", NULL), 9)) * IFF("B" > 0, "B", NULL))`, nil},
		{`=FLOOR([A]) + CEILING([A]) + SIGN([A])`, `((FLOOR("A") + CEIL("A")) + SIGN("A"))`, nil},
		{`=POWER(1 + [A], 2)`, `POW((? + "A"), ?)`, []any{float64(1), float64(2)}},
		{`=QUARTER([D])`, `DATE_PART('QUARTER', TRY_TO_DATE(TO_VARCHAR("D")))`, nil},
		{`=EOMONTH([D], -1)`, `LAST_DAY(DATEADD('month', TRUNC((-?)), TRY_TO_DATE(TO_VARCHAR("D"))))`, []any{float64(1)}},
		{`=CONTAINS([T], "refund")`, `(POSITION(LOWER(TO_VARCHAR(?)), LOWER(TO_VARCHAR("T"))) > 0)`, []any{"refund"}},
		{`=SUBSTITUTE([T], "-", "")`, `REPLACE(TO_VARCHAR("T"), TO_VARCHAR(?), TO_VARCHAR(?))`, []any{"-", ""}},
		{`=SWITCH([T], "a", 1, "b", 2, 9)`, `CASE "T" WHEN ? THEN ? WHEN ? THEN ? ELSE ? END`, []any{"a", float64(1), "b", float64(2), float64(9)}},
		{`=SWITCH([T], "a", 1)`, `CASE "T" WHEN ? THEN ? END`, []any{"a", float64(1)}},
		{`=MIN([A], 5)`, `LEAST_IGNORE_NULLS(TRY_TO_DOUBLE(TO_VARCHAR("A")), TRY_TO_DOUBLE(TO_VARCHAR(?)))`, []any{float64(5)}},
		{`=MAX([A], [A])`, `GREATEST_IGNORE_NULLS(TRY_TO_DOUBLE(TO_VARCHAR("A")), TRY_TO_DOUBLE(TO_VARCHAR("A")))`, nil},
		{`=DATE([A], 12, 31)`, `DATE_FROM_PARTS(TRUNC("A"), TRUNC(?), TRUNC(?))`, []any{float64(12), float64(31)}},
		// A blank result beside a number becomes NULL, so Snowflake does not read "" as a number.
		{`=IF([A] > 4000, [A], "")`, `IFF(("A" > ?), "A", NULL)`, []any{float64(4000)}},
		{`=IF([A] > 4000, "", [A] * 2)`, `IFF(("A" > ?), NULL, ("A" * ?))`, []any{float64(4000), float64(2)}},
		{`=IF([A] > 4000, "big", "")`, `IFF(("A" > ?), ?, ?)`, []any{float64(4000), "big", ""}},
		{`=IFERROR([A] / [B], "")`, `COALESCE(("A" / NULLIF("B", 0)), NULL)`, nil},
		{`=IFS([A] < 0, "", TRUE, [A])`, `CASE WHEN ("A" < ?) THEN NULL WHEN TRUE THEN "A" END`, []any{float64(0)}},
		{`=SWITCH([T], "a", 1, "")`, `CASE "T" WHEN ? THEN ? ELSE NULL END`, []any{"a", float64(1)}},
		{`=SWITCH([T], "", 1, 2)`, `CASE "T" WHEN ? THEN ? ELSE ? END`, []any{"", float64(1), float64(2)}},
		{`=WEEKDAY([D])`, `(MOD(DAYOFWEEKISO(TRY_TO_DATE(TO_VARCHAR("D"))), 7) + 1)`, nil},
		{`=WEEKDAY([D], 2)`, `DAYOFWEEKISO(TRY_TO_DATE(TO_VARCHAR("D")))`, nil},
		{`=WEEKDAY([D], 3)`, `(DAYOFWEEKISO(TRY_TO_DATE(TO_VARCHAR("D"))) - 1)`, nil},
		{`=ISOWEEKNUM([D])`, `WEEKISO(TRY_TO_DATE(TO_VARCHAR("D")))`, nil},
		{`=WEEKNUM([D], 21)`, `WEEKISO(TRY_TO_DATE(TO_VARCHAR("D")))`, nil},
		{`=WEEKNUM([D])`, `(FLOOR((DAYOFYEAR(TRY_TO_DATE(TO_VARCHAR("D"))) - 1 + MOD(DAYOFWEEKISO(DATE_FROM_PARTS(YEAR(TRY_TO_DATE(TO_VARCHAR("D"))), 1, 1)), 7)) / 7) + 1)`, nil},
		{`=WEEKNUM([D], 2)`, `(FLOOR((DAYOFYEAR(TRY_TO_DATE(TO_VARCHAR("D"))) - 1 + (DAYOFWEEKISO(DATE_FROM_PARTS(YEAR(TRY_TO_DATE(TO_VARCHAR("D"))), 1, 1)) - 1)) / 7) + 1)`, nil},
		{`=DAYS([E], [D])`, `DATEDIFF('day', TRY_TO_DATE(TO_VARCHAR("D")), TRY_TO_DATE(TO_VARCHAR("E")))`, nil},
		{`=DATEDIF([D], [E], "d")`, `IFF(TRY_TO_DATE(TO_VARCHAR("E")) >= TRY_TO_DATE(TO_VARCHAR("D")), DATEDIFF('day', TRY_TO_DATE(TO_VARCHAR("D")), TRY_TO_DATE(TO_VARCHAR("E"))), NULL)`, nil},
		{`=FIND("-", [T])`, `NULLIF(POSITION(TO_VARCHAR(?), TO_VARCHAR("T"), 1), 0)`, []any{"-"}},
		{`=FIND("-", [T], 4)`, `NULLIF(POSITION(TO_VARCHAR(?), TO_VARCHAR("T"), ?), 0)`, []any{"-", float64(4)}},
		{`=TEXT([A], "#,##0.00")`, `TO_VARCHAR(TRY_TO_DOUBLE(TO_VARCHAR("A")), 'FM999,999,999,999,990.00')`, nil},
		{`=TEXT([A], "$#,##0.0,,,")`, `REPLACE('$' || TO_VARCHAR(ROUND(TRY_TO_DOUBLE(TO_VARCHAR("A")) / 1000000000, 1) + 0, 'FM999,999,999,999,990.0'), '$-', '-$')`, nil},
		{`=TEXT([A], "0.0,, M")`, `(TO_VARCHAR(ROUND(TRY_TO_DOUBLE(TO_VARCHAR("A")) / 1000000, 1) + 0, 'FM999999999999990.0') || ?)`, []any{" M"}},
		{`=TEXT(1500, "0.0,""k'; --""")`, `(TO_VARCHAR(ROUND(TRY_TO_DOUBLE(TO_VARCHAR(?)) / 1000, 1) + 0, 'FM999999999999990.0') || ?)`, []any{1500.0, "k'; --"}},
		{`=TEXT([A], "0%")`, `(TO_VARCHAR(TRY_TO_DOUBLE(TO_VARCHAR("A")) * 100, 'FM999999999999990') || '%')`, nil},
		{`=TEXT([A], "00")`, `TO_VARCHAR(TRY_TO_DOUBLE(TO_VARCHAR("A")), 'FM999999999999900')`, nil},
		{`=TEXT([D], "mmm yyyy")`, `TO_VARCHAR(TRY_TO_DATE(TO_VARCHAR("D")), 'MON YYYY')`, nil},
		{`=TEXT([A], "$#,##0")`, `REPLACE('$' || TO_VARCHAR(TRY_TO_DOUBLE(TO_VARCHAR("A")), 'FM999,999,999,999,990'), '$-', '-$')`, nil},
		{`=TEXT([D], "mmm d")`, `(TO_VARCHAR(TRY_TO_DATE(TO_VARCHAR("D")), 'MON ') || TO_VARCHAR(DAY(TRY_TO_DATE(TO_VARCHAR("D")))))`, nil},
		{`=TEXT([D], "mmm d, yyyy")`, `(TO_VARCHAR(TRY_TO_DATE(TO_VARCHAR("D")), 'MON ') || TO_VARCHAR(DAY(TRY_TO_DATE(TO_VARCHAR("D")))) || TO_VARCHAR(TRY_TO_DATE(TO_VARCHAR("D")), ', YYYY'))`, nil},
		{`=TEXT([D], "mmm dd, yyyy")`, `TO_VARCHAR(TRY_TO_DATE(TO_VARCHAR("D")), 'MON DD, YYYY')`, nil},
		{`=TEXT("2026-10-05", "m/d")`, `(TO_VARCHAR(MONTH(TRY_TO_DATE(TO_VARCHAR(?)))) || '/' || TO_VARCHAR(DAY(TRY_TO_DATE(TO_VARCHAR(?)))))`, []any{"2026-10-05", "2026-10-05"}},
		{`=TEXT([D], "ddd")`, `TO_VARCHAR(TRY_TO_DATE(TO_VARCHAR("D")), 'DY')`, nil},
		{`=TEXT([D], "dddd")`, `DECODE(DAYNAME(TRY_TO_DATE(TO_VARCHAR("D"))), 'Mon', 'Monday', 'Tue', 'Tuesday', 'Wed', 'Wednesday', 'Thu', 'Thursday', 'Fri', 'Friday', 'Sat', 'Saturday', 'Sun', 'Sunday')`, nil},
		{`=TEXT([D], "mmmm")`, `TO_VARCHAR(TRY_TO_DATE(TO_VARCHAR("D")), 'MMMM')`, nil},
		{`=MID([T], 2, 3)`, `IFF(? >= 1 AND ? >= 0, SUBSTR(TO_VARCHAR("T"), TRUNC(?), TRUNC(?)), NULL)`, []any{float64(2), float64(3), float64(2), float64(3)}},
		{`=PROPER([T])`, `INITCAP(TO_VARCHAR("T"), ?)`, []any{properDelimiters}},
		{`=ROUNDUP([A], 2)`, `(SIGN(TRY_TO_DECIMAL(TO_VARCHAR("A"), 38, 12)) * CEIL(ABS(TRY_TO_DECIMAL(TO_VARCHAR("A"), 38, 12)), TRUNC(?)::INTEGER))`, []any{float64(2)}},
		{`=ROUNDUP(1.1, 2)`, `(SIGN(TRY_TO_DECIMAL(TO_VARCHAR(?), 38, 12)) * CEIL(ABS(TRY_TO_DECIMAL(TO_VARCHAR(?), 38, 12)), TRUNC(?)::INTEGER))`, []any{1.1, 1.1, float64(2)}},
		{`=ROUNDDOWN([A])`, `TRUNC(TRY_TO_DECIMAL(TO_VARCHAR("A"), 38, 12), 0)`, nil},
		{`=INT([A])`, `FLOOR("A")`, nil},
		{`=ISNUMBER([A])`, `COALESCE(TYPEOF(TO_VARIANT("A")) IN ('INTEGER', 'DECIMAL', 'DOUBLE'), FALSE)`, nil},
		{`=CHOOSE([A], "x", "", [T])`, `CASE TRUNC("A") WHEN 1 THEN ? WHEN 2 THEN NULL WHEN 3 THEN "T" END`, []any{"x"}},
		{`=TODAY()`, `CURRENT_DATE()`, nil},
		{`=TEXTJOIN("-", TRUE, [T], "x")`, `ARRAY_TO_STRING(ARRAY_CONSTRUCT_COMPACT(NULLIF(TO_VARCHAR("T"), ''), NULLIF(TO_VARCHAR(?), '')), COALESCE(TO_VARCHAR(?), ''))`, []any{"x", "-"}},
		{`=TEXTJOIN(",", FALSE, [T])`, `ARRAY_TO_STRING(ARRAY_CONSTRUCT_COMPACT(COALESCE(TO_VARCHAR("T"), '')), COALESCE(TO_VARCHAR(?), ''))`, []any{","}},
		{`=REGEXMATCH([T], "^A'[0-9]")`, `(REGEXP_INSTR(TO_VARCHAR("T"), ?) > 0)`, []any{"^A'[0-9]"}},
		{`=REGEXEXTRACT([T], "\d+")`, `REGEXP_SUBSTR(TO_VARCHAR("T"), ?)`, []any{`\d+`}},
		{`=REGEXEXTRACT([T], "id=(\d+)")`, `REGEXP_SUBSTR(TO_VARCHAR("T"), ?, 1, 1, 'e', 1)`, []any{`id=(\d+)`}},
		{`=REGEXREPLACE([T], "(a)-(b)", "$2\$1$$")`, `REGEXP_REPLACE(TO_VARCHAR("T"), ?, ?)`, []any{"(a)-(b)", `\2\\\1$`}},
		{`=INDEX(TEXTSPLIT([T], "-"), 2)`, `GET(SPLIT(TO_VARCHAR("T"), TO_VARCHAR(?)), TRUNC(?)::INTEGER - 1)::VARCHAR`, []any{"-", 2.0}},
		{`=TEXTBEFORE([T], "-")`, `CASE WHEN (1) >= 1 AND ARRAY_SIZE(SPLIT(TO_VARCHAR("T"), TO_VARCHAR(?))) > (1) THEN ARRAY_TO_STRING(ARRAY_SLICE(SPLIT(TO_VARCHAR("T"), TO_VARCHAR(?)), 0, 1), TO_VARCHAR(?)) END`, []any{"-", "-", "-"}},
		{`=TEXTAFTER([T], "-", 2)`, `CASE WHEN (?) >= 1 AND ARRAY_SIZE(SPLIT(TO_VARCHAR("T"), TO_VARCHAR(?))) > (?) THEN ARRAY_TO_STRING(ARRAY_SLICE(SPLIT(TO_VARCHAR("T"), TO_VARCHAR(?)), ?, ARRAY_SIZE(SPLIT(TO_VARCHAR("T"), TO_VARCHAR(?)))), TO_VARCHAR(?)) END`, []any{float64(2), "-", float64(2), "-", float64(2), "-", "-"}},
		{`=TEXTBEFORE([T], "-", 1, 0, 1)`, `CASE WHEN (?) >= 1 AND ARRAY_SIZE(SPLIT(TO_VARCHAR("T"), TO_VARCHAR(?))) > (?) THEN ARRAY_TO_STRING(ARRAY_SLICE(SPLIT(TO_VARCHAR("T"), TO_VARCHAR(?)), 0, ?), TO_VARCHAR(?)) WHEN (?) >= 1 AND ARRAY_SIZE(SPLIT(TO_VARCHAR("T"), TO_VARCHAR(?))) = (?) THEN TO_VARCHAR("T") END`, []any{float64(1), "-", float64(1), "-", float64(1), "-", float64(1), "-", float64(1)}},
	}
	for _, test := range cases {
		got, err := compileCalculatedFormula(test.formula, resolve)
		if err != nil {
			t.Fatalf("%s: %v", test.formula, err)
		}
		if got.SQL != test.sql || (len(got.Args)+len(test.args) > 0 && !reflect.DeepEqual(got.Args, test.args)) {
			t.Fatalf("%s\n got  %q %#v\n want %q %#v", test.formula, got.SQL, got.Args, test.sql, test.args)
		}
	}
	for _, bad := range []string{`=REGEXMATCH([A], [B])`, `=REGEXMATCH([A], "(")`, `=REGEXREPLACE([A], "a", [B])`, `=REGEXREPLACE([A], "a", "$1")`, `=TEXTSPLIT([A], "-")`, `=INDEX([A], 1)`, `=IFS([A])`, `=IFS([A], 1, [A])`, `=MOD([A])`, `=EDATE([A])`, `=SUBSTITUTE([A], "x")`, `=SWITCH([A], 1)`, `=WEEKDAY([D], 5)`, `=WEEKDAY([D], [A])`, `=DATEDIF([D], [E], "Q")`, `=DATEDIF([D], [E], [A])`, `=TEXT([A], [A])`, `=TEXT([A], "0.0000000")`, `=TEXT([A], "q")`, `=FIND("a")`, `=DATE(1, 2)`, `=TEXTBEFORE([T])`, `=TEXTBEFORE([T], "-", 1, 1)`, `=TEXTAFTER([T], "-", 1, 0, 2)`, `=TEXTAFTER([T], "-", 1, 0, [A])`, `=MID([T], 1)`, `=TODAY(1)`, `=CHOOSE(1)`, `=NETWORKDAYS([D], [E], [F])`, `=TEXTJOIN(",", [A], [T])`, `=PROPER()`} {
		if _, err := compileCalculatedFormula(bad, resolve); err == nil {
			t.Fatalf("%s should be refused", bad)
		}
	}
}

func TestCompileCalculatedFormulaWritesOutLet(t *testing.T) {
	resolve := func(reference string) (sqlExpression, error) {
		return sqlExpression{SQL: `"` + strings.ToUpper(reference) + `"`}, nil
	}
	cases := map[string]string{
		"=LET(net, [Sales]-[Cost], net/[Sales])":                 `(("SALES" - "COST") / NULLIF("SALES", 0))`,
		"=LET(a, 2, b, a*[Sales], b+a)":                          `((? * "SALES") + ?)`,
		"=LET(x, 1, LET(x, [Cost], x)+x)":                        `("COST" + ?)`,
		"=let(Rate, 0.2, [Sales]*RATE)":                          `("SALES" * ?)`,
		`=LET(region, UPPER([Region]), IF(region="WEST", 1, 0))`: `IFF((UPPER("REGION") = ?), ?, ?)`,
	}
	for formula, want := range cases {
		got, err := compileCalculatedFormula(formula, resolve)
		if err != nil {
			t.Fatalf("%s: %v", formula, err)
		}
		if got.SQL != want {
			t.Errorf("%s compiled to %s, want %s", formula, got.SQL, want)
		}
	}
	refused := map[string]string{
		"=LET(x, 1)":          "pairs",
		"=LET(x, 1, y, 2)":    "pairs",
		"=LET([Sales], 1, 2)": "must be a word",
		"=LET(x, 1, x, 2, x)": "twice",
		"=LET(x, 1, y)":       "unknown name",
		"=net*2":              "unknown name",
		"=LET(x, 1, x)+x":     "unknown name",
	}
	for formula, want := range refused {
		if _, err := compileCalculatedFormula(formula, resolve); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: got %v, want an error about %q", formula, err, want)
		}
	}
	// Each name used twice doubles the formula; twenty of them are refused
	// rather than compiled into millions of nodes.
	long := "=LET(a0, [Sales]"
	for index := 1; index <= 20; index++ {
		long += ", a" + strconv.Itoa(index) + ", a" + strconv.Itoa(index-1) + "*a" + strconv.Itoa(index-1)
	}
	long += ", a20)"
	if _, err := compileCalculatedFormula(long, resolve); err == nil || !strings.Contains(err.Error(), "too long") {
		t.Errorf("a doubling LET: got %v", err)
	}
}

func TestNetworkDaysCountsWeekdaysBothWays(t *testing.T) {
	resolve := func(reference string) (sqlExpression, error) {
		return sqlExpression{SQL: `"` + strings.ToUpper(reference) + `"`}, nil
	}
	got, err := compileCalculatedFormula(`=NETWORKDAYS([D], "2026-12-31")`, resolve)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(got.SQL, `IFF(TRY_TO_DATE(TO_VARCHAR(?)) >= TRY_TO_DATE(TO_VARCHAR("D")), `) {
		t.Fatalf("unexpected SQL %s", got.SQL)
	}
	if !strings.Contains(got.SQL, `(5 * FLOOR(DATEDIFF('day', '1970-01-05'::DATE, TRY_TO_DATE(TO_VARCHAR(?)) + 1) / 7) + LEAST(DATEDIFF('day', '1970-01-05'::DATE, TRY_TO_DATE(TO_VARCHAR(?)) + 1) - 7 * FLOOR(DATEDIFF('day', '1970-01-05'::DATE, TRY_TO_DATE(TO_VARCHAR(?)) + 1) / 7), 5))`) {
		t.Fatalf("the weekday count of the day after the end is not written as expected: %s", got.SQL)
	}
	// The end date is bound once for the test and three times in each of its two counts.
	if strings.Count(got.SQL, "?") != len(got.Args) || len(got.Args) != 7 {
		t.Fatalf("placeholders and values differ: %d ? for %#v", strings.Count(got.SQL, "?"), got.Args)
	}
}

// TestCompileCalculatedFormulaTakesFillFromExamplesShapes compiles each kind of
// part Fill from examples writes (web/app/fill-by-example-model.js), so a
// change to the translation cannot quietly refuse what it offers.
func TestCompileCalculatedFormulaTakesFillFromExamplesShapes(t *testing.T) {
	resolve := func(reference string) (sqlExpression, error) {
		return sqlExpression{SQL: `"` + strings.ToUpper(reference) + `"`}, nil
	}
	for _, formula := range []string{
		`=[Name]`,
		`=TEXTBEFORE([Name], " ", 1, 0, 1)`,
		`=IFERROR(PROPER(TEXTBEFORE(TEXTAFTER([Name], " ", 1), " ", 1, 0, 1)), "") & ", " & UPPER(LEFT(TEXTBEFORE([Name], " ", 1, 0, 1), 1))`,
		`=IFERROR(TEXTBEFORE([Name], ".", 2), "") & IFERROR(LOWER(TEXTAFTER([Name], "@", 1)), "")`,
		`=IFERROR(TEXTAFTER([Name], " ", LEN([Name]) - LEN(SUBSTITUTE([Name], " ", ""))), [Name])`,
		`=IFERROR(TEXTBEFORE([Name], " ", LEN([Name]) - LEN(SUBSTITUTE([Name], " ", ""))), "")`,
		`=IFERROR(TEXTBEFORE(TEXTAFTER([Name], "(", 1), ")", 1), "")`,
		`=LEFT([Name], 3) & "-" & RIGHT([Code], 4) & MID([Code], 2, LEN([Code])) & MID([Code], 2, 3)`,
		`="same ""text"""`,
	} {
		if _, err := compileCalculatedFormula(formula, resolve); err != nil {
			t.Fatalf("%s: %v", formula, err)
		}
	}
}
