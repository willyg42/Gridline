package server

import (
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

var warehouseName = regexp.MustCompile(`(?i)warehouse '([^']{1,255})'`)

// warehouseProblem is what a person can do about a Snowflake error they can
// act on, in plain words, or "" for one only the server log explains. It
// reads Snowflake's error numbers and wording; nothing it returns holds SQL,
// credentials or the account.
func warehouseProblem(err error) string {
	if err == nil {
		return ""
	}
	// Written for the person already: a pivot too large to hide its small groups.
	var shown model.ShownError
	if errors.As(err, &shown) {
		return shown.Message
	}
	message := err.Error()
	lower := strings.ToLower(message)
	warehouse := "the warehouse"
	if match := warehouseName.FindStringSubmatch(message); match != nil {
		warehouse = "the warehouse " + truncateRunes(model.PlainName(match[1]), 80)
	}
	switch {
	case strings.Contains(message, "090073") || strings.Contains(lower, "resource monitor") && strings.Contains(lower, "quota"):
		return fmt.Sprintf("Snowflake has stopped %s: its credit quota is used up, so no more is being charged. Ask your Snowflake administrator to raise the quota, or choose another warehouse.", warehouse)
	case strings.Contains(message, "000630") || strings.Contains(lower, "statement reached its statement or warehouse timeout"):
		return "Snowflake stopped the query: it ran longer than its time limit. Narrow it with a filter, or ask your Snowflake administrator for a longer limit."
	case strings.Contains(message, "000606") || strings.Contains(lower, "no active warehouse selected"):
		return "No warehouse is chosen for this connection, so Snowflake cannot run queries. Choose a warehouse when you connect."
	case strings.Contains(message, "390114") || strings.Contains(lower, "authentication token has expired"):
		return "Your Snowflake sign-in has expired. Connect again to carry on."
	case strings.Contains(message, "002003") || strings.Contains(lower, "does not exist or not authorized"):
		if strings.Contains(lower, "warehouse") {
			return fmt.Sprintf("Snowflake cannot use %s: it does not exist, or your role may not use it. Choose another warehouse, or ask your Snowflake administrator.", warehouse)
		}
		return "Snowflake cannot find this table, or your role may not read it. Ask your Snowflake administrator for access, or choose another table."
	}
	return ""
}
