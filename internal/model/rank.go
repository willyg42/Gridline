package model

import (
	"context"
	"errors"
	"fmt"
	"strings"
)

// RankRequest asks what conditional formatting's ranking rules need from the
// whole result rather than the loaded rows: a color scale's lowest and highest
// value, or the cutoff of a top or bottom N rule.
type RankRequest struct {
	Rules []RankRule `json:"rules"`
}

// RankRule is one ranking rule: Kind is "range", "top" or "bottom".
type RankRule struct {
	Column string `json:"column"`
	Kind   string `json:"kind"`
	Count  int    `json:"count,omitempty"`
}

// RankAnswer is one rule's answer, in the request's order. For a range, Low
// and High are the lowest and highest value; for top N, Low is the Nth highest
// (a cell at or above it is in the top N); for bottom N, High is the Nth
// lowest. Values come as the warehouse writes them (a number or a date as
// text); the browser compares cells with them as it compares cells with each
// other. Available is false when this rule cannot be ranked beyond the loaded
// rows, or the column has no values.
type RankAnswer struct {
	Available bool `json:"available"`
	Low       any  `json:"low"`
	High      any  `json:"high"`
}

type RankResult struct {
	Rules   []RankAnswer `json:"rules"`
	QueryID string       `json:"queryId,omitempty"`
}

const (
	maximumRankRules = 20
	maximumRankCount = 1000
)

// RankProvider ranks whole columns of a session's result.
type RankProvider interface {
	Rank(context.Context, QuerySpec, RankRequest) (RankResult, error)
}

// Validate checks the request, naming what is wrong.
func (request *RankRequest) Validate() error {
	if len(request.Rules) == 0 {
		return errors.New("choose a rule to rank")
	}
	if len(request.Rules) > maximumRankRules {
		return fmt.Errorf("at most %d rules are ranked at once", maximumRankRules)
	}
	for index := range request.Rules {
		rule := &request.Rules[index]
		rule.Column = strings.TrimSpace(rule.Column)
		if rule.Column == "" {
			return errors.New("choose a column to rank")
		}
		switch rule.Kind {
		case "range":
			rule.Count = 0
		case "top", "bottom":
			if rule.Count < 1 || rule.Count > maximumRankCount {
				return fmt.Errorf("top and bottom rules rank 1 to %d values", maximumRankCount)
			}
		default:
			return errors.New("a ranking rule is a range, top or bottom")
		}
	}
	return nil
}
