package model

// RestrictedTakenOut is what a restriction took out of an export besides the
// restricted columns themselves: figures worked out from or compared with one,
// columns built from one, and a sort or Top N by one. The record and a
// scheduled run's email name it, so nothing leaves a file without a word.
type RestrictedTakenOut struct {
	Values  []TakenOutValue `json:"values,omitempty"`
	Columns []string        `json:"columns,omitempty"`
	// Order is "top" when the rows were kept by such a value, "sort" when only
	// their order was by it.
	Order string `json:"order,omitempty"`
	// Instead says that a count of rows took the values' place.
	Instead bool `json:"instead,omitempty"`
}

// TakenOutValue is a pivot's value that went: its heading, when that may be
// told, and what it summarized.
type TakenOutValue struct {
	Name        string `json:"name,omitempty"`
	Function    string `json:"function"`
	Column      string `json:"column,omitempty"`
	Denominator string `json:"denominator,omitempty"`
	// When is the column its condition read, whose value the heading may hold.
	When string `json:"when,omitempty"`
}
