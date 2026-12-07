package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"sync"
	"time"
)

const snowflakeQueryTimeout = 60 * time.Second
const snowflakeCountTimeout = 5 * time.Minute

var snowflakeIdentifierPart = `(?:[A-Za-z_][A-Za-z0-9_$]*|"(?:[^"]|"")+")`
var qualifiedIdentifier = regexp.MustCompile(`^` + snowflakeIdentifierPart + `(\.` + snowflakeIdentifierPart + `){0,2}$`)

type SnowflakeProvider struct {
	db               *sql.DB
	source           string
	sourceMetadata   DataSource
	approximateRows  int64
	warehouse        string
	columns          []snowflakeColumn
	cursorColumns    []snowflakeColumn
	searchColumns    []snowflakeColumn
	countMode        string
	countMu          sync.Mutex
	exactCount       *int64
	countCoordinator *exactCountCoordinator
	database         string
	schema           string
	cursorConfig     string
	searchConfig     string
	sourcesMu        sync.Mutex
	scopedProviders  map[string]*SnowflakeProvider
	catalogs         map[string][]DataSource
	infoCache        sourceInfoCache
}

type snowflakeColumn struct {
	name         string
	databaseType string
	ui           Column
}

func (provider *SnowflakeProvider) ExactRowCount(parent context.Context, source string) (int64, error) {
	scoped, err := provider.providerForSource(parent, source)
	if err != nil {
		return 0, err
	}
	return scoped.exactRowCount(parent)
}

func (provider *SnowflakeProvider) RequestExactRowCount(parent context.Context, source string) (ExactCountStatus, error) {
	if provider.countMode != "async" || provider.countCoordinator == nil {
		return ExactCountStatus{}, errors.New("background exact row count is disabled; set SNOWFLAKE_COUNT_MODE=async")
	}
	scoped, err := provider.providerForSource(parent, source)
	if err != nil {
		return ExactCountStatus{}, err
	}
	return provider.countCoordinator.Request(parent, scoped.source)
}

func (provider *SnowflakeProvider) ExactRowCountStatus(parent context.Context, source string) (ExactCountStatus, error) {
	if provider.countMode != "async" || provider.countCoordinator == nil {
		return ExactCountStatus{}, errors.New("background exact row count is disabled; set SNOWFLAKE_COUNT_MODE=async")
	}
	scoped, err := provider.providerForSource(parent, source)
	if err != nil {
		return ExactCountStatus{}, err
	}
	return provider.countCoordinator.Status(parent, scoped.source)
}

func (provider *SnowflakeProvider) SetLogger(logger *slog.Logger) {
	if provider.countCoordinator != nil {
		provider.countCoordinator.SetLogger(logger)
	}
}

func (provider *SnowflakeProvider) Close() error {
	if provider.countCoordinator != nil {
		provider.countCoordinator.Close()
	}
	return provider.db.Close()
}

func (provider *SnowflakeProvider) exactRowCount(parent context.Context) (int64, error) {
	if provider.countMode != "exact" {
		return 0, errors.New("exact row count is disabled; set SNOWFLAKE_COUNT_MODE=exact")
	}
	provider.countMu.Lock()
	defer provider.countMu.Unlock()
	if provider.exactCount != nil {
		return *provider.exactCount, nil
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeCountTimeout)
	defer cancel()
	var count int64
	if err := provider.db.QueryRowContext(ctx, fmt.Sprintf("SELECT COUNT(*) FROM %s", provider.source)).Scan(&count); err != nil {
		return 0, fmt.Errorf("count Snowflake source rows: %w", err)
	}
	provider.exactCount = &count
	return count, nil
}
