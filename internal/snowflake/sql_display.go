package snowflake

import (
	"fmt"
	"strconv"
	"strings"
	"time"
)

// displaySQL renders a parameterized statement with its arguments inlined as
// literals so a person can read it and paste it into another SQL editor. It is
// only ever shown: the statement that runs keeps its bind parameters, and the
// browser never sends SQL back.
func displaySQL(statement string, args []any) string {
	var out strings.Builder
	next := 0
	var quote byte
	for index := 0; index < len(statement); index++ {
		char := statement[index]
		switch {
		case quote != 0:
			out.WriteByte(char)
			if char == quote {
				quote = 0
			}
		case char == '\'' || char == '"':
			quote = char
			out.WriteByte(char)
		case char == '?' && next < len(args):
			out.WriteString(sqlLiteral(args[next]))
			next++
		default:
			out.WriteByte(char)
		}
	}
	return out.String()
}

func sqlLiteral(value any) string {
	switch typed := value.(type) {
	case nil:
		return "NULL"
	case bool:
		if typed {
			return "TRUE"
		}
		return "FALSE"
	case int:
		return strconv.Itoa(typed)
	case int64:
		return strconv.FormatInt(typed, 10)
	case float64:
		return strconv.FormatFloat(typed, 'g', -1, 64)
	case time.Time:
		return "'" + typed.UTC().Format("2006-01-02 15:04:05.999999999") + "'"
	case string:
		return "'" + strings.ReplaceAll(typed, "'", "''") + "'"
	default:
		return "'" + strings.ReplaceAll(fmt.Sprint(typed), "'", "''") + "'"
	}
}
