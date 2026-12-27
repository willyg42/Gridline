package snowflake

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/pem"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	gosnowflake "github.com/snowflakedb/gosnowflake/v2"
	"github.com/youmark/pkcs8"

	"github.com/willyg42/gridline/internal/model"
)

func TestLoadPrivateKeyFromInlinePKCS8(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	contents := pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: encoded})
	parsed, err := loadPrivateKey("", strings.ReplaceAll(string(contents), "\n", `\n`), "", "")
	if err != nil {
		t.Fatal(err)
	}
	if parsed.N.Cmp(key.N) != 0 {
		t.Fatal("parsed a different private key")
	}
}

func TestLoadEncryptedPKCS8PrivateKey(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	passphrase := []byte("correct horse battery staple")
	encoded, err := pkcs8.MarshalPrivateKey(key, passphrase, nil)
	if err != nil {
		t.Fatal(err)
	}
	contents := pem.EncodeToMemory(&pem.Block{Type: "ENCRYPTED PRIVATE KEY", Bytes: encoded})
	parsed, err := loadPrivateKey("", string(contents), "", string(passphrase))
	if err != nil {
		t.Fatal(err)
	}
	if parsed.N.Cmp(key.N) != 0 {
		t.Fatal("parsed a different encrypted private key")
	}
}

func TestSnowflakeConfigurationRejectsUnsafeSource(t *testing.T) {
	_, err := NewProvider(Settings{
		Account: "account", User: "user", Warehouse: "warehouse", Role: "role",
		Source: "table; DROP TABLE users", PrivateKeyPEM: "unused",
	})
	if err == nil || !strings.Contains(err.Error(), "table or view identifier") {
		t.Fatalf("expected identifier validation error, got %v", err)
	}
}

func TestQuotedSnowflakeSourceIsValid(t *testing.T) {
	valid := []string{
		`ANALYTICS_DB.FACT."OrderSummary"`,
		`"Database With Space"."Schema"."Table.Name"`,
		`DATABASE.SCHEMA.TABLE_NAME`,
	}
	for _, source := range valid {
		if !qualifiedIdentifier.MatchString(source) {
			t.Errorf("expected %q to be a valid source identifier", source)
		}
	}
}

func TestSnowflakeSourceMetadata(t *testing.T) {
	tests := []struct {
		database string
		schema   string
		source   string
		want     model.DataSource
	}{
		{"DEFAULT_DB", "DEFAULT_SCHEMA", "ANALYTICS_DB.FACT.ORDERS", model.DataSource{Identifier: `"ANALYTICS_DB"."FACT"."ORDERS"`, Database: "ANALYTICS_DB", Schema: "FACT", Table: "ORDERS"}},
		{"ANALYTICS_DB", "PUBLIC", "FACT.ORDERS", model.DataSource{Identifier: `"ANALYTICS_DB"."FACT"."ORDERS"`, Database: "ANALYTICS_DB", Schema: "FACT", Table: "ORDERS"}},
		{"ANALYTICS_DB", "FACT", "ORDERS", model.DataSource{Identifier: `"ANALYTICS_DB"."FACT"."ORDERS"`, Database: "ANALYTICS_DB", Schema: "FACT", Table: "ORDERS"}},
		{"ANALYTICS_DB", "FACT", `"Schema.With.Dot"."Table Name"`, model.DataSource{Identifier: `"ANALYTICS_DB"."Schema.With.Dot"."Table Name"`, Database: "ANALYTICS_DB", Schema: "Schema.With.Dot", Table: "Table Name"}},
	}
	for _, test := range tests {
		if got := snowflakeSourceMetadata(test.database, test.schema, test.source); !reflect.DeepEqual(got, test.want) {
			t.Errorf("metadata for %q = %#v; want %#v", test.source, got, test.want)
		}
	}
}

func TestSnowflakeConfigurationRejectsHostnameAsAccount(t *testing.T) {
	_, err := NewProvider(Settings{
		Account: "organization-account.snowflakecomputing.com", User: "user",
		Warehouse: "warehouse", Role: "role", Source: "database.schema.table",
	})
	if err == nil || !strings.Contains(err.Error(), "account identifier only") {
		t.Fatalf("expected account identifier validation error, got %v", err)
	}
}

