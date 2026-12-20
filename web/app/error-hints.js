// Plain-language explanations for the error values a formula can show, used as
// the cell's tooltip so a bare "#REF!" is never a dead end.

// errorHint returns the tooltip for a cell showing value, or "" when value is
// not an error. loaded is the first and last row number held in the grid.
export function errorHint(value, loaded) {
	if (typeof value !== "string" || !value.startsWith("#")) return "";
	const range = loaded?.first ? ` The loaded rows are ${loaded.first.toLocaleString("en-US")}–${loaded.last.toLocaleString("en-US")}.` : "";
	if (value.startsWith("#REF!")) {
		return `#REF!: this formula points at a cell that is not loaded. Row numbers count across the whole result, not the page you see, and a formula can only read the rows held in the grid.${range} Use Go to (Ctrl+G) to load the rows it refers to.`;
	}
	if (value.startsWith("#NAME?")) return "#NAME?: the formula uses a function or column name that is not recognised.";
	if (value.startsWith("#DIV/0!")) return "#DIV/0!: the formula divides by zero or by an empty cell.";
	if (value.startsWith("#VALUE!")) return "#VALUE!: the formula was given a value of the wrong kind, such as text where a number is needed.";
	if (value.startsWith("#CYCLE!")) return "#CYCLE!: the formula refers back to itself, directly or through other cells.";
	return "";
}
