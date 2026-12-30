package snowflake

import (
	"context"
	"database/sql/driver"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

type restrictedRules []model.WithheldColumn

func (rules restrictedRules) Withheld(string) ([]model.WithheldColumn, error) { return rules, nil }

func TestARestrictedColumnIsNeverSelected(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match:   "SELECT",
		Columns: []string{"REGION", "STATUS"},
		Rows:    [][]driver.Value{{"West", "Open"}},
	})
	provider := pivotTestProvider(db).GovernedBy(restrictedRules{{Key: "net_sales", Label: "Net sales"}})
	page, err := provider.Query(context.Background(), model.QuerySpec{Limit: 5, Columns: []string{"region", "status", "net_sales"}})
	if err != nil {
		t.Fatal(err)
	}
	for _, column := range page.AvailableColumns {
		if column.Key == "net_sales" {
			t.Fatal("still offered")
		}
	}
	if query := fake.LastCall().Query; strings.Contains(query, "NET_SALES") {
		t.Fatalf("selected:\n%s", query)
	}
	for name, spec := range map[string]model.QuerySpec{
		"filter": {Limit: 5, Filters: []model.Filter{{Column: "net_sales", Operator: "greater_than", Value: "1"}}},
		"sort":   {Limit: 5, Sort: "net_sales"},
	} {
		if _, err := provider.Query(context.Background(), spec); err == nil || !strings.Contains(err.Error(), "restricted") {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestAColumnNamedOnlyWithSymbolsIsNeverSelected(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{Match: "SELECT", Columns: []string{"REGION"}, Rows: [][]driver.Value{{"West"}}})
	base := pivotTestProvider(db)
	for _, symbol := range []string{"%", "#", "$", "_"} {
		base.columns = append(base.columns, snowflakeColumn{name: symbol, databaseType: "NUMBER", ui: model.Column{Key: symbol, Label: symbol, Type: "number"}})
	}
	provider := base.GovernedBy(restrictedRules{{Key: "%", Label: "%"}, {Key: "#", Label: "#"}, {Key: "$", Label: "$"}, {Key: "_", Label: "_"}})
	page, err := provider.Query(context.Background(), model.QuerySpec{Limit: 5, Columns: []string{"region", "%", "#", "$", "_"}})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.AvailableColumns) != 3 {
		t.Fatalf("offered: %+v", page.AvailableColumns)
	}
	for _, symbol := range []string{`"%"`, `"#"`, `"$"`, `"_"`} {
		if strings.Contains(fake.LastCall().Query, symbol) {
			t.Fatalf("selected %s:\n%s", symbol, fake.LastCall().Query)
		}
	}
}

func TestASourceKnownOnlyInPartIsNotReadUnderRules(t *testing.T) {
	db, _ := fakesql.New(t)
	provider := pivotTestProvider(db)
	provider.source, provider.sourceMetadata = "SCH.SALES", snowflakeSourceMetadata("", "", "SCH.SALES")
	governed := provider.GovernedBy(restrictedRules{{Key: "net_sales", Label: "Net sales"}})
	if _, err := governed.Query(context.Background(), model.QuerySpec{Limit: 5}); err == nil || !strings.Contains(err.Error(), "full name") {
		t.Fatalf("err = %v", err)
	}
}

func TestASourceNamedWithoutItsDatabaseIsQualifiedAtStartup(t *testing.T) {
	db, _ := fakesql.New(t, fakesql.Response{Match: "CURRENT_DATABASE", Columns: []string{"D", "S"}, Rows: [][]driver.Value{{"DB", "PUBLIC"}}})
	provider := &Provider{db: db, source: "SCH.SALES", sourceMetadata: snowflakeSourceMetadata("", "", "SCH.SALES")}
	if err := provider.qualifySource(context.Background()); err != nil || provider.sourceMetadata.Identifier != `"DB"."SCH"."SALES"` {
		t.Fatalf("%q %v", provider.sourceMetadata.Identifier, err)
	}
}

func TestTableRuleChangesAreOrderedBySnowflakesClock(t *testing.T) {
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "INSERT", Columns: []string{"number of rows inserted"}, Rows: [][]driver.Value{{int64(1)}}},
		fakesql.Response{Match: "ORDER BY", Columns: []string{"CHANGED_AT", "PERSON", "SOURCE", "COLUMN_NAME", "COLUMN_LABEL", "RESTRICTED"}},
	)
	repository := &TableRuleRepository{db: db, table: "A.B.RULES"}
	if err := repository.Append(context.Background(), model.TableRuleChange{Source: "T", Column: "C", Restricted: true}); err != nil {
		t.Fatal(err)
	}
	if query := fake.LastCall().Query; !strings.Contains(query, "SYSDATE()") {
		t.Fatalf("the instance's clock is kept:\n%s", query)
	}
	if _, err := repository.Changes(context.Background()); err != nil {
		t.Fatal(err)
	}
	if query := fake.LastCall().Query; !strings.Contains(query, "ORDER BY CHANGED_AT, RESTRICTED, CHANGE_ID") {
		t.Fatalf("order:\n%s", query)
	}
}