func TestSnowflakeConfigurationRejectsUnknownCountMode(t *testing.T) {
	_, err := NewProvider(Settings{
		Account: "organization-account", User: "user", Warehouse: "warehouse",
		Role: "role", Source: "database.schema.table", CountMode: "sometimes",
	})
	if err == nil || !strings.Contains(err.Error(), "SNOWFLAKE_COUNT_MODE") {
		t.Fatalf("expected count mode validation error, got %v", err)
	}
}

func TestSnowflakeDriverConfigUsesContainerOAuthToken(t *testing.T) {
	tokenFile, err := os.CreateTemp(t.TempDir(), "oauth-token-*")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tokenFile.WriteString("test-token"); err != nil {
		t.Fatal(err)
	}
	if err := tokenFile.Close(); err != nil {
		t.Fatal(err)
	}
	config, err := snowflakeDriverConfig(Settings{
		AuthMode: "spcs_oauth", Account: "organization-account",
		Host: "organization-account.snowflakecomputing.com", TokenFilePath: tokenFile.Name(),
		Warehouse: "GRIDLINE_QUERY_WH", Database: "GRIDLINE_APP", Schema: "APP", CountMode: "exact",
	})
	if err != nil {
		t.Fatal(err)
	}
	if config.Authenticator != gosnowflake.AuthTypeOAuth {
		t.Fatalf("authenticator = %v; want OAuth", config.Authenticator)
	}
	if config.TokenFilePath != tokenFile.Name() || config.Host != "organization-account.snowflakecomputing.com" {
		t.Fatalf("unexpected container configuration: %#v", config)
	}
	if config.PrivateKey != nil {
		t.Fatal("container OAuth configuration must not load a private key")
	}
}

func TestSnowflakeDriverConfigRequiresContainerHost(t *testing.T) {
	_, err := snowflakeDriverConfig(Settings{
		AuthMode: "spcs_oauth", Account: "organization-account", Warehouse: "warehouse", CountMode: "exact",
	})
	if err == nil || !strings.Contains(err.Error(), "SNOWFLAKE_HOST") {
		t.Fatalf("expected missing host error, got %v", err)
	}
}

func TestSnowflakeDriverConfigRequiresReadableContainerToken(t *testing.T) {
	_, err := snowflakeDriverConfig(Settings{
		AuthMode: "spcs_oauth", Account: "organization-account",
		Host: "organization-account.snowflakecomputing.com", TokenFilePath: t.TempDir() + "/missing-token",
		Warehouse: "warehouse", CountMode: "exact",
	})
	if err == nil || !strings.Contains(err.Error(), "OAuth token file") {
		t.Fatalf("expected token file error, got %v", err)
	}
}

func TestSnowflakeCursorRoundTrip(t *testing.T) {
	want := snowflakeCursor{SortValue: "42.50", TieValues: []string{"20261029", "100", "98765"}}
	got, err := decodeSnowflakeCursor(encodeSnowflakeCursor(want))
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("round trip = %#v, %v; want %#v", got, err, want)
	}
}

func TestSnowflakeOffsetCursorRoundTrip(t *testing.T) {
	want := snowflakeCursor{Offset: 500}
	got, err := decodeSnowflakeCursor(encodeSnowflakeCursor(want))
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("round trip = %#v, %v; want %#v", got, err, want)
	}
}

func TestCompositeRowIDIsStableAndRejectsMissingKeyValues(t *testing.T) {
	want, err := compositeRowID([]string{"20261029", "104", "98765"}, []string{"BusinessDate", "LocationId", "CheckId"})
	if err != nil {
		t.Fatal(err)
	}
	got, err := compositeRowID([]string{"20261029", "104", "98765"}, []string{"BusinessDate", "LocationId", "CheckId"})
	if err != nil || got != want {
		t.Fatalf("row ID = %q, %v; want %q", got, err, want)
	}
	if _, err := compositeRowID([]string{"20261029", "", "98765"}, []string{"BusinessDate", "LocationId", "CheckId"}); err == nil {
		t.Fatal("expected an empty composite key value to be rejected")
	}
}

func TestStableRowIDsRejectNullAndDuplicateCursorValues(t *testing.T) {
	seen := make(map[string]struct{})
	if err := trackStableRowID(seen, "row-1", "ORDER_ID"); err != nil {
		t.Fatal(err)
	}
	if err := trackStableRowID(seen, "row-1", "ORDER_ID"); err == nil || !strings.Contains(err.Error(), "not unique") {
		t.Fatalf("expected duplicate row key error, got %v", err)
	}
	if err := trackStableRowID(seen, "", "ORDER_ID"); err == nil || !strings.Contains(err.Error(), "NULL") {
		t.Fatalf("expected null row key error, got %v", err)
	}
}

