package snowflake

import (
	"fmt"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func searchTestColumns(types ...string) []snowflakeColumn {
	columns := make([]snowflakeColumn, 0, len(types))
	for index, databaseType := range types {
		name := fmt.Sprintf("C%d", index)
		columns = append(columns, snowflakeColumn{name: name, databaseType: databaseType, ui: model.Column{Key: name, Type: snowflakeUIType(name, databaseType)}})
	}
	return columns
}

func columnNames(columns []snowflakeColumn) string {
	names := ""
	for _, column := range columns {
		names += column.name + " "
	}
	return names
}

func TestAutomaticSearchUsesTheTextColumns(t *testing.T) {
	columns := searchTestColumns("TEXT", "FIXED", "DATE", "VARCHAR", "BINARY", "TEXT")
	columns[5].name, columns[5].ui.Type = "C5", "status"
	if got := columnNames(chooseSearchColumns(columns, "auto")); got != "C0 C3 C5 " {
		t.Fatalf("columns searched = %q", got)
	}
}

func TestAutomaticSearchStopsAtEightColumns(t *testing.T) {
	types := make([]string, 12)
	for index := range types {
		types[index] = "TEXT"
	}
	if got := len(chooseSearchColumns(searchTestColumns(types...), " AUTO ")); got != 8 {
		t.Fatalf("searched %d columns; a very wide table must stay bounded", got)
	}
}

func TestAnExplicitSearchListIsStillHonoured(t *testing.T) {
	columns := searchTestColumns("TEXT", "FIXED", "TEXT")
	if got := columnNames(chooseSearchColumns(columns, "c1, C2, missing")); got != "C1 C2 " {
		t.Fatalf("columns searched = %q", got)
	}
	if got := chooseSearchColumns(columns, ""); len(got) != 0 {
		t.Fatalf("search must stay off when nothing is configured, got %q", columnNames(got))
	}
}
