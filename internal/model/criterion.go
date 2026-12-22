package model

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// Criterion is a condition written the spreadsheet way, as in COUNTIF and
// SUMIF: "West", ">1000", "<>Closed", "North*", "" (blank) or "<>" (not
// blank). Text matches ignore case; * and ? are wildcards and ~ makes the next
// one literal. A number compares with a cell's number, so text and blank cells
// never meet ">1000", and do meet "<>5".
type Criterion struct {
	Operator string // "=", "<>", ">", ">=", "<", "<="
	Text     string // the value as written, without the operator
	Number   float64
	Numeric  bool
	Wildcard bool // compare with LikePattern rather than as plain text
}

const maximumCriterionLength = 500

// ParseCriterion reads a criterion as COUNTIF does.
func ParseCriterion(text string) (Criterion, error) {
	if len(text) > maximumCriterionLength {
		return Criterion{}, fmt.Errorf("a condition can be at most %d characters", maximumCriterionLength)
	}
	criterion := Criterion{Operator: "="}
	for _, operator := range []string{">=", "<=", "<>", ">", "<", "="} {
		if strings.HasPrefix(text, operator) {
			criterion.Operator, text = operator, text[len(operator):]
			break
		}
	}
	criterion.Text = text
	if number, err := strconv.ParseFloat(strings.TrimSpace(text), 64); err == nil && strings.TrimSpace(text) != "" {
		criterion.Number, criterion.Numeric = number, true
	}
	if !criterion.Numeric && (criterion.Operator == "=" || criterion.Operator == "<>") {
		// A pattern is needed for wildcards, and for ~ escapes, which a plain comparison would keep.
		criterion.Wildcard = strings.ContainsAny(text, "*?~")
	}
	if !criterion.Numeric && criterion.Text == "" && criterion.Operator != "=" && criterion.Operator != "<>" {
		return Criterion{}, errors.New("a condition such as > needs a value after it")
	}
	return criterion, nil
}

// LikePattern is the criterion's text as a LIKE pattern, lowercased, with \
// as the escape character: * becomes %, ? becomes _, and ~ escapes them.
func (criterion Criterion) LikePattern() string {
	var builder strings.Builder
	runes := []rune(strings.ToLower(criterion.Text))
	for index := 0; index < len(runes); index++ {
		character := runes[index]
		switch {
		case character == '~' && index+1 < len(runes) && strings.ContainsRune("*?~", runes[index+1]):
			index++
			writeLikeLiteral(&builder, runes[index])
		case character == '*':
			builder.WriteRune('%')
		case character == '?':
			builder.WriteRune('_')
		default:
			writeLikeLiteral(&builder, character)
		}
	}
	return builder.String()
}

func writeLikeLiteral(builder *strings.Builder, character rune) {
	if character == '%' || character == '_' || character == '\\' {
		builder.WriteRune('\\')
	}
	builder.WriteRune(character)
}

// Matches says whether a cell meets the criterion, for providers that read
// rows themselves. Cells come as the provider holds them: numbers, text, nil.
func (criterion Criterion) Matches(cell any) bool {
	text := ""
	if cell != nil {
		text = fmt.Sprint(cell)
	}
	if criterion.Numeric {
		number, err := strconv.ParseFloat(strings.TrimSpace(text), 64)
		isNumber := err == nil && strings.TrimSpace(text) != ""
		if criterion.Operator == "<>" {
			return !isNumber || number != criterion.Number
		}
		if !isNumber {
			return false
		}
		return compareFloats(number, criterion.Number, criterion.Operator)
	}
	switch criterion.Operator {
	case "=", "<>":
		equal := strings.EqualFold(text, criterion.Text)
		if criterion.Wildcard {
			equal = likeMatch([]rune(strings.ToLower(text)), []rune(criterion.LikePattern()))
		}
		return equal == (criterion.Operator == "=")
	}
	if text == "" {
		return false
	}
	order := strings.Compare(strings.ToLower(text), strings.ToLower(criterion.Text))
	return compareFloats(float64(order), 0, criterion.Operator)
}

func compareFloats(left, right float64, operator string) bool {
	switch operator {
	case "=":
		return left == right
	case ">":
		return left > right
	case ">=":
		return left >= right
	case "<":
		return left < right
	case "<=":
		return left <= right
	}
	return false
}

// likeMatch matches text against a LIKE pattern from LikePattern.
func likeMatch(text, pattern []rune) bool {
	if len(pattern) == 0 {
		return len(text) == 0
	}
	switch pattern[0] {
	case '%':
		for skip := 0; skip <= len(text); skip++ {
			if likeMatch(text[skip:], pattern[1:]) {
				return true
			}
		}
		return false
	case '_':
		return len(text) > 0 && likeMatch(text[1:], pattern[1:])
	case '\\':
		if len(pattern) > 1 {
			return len(text) > 0 && text[0] == pattern[1] && likeMatch(text[1:], pattern[2:])
		}
	}
	return len(text) > 0 && text[0] == pattern[0] && likeMatch(text[1:], pattern[1:])
}