func TestSnowflakeSortCursorUsesStableTieBreaker(t *testing.T) {
	cursor := snowflakeCursor{SortValue: "100", TieValues: []string{"abc"}}
	predicate, args, err := buildSnowflakeCursorPredicate(`"NetSales"`, []string{`"CheckId"`}, ">", cursor)
	if err != nil {
		t.Fatal(err)
	}
	want := `("NetSales" > ? OR ("NetSales" = ? AND ("CheckId" > ?)) OR "NetSales" IS NULL)`
	if predicate != want {
		t.Fatalf("predicate = %q; want %q", predicate, want)
	}
	if len(args) != 3 || args[2] != "abc" {
		t.Fatalf("unexpected cursor arguments: %#v", args)
	}
}

func TestSnowflakeSortCursorContinuesThroughNulls(t *testing.T) {
	cursor := snowflakeCursor{TieValues: []string{"abc"}, SortNull: true}
	predicate, args, err := buildSnowflakeCursorPredicate(`"Optional"`, []string{`"CheckId"`}, "<", cursor)
	if err != nil {
		t.Fatal(err)
	}
	want := `("Optional" IS NULL AND ("CheckId" < ?))`
	if predicate != want || len(args) != 1 || args[0] != "abc" {
		t.Fatalf("predicate = %q, args = %#v", predicate, args)
	}
}

func TestSnowflakeCompositeCursorBuildsLexicographicSeek(t *testing.T) {
	cursor := snowflakeCursor{SortValue: "2026-10-29", TieValues: []string{"104", "98765"}}
	predicate, args, err := buildSnowflakeCursorPredicate(`"BusinessDate"`, []string{`"LocationId"`, `"CheckId"`}, ">", cursor)
	if err != nil {
		t.Fatal(err)
	}
	want := `("BusinessDate" > ? OR ("BusinessDate" = ? AND (("LocationId" > ?) OR ("LocationId" = ? AND "CheckId" > ?))) OR "BusinessDate" IS NULL)`
	if predicate != want {
		t.Fatalf("predicate = %q; want %q", predicate, want)
	}
	wantArgs := []any{"2026-10-29", "2026-10-29", "104", "104", "98765"}
	if !reflect.DeepEqual(args, wantArgs) {
		t.Fatalf("args = %#v; want %#v", args, wantArgs)
	}
}

