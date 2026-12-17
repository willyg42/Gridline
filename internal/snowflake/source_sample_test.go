package snowflake

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

func sampleProvider(db *sql.DB) *Provider {
	return &Provider{db: db, source: "D.S.T", columns: []snowflakeColumn{
		{name: "ID", ui: model.Column{Key: "id"}}, {name: "NOTE", ui: model.Column{Key: "note"}}, {name: "A\"B", ui: model.Column{Key: "ab"}},
	}}
}

func TestSourceSampleTakesTheFirstValueThatIsNotEmpty(t *testing.T) {
	db, log := fakesql.New(t, fakesql.Response{Match: "SELECT TO_VARCHAR", Columns: []string{"a", "b", "c"}, Rows: [][]driver.Value{
		{"1", nil, "  "}, {"2", strings.Repeat("x", 200), "later"},
	}})
	samples, err := sampleProvider(db).SourceSample(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	if samples["id"] != "1" || samples["ab"] != "later" {
		t.Fatalf("samples = %v", samples)
	}
	if got := []rune(samples["note"]); len(got) != model.SampleValueLength || got[len(got)-1] != '…' {
		t.Fatalf("a long value must be cut to %d characters, got %d", model.SampleValueLength, len(got))
	}
	query := log.LastCall().Query
	if !strings.Contains(query, `TO_VARCHAR("A""B")`) || !strings.HasSuffix(query, "LIMIT 5") {
		t.Fatalf("the statement must quote names and stay bounded: %s", query)
	}
}
