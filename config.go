package main

import (
	"fmt"
	"os"
	"strings"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
	"github.com/willyg42/gridline/internal/snowflake"
)

func providerFromEnvironment() (model.TableProvider, string, error) {
	mode := strings.ToLower(strings.TrimSpace(envOr("APP_DATA_MODE", "demo")))
	switch mode {
	case "demo":
		return demo.Provider{}, "demo", nil
	case "snowflake":
		provider, err := newSnowflakeProviderFromEnv()
		if err != nil {
			return nil, "snowflake", err
		}
		return provider, "snowflake", nil
	default:
		return nil, mode, fmt.Errorf("APP_DATA_MODE must be demo or snowflake, got %q", mode)
	}
}

func newSnowflakeProviderFromEnv() (*snowflake.Provider, error) {
	rowEstimate, err := snowflake.ParseOptionalInt64(os.Getenv("SNOWFLAKE_APPROXIMATE_ROWS"))
	if err != nil {
		return nil, fmt.Errorf("SNOWFLAKE_APPROXIMATE_ROWS: %w", err)
	}
	cursorColumns := strings.TrimSpace(os.Getenv("SNOWFLAKE_CURSOR_COLUMNS"))
	if cursorColumns == "" {
		cursorColumns = strings.TrimSpace(os.Getenv("SNOWFLAKE_CURSOR_COLUMN"))
	}
	settings := snowflake.Settings{
		AuthMode: strings.ToLower(envOr("SNOWFLAKE_AUTH_MODE", "key_pair")),
		Account:  os.Getenv("SNOWFLAKE_ACCOUNT"), Host: os.Getenv("SNOWFLAKE_HOST"), User: os.Getenv("SNOWFLAKE_USER"),
		TokenFilePath: os.Getenv("SNOWFLAKE_TOKEN_FILE"),
		Password:      os.Getenv("SNOWFLAKE_PASSWORD"), Passcode: os.Getenv("SNOWFLAKE_PASSCODE"), AccessToken: os.Getenv("SNOWFLAKE_PAT"),
		PrivateKeyFile: os.Getenv("SNOWFLAKE_PRIVATE_KEY_FILE"), PrivateKeyPEM: os.Getenv("SNOWFLAKE_PRIVATE_KEY"),
		PassphraseFile: os.Getenv("SNOWFLAKE_PRIVATE_KEY_PASSPHRASE_FILE"), Passphrase: os.Getenv("SNOWFLAKE_PRIVATE_KEY_PASSPHRASE"),
		Database: os.Getenv("SNOWFLAKE_DATABASE"), Schema: os.Getenv("SNOWFLAKE_SCHEMA"),
		Warehouse: os.Getenv("SNOWFLAKE_WAREHOUSE"), Role: os.Getenv("SNOWFLAKE_ROLE"),
		Source: os.Getenv("SNOWFLAKE_SOURCE"), CursorColumns: cursorColumns,
		SearchColumns: os.Getenv("SNOWFLAKE_SEARCH_COLUMNS"), CountMode: strings.ToLower(envOr("SNOWFLAKE_COUNT_MODE", "exact")),
		CountCacheTable: os.Getenv("SNOWFLAKE_COUNT_CACHE_TABLE"),
		CountCacheTTL:   envOr("SNOWFLAKE_COUNT_CACHE_TTL", "24h"), CountTimeout: envOr("SNOWFLAKE_COUNT_TIMEOUT", "30m"),
		ApproximateRows: rowEstimate,
	}
	return snowflake.NewProvider(settings)
}
