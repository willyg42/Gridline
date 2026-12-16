package snowflake

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

var queryIDPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$`)

// QueryStats reads how much data one of the current user's recent queries
// scanned, from the database's information schema. Only the user's own queries
// of the last six hours are visible this way, which is all the query dialog
// needs, and the ID is checked to be a query ID before it is used.
func (provider *Provider) QueryStats(parent context.Context, source, queryID string) (model.QueryStats, error) {
	if !queryIDPattern.MatchString(queryID) {
		return model.QueryStats{}, errors.New("that is not a query ID")
	}
	scoped, err := provider.providerForSource(parent, source)
	if err != nil {
		return model.QueryStats{}, err
	}
	database := unquoteSnowflakeIdentifier(scoped.sourceMetadata.Database)
	if database == "" {
		database = unquoteSnowflakeIdentifier(scoped.database)
	}
	if database == "" {
		return model.QueryStats{}, errors.New("choose a table first")
	}
	query := fmt.Sprintf(`SELECT BYTES_SCANNED, ROWS_PRODUCED
FROM TABLE(%s.INFORMATION_SCHEMA.QUERY_HISTORY_BY_USER(USER_NAME => CURRENT_USER(), END_TIME_RANGE_START => DATEADD('hour', -6, CURRENT_TIMESTAMP()), RESULT_LIMIT => 1000))
WHERE QUERY_ID = ?`, quoteSnowflakeIdentifier(database))
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	var bytes, produced sql.NullInt64
	err = provider.db.QueryRowContext(ctx, query, strings.ToLower(queryID)).Scan(&bytes, &produced)
	if errors.Is(err, sql.ErrNoRows) {
		return model.QueryStats{}, model.ErrQueryStatsUnavailable
	}
	if err != nil {
		return model.QueryStats{}, fmt.Errorf("read Snowflake query history: %w", err)
	}
	return model.QueryStats{QueryID: strings.ToLower(queryID), BytesScanned: bytes.Int64, RowsProduced: produced.Int64}, nil
}