func TestSnowflakeFiltersUseValidatedParameterizedPredicates(t *testing.T) {
	provider := &Provider{columns: []snowflakeColumn{
		{name: "Region", databaseType: "TEXT", ui: model.Column{Key: "Region", Type: "text"}},
		{name: "NetSales", databaseType: "NUMBER", ui: model.Column{Key: "NetSales", Type: "number"}},
		{name: "BusinessDate", databaseType: "DATE", ui: model.Column{Key: "BusinessDate", Type: "date"}},
	}}
	predicate, args, err := provider.buildFilterPredicates([]model.Filter{
		{Column: "Region", Operator: "contains", Value: "west"},
		{Column: "NetSales", Operator: "between", Value: "100", ValueTo: "200"},
		{Column: "BusinessDate", Operator: "after", Value: "2026-01-01"},
		{Column: "Region", Operator: "is_blank"},
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{`TO_VARCHAR("Region") ILIKE`, `"NetSales" BETWEEN TO_DOUBLE(?) AND TO_DOUBLE(?)`, `TO_DATE("BusinessDate") > TO_DATE(?)`, `COALESCE(TO_VARCHAR("Region"), '') = ''`} {
		if !strings.Contains(predicate, expected) {
			t.Fatalf("predicate %q does not contain %q", predicate, expected)
		}
	}
	if len(args) != 4 || args[0] != "west" || args[3] != "2026-01-01" {
		t.Fatalf("unexpected filter arguments: %#v", args)
	}
}

func TestSnowflakeUITypeRecognizesDriverNumericTypes(t *testing.T) {
	for _, databaseType := range []string{"FIXED", "REAL", "NUMBER(38,2)", "DECIMAL", "INTEGER", "FLOAT", "DOUBLE PRECISION"} {
		if got := snowflakeUIType("GrossSalesAmount", databaseType); got != "number" {
			t.Errorf("snowflakeUIType(%q) = %q; want number", databaseType, got)
		}
	}
	if got := snowflakeUIType("RestaurantName", "TEXT"); got != "text" {
		t.Errorf("snowflakeUIType(TEXT) = %q; want text", got)
	}
}

func TestSnowflakeUIFormatKeepsScaleZeroNumbersPlain(t *testing.T) {
	for _, databaseType := range []string{"FIXED", "NUMBER(38,0)", "INTEGER"} {
		if got := snowflakeUIFormat(databaseType, 0, true); got != "plain" {
			t.Errorf("snowflakeUIFormat(%q, scale 0) = %q; want plain", databaseType, got)
		}
	}
	for _, test := range []struct {
		databaseType string
		scale        int64
		scaleKnown   bool
	}{{"FIXED", 2, true}, {"REAL", 0, false}, {"REAL", 0, true}, {"TEXT", 0, false}} {
		if got := snowflakeUIFormat(test.databaseType, test.scale, test.scaleKnown); got != "" {
			t.Errorf("snowflakeUIFormat(%q, scale %d) = %q; want default formatting", test.databaseType, test.scale, got)
		}
	}
	if got := normalizeSnowflakeDisplayValue(int64(20220623), "plain"); got != "20220623" {
		t.Errorf("plain display value = %#v; want exact digit string", got)
	}
}

// The driver returns a DATE as a time at midnight UTC. A date column shows and
// exports the date alone; timestamps keep their time.
func TestADateColumnShowsTheDateWithoutATime(t *testing.T) {
	if got := snowflakeUIFormat("DATE", 0, false); got != "date" {
		t.Fatalf("a DATE column's format = %q, want date", got)
	}
	for _, databaseType := range []string{"TIMESTAMP_NTZ", "TIMESTAMP_LTZ", "TIMESTAMP_TZ", "TIME"} {
		if got := snowflakeUIFormat(databaseType, 0, false); got == "date" {
			t.Fatalf("%s must keep its time of day", databaseType)
		}
	}
	day := time.Date(2026, 4, 23, 0, 0, 0, 0, time.UTC)
	if got := normalizeSnowflakeDisplayValue(day, "date"); got != "2026-04-23" {
		t.Fatalf("a date displays as %#v", got)
	}
	stamp := time.Date(2026, 4, 23, 13, 5, 9, 0, time.UTC)
	if got := normalizeSnowflakeDisplayValue(stamp, ""); got != "2026-04-23T13:05:09Z" {
		t.Fatalf("a timestamp displays as %#v", got)
	}
	if got := normalizeSnowflakeDisplayValue(nil, "date"); got != nil {
		t.Fatalf("a null date displays as %#v", got)
	}
	// Seek cursors compare against the full value, so it is not shortened.
	if got := normalizeSnowflakeValue(day); got != "2026-04-23T00:00:00Z" {
		t.Fatalf("the cursor value = %#v", got)
	}
}

func TestSnowflakeFilterGroupsAndAdvancedOperators(t *testing.T) {
	provider := &Provider{columns: []snowflakeColumn{
		{name: "Region", ui: model.Column{Key: "Region", Type: "text"}},
		{name: "NetSales", ui: model.Column{Key: "NetSales", Type: "number"}},
		{name: "BusinessDate", ui: model.Column{Key: "BusinessDate", Type: "date"}},
	}}
	predicate, args, err := provider.buildFilterPredicates([]model.Filter{
		{Column: "Region", Operator: "starts_with", Value: "C", Group: "places", GroupLogic: "or"},
		{Column: "Region", Operator: "ends_with", Value: "west", Group: "places", GroupLogic: "or"},
		{Column: "NetSales", Operator: "in_list", Value: "100, 200", Group: "sales", GroupLogic: "and"},
		{Column: "BusinessDate", Operator: "this_week", Group: "sales", GroupLogic: "and"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(predicate, " OR ") || !strings.Contains(predicate, "TO_DOUBLE(\"NetSales\") IN") || !strings.Contains(predicate, "DATE_TRUNC('WEEK'") {
		t.Fatalf("unexpected advanced predicate: %s", predicate)
	}
	if len(args) != 4 || args[0] != "C" || args[1] != "west" || args[2] != "100" || args[3] != "200" {
		t.Fatalf("unexpected advanced filter args: %#v", args)
	}
}

func TestRelativeDateFiltersAreSpansOfWholeDaysFromTheWarehouseDate(t *testing.T) {
	provider := &Provider{columns: []snowflakeColumn{{name: "BusinessDate", ui: model.Column{Key: "BusinessDate", Type: "date"}}}}
	want := map[string]string{
		"yesterday":    `TO_DATE("BusinessDate") = DATEADD('DAY', -1, CURRENT_DATE())`,
		"last_week":    `TO_DATE("BusinessDate") BETWEEN DATEADD('WEEK', -1, DATE_TRUNC('WEEK', CURRENT_DATE())) AND DATEADD('DAY', -1, DATE_TRUNC('WEEK', CURRENT_DATE()))`,
		"this_month":   `TO_DATE("BusinessDate") BETWEEN DATE_TRUNC('MONTH', CURRENT_DATE()) AND LAST_DAY(CURRENT_DATE(), 'MONTH')`,
		"last_quarter": `TO_DATE("BusinessDate") BETWEEN DATEADD('QUARTER', -1, DATE_TRUNC('QUARTER', CURRENT_DATE())) AND DATEADD('DAY', -1, DATE_TRUNC('QUARTER', CURRENT_DATE()))`,
		"year_to_date": `TO_DATE("BusinessDate") BETWEEN DATE_TRUNC('YEAR', CURRENT_DATE()) AND CURRENT_DATE()`,
	}
	for operator, sql := range want {
		predicate, args, err := provider.buildFilterPredicates([]model.Filter{{Column: "BusinessDate", Operator: operator}})
		if err != nil {
			t.Fatalf("%s: %v", operator, err)
		}
		if !strings.Contains(predicate, sql) || len(args) != 0 {
			t.Errorf("%s = %s %v, want it to contain %s and no arguments", operator, predicate, args, sql)
		}
	}
}

func TestRollingDateFiltersBindTheirCount(t *testing.T) {
	provider := &Provider{columns: []snowflakeColumn{{name: "BusinessDate", ui: model.Column{Key: "BusinessDate", Type: "date"}}}}
	want := map[string]string{
		"last_n_days":   `TO_DATE("BusinessDate") BETWEEN DATEADD('DAY', 1 - TO_NUMBER(?), CURRENT_DATE()) AND CURRENT_DATE()`,
		"last_n_weeks":  `TO_DATE("BusinessDate") BETWEEN DATEADD('WEEK', -TO_NUMBER(?), DATE_TRUNC('WEEK', CURRENT_DATE())) AND DATEADD('DAY', -1, DATE_TRUNC('WEEK', CURRENT_DATE()))`,
		"last_n_months": `TO_DATE("BusinessDate") BETWEEN DATEADD('MONTH', -TO_NUMBER(?), DATE_TRUNC('MONTH', CURRENT_DATE())) AND DATEADD('DAY', -1, DATE_TRUNC('MONTH', CURRENT_DATE()))`,
	}
	for operator, sql := range want {
		predicate, args, err := provider.buildFilterPredicates([]model.Filter{{Column: "BusinessDate", Operator: operator, Value: "2"}})
		if err != nil {
			t.Fatalf("%s: %v", operator, err)
		}
		if !strings.Contains(predicate, sql) || len(args) != 1 || args[0] != "2" {
			t.Errorf("%s = %s %v, want it to contain %s with the count bound", operator, predicate, args, sql)
		}
		if _, _, err := provider.buildFilterPredicates([]model.Filter{{Column: "BusinessDate", Operator: operator, Value: "1); DROP"}}); err == nil {
			t.Errorf("%s accepts only a number", operator)
		}
	}
}

func TestSnowflakeColumnProjectionPreservesOrderAndRejectsUnknownColumns(t *testing.T) {
	provider := &Provider{columns: []snowflakeColumn{
		{name: "OrderId", ui: model.Column{Key: "OrderId"}},
		{name: "Region", ui: model.Column{Key: "Region"}},
		{name: "NetSales", ui: model.Column{Key: "NetSales"}},
	}}
	selected, err := provider.selectedColumns([]string{"NetSales", "Region"})
	if err != nil {
		t.Fatal(err)
	}
	if len(selected) != 2 || selected[0].name != "NetSales" || selected[1].name != "Region" {
		t.Fatalf("unexpected selection: %#v", selected)
	}
	if _, err := provider.selectedColumns([]string{"Missing"}); err == nil {
		t.Fatal("expected unknown projected column to be rejected")
	}
}
