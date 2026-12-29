// Pure rules for the selection summary of whole columns: which columns
// Snowflake can total, and the summary's words once it has.

export const maximumTotalsColumns = 50;

// scanStep is what a whole-column question does while reading the whole table
// still needs the person's agreement: the selection summary keeps to the
// loaded rows ("loaded", and says so); a formula asks ("ask") unless the
// question is already open ("wait") or was declined ("blocked"). A formula
// never quietly totals only the loaded rows of a table that has more.
export function scanStep({ summary, declined, asking }) {
	if (summary) return "loaded";
	if (declined) return "blocked";
	return asking ? "wait" : "ask";
}

// totalsColumns is the keys of the selected whole columns that Snowflake can
// total, or null when the selection is not whole columns or any of them is a
// calculated column worked out only in the browser.
export function totalsColumns({ mode, startColumn, endColumn, columns, supportsWarehouseFormulas }) {
	if (mode !== "columns" && mode !== "all") return null;
	const selected = columns.slice(startColumn, endColumn + 1);
	if (!selected.length || selected.length > maximumTotalsColumns) return null;
	if (selected.some((column) => column.calculated && !supportsWarehouseFormulas)) return null;
	return selected.map((column) => column.key);
}

// typedCountText is "1 typed value" or "3 typed values".
export const typedCountText = (count, formatCount = (value) => value.toLocaleString("en-US")) => `${formatCount(count)} typed ${count === 1 ? "value" : "values"}`;

// coverageText says which rows a formula's whole column covers when they are
// not every row of the table: "42 of 78 rows: filtered on Worksheet 2". Only
// counts already known are told: `rows` (null when not known), the table's
// `total`, or its `approximate` size. `loadedOnly` says the rows held in the
// browser were read, where Snowflake could not total them.
export function coverageText({ rows = null, total = null, approximate = null, filtered = false, searched = false, unique = false, loadedOnly = false, sheet }, formatCount = (value) => value.toLocaleString("en-US")) {
	if (loadedOnly) return `Only the ${formatCount(rows)} rows loaded on ${sheet}, not every row`;
	const narrowed = [filtered ? "filtered" : "", searched ? "searched" : ""].filter(Boolean).join(" and ");
	if (!narrowed && !unique) return "";
	const how = [narrowed && `${narrowed} on ${sheet}`, unique && (narrowed ? "unique rows only" : `unique rows only on ${sheet}`)].filter(Boolean).join(", ");
	if (!Number.isFinite(rows)) return `Not every row: ${how}`;
	const known = Number.isFinite(total) && total >= rows ? formatCount(total) : Number.isFinite(approximate) && approximate >= rows ? `about ${formatCount(approximate)}` : "";
	return `${formatCount(rows)}${known ? ` of ${known}` : ""} rows: ${how}`;
}

// totalsParts is the summary's pieces for totals over every row: the same
// figures as for loaded rows, led by how many rows they cover. Snowflake
// totals the table's values, so values typed over cells of these columns
// (`typed`) are not in them, and the summary says so rather than let a
// total read as including what the grid shows.
export function totalsParts(totals, formatCount, formatNumber, span = null, typed = 0) {
	const covers = span ? `Rows ${formatCount(span.from)}–${formatCount(span.to)}` : `All ${formatCount(totals.rows)} rows`;
	const parts = [covers];
	if (typed > 0) parts.push(`Snowflake values: ${typedCountText(typed, formatCount)} on this sheet not included`);
	parts.push(`Count ${formatCount(totals.count)}`);
	if (totals.sum !== null && totals.sum !== undefined) {
		parts.push(`Sum ${formatNumber(totals.sum)}`);
		parts.push(`Average ${formatNumber(totals.average)}`);
		parts.push(`Min ${formatNumber(totals.minimum)}`);
		parts.push(`Max ${formatNumber(totals.maximum)}`);
	}
	return parts;
}
