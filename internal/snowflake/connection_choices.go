package snowflake

import (
	"context"
	"encoding/json"
	"sort"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// ConnectionChoices lists the warehouses this role can see and the roles this
// user can use. Either list may be empty when Snowflake does not report it; the
// form then just takes typed text, as before.
func (provider *Provider) ConnectionChoices(parent context.Context) (model.ConnectionChoices, error) {
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	choices := model.ConnectionChoices{Warehouses: []string{}, Roles: []string{}}

	var roles string
	if err := provider.db.QueryRowContext(ctx, "SELECT CURRENT_AVAILABLE_ROLES()").Scan(&roles); err == nil {
		var parsed []string
		if json.Unmarshal([]byte(roles), &parsed) == nil {
			choices.Roles = parsed
		}
	}

	if rows, err := provider.db.QueryContext(ctx, "SHOW TERSE WAREHOUSES"); err == nil {
		defer rows.Close()
		if columns, err := rows.Columns(); err == nil {
			nameIndex := -1
			for index, column := range columns {
				if strings.EqualFold(column, "name") {
					nameIndex = index
				}
			}
			for nameIndex >= 0 && rows.Next() {
				values := make([]any, len(columns))
				pointers := make([]any, len(columns))
				for index := range values {
					pointers[index] = &values[index]
				}
				if rows.Scan(pointers...) != nil {
					break
				}
				if name, ok := values[nameIndex].(string); ok && name != "" {
					choices.Warehouses = append(choices.Warehouses, name)
				}
			}
		}
	}
	sort.Strings(choices.Warehouses)
	sort.Strings(choices.Roles)
	return choices, nil
}
