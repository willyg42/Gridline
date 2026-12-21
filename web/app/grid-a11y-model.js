// The role of each part of the drawn grid, apart from the DOM.

// cellRole is the role of one cell of the table, in the header or the body.
export function cellRole({ tag, inHeader, classes }) {
	if (classes.includes("virtual-column-spacer") || classes.includes("calculated-add-cell")) return "presentation";
	if (inHeader) return "columnheader";
	if (tag === "th" || classes.includes("row-number") || classes.includes("pivot-row-label") || classes.includes("pivot-field-label")) return "rowheader";
	return "gridcell";
}
