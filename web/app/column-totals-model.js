// Pure rules for the selection summary of whole columns: which columns
// Snowflake can total, and the summary's words once it has.

export const maximumTotalsColumns = 50;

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

// totalsParts is the summary's pieces for totals over every row: the same
// figures as for loaded rows, led by how many rows they cover.
export function totalsParts(totals, formatCount, formatNumber, span = null) {
	const covers = span ? `Rows ${formatCount(span.from)}–${formatCount(span.to)}` : `All ${formatCount(totals.rows)} rows`;
	const parts = [covers, `Count ${formatCount(totals.count)}`];
	if (totals.sum !== null && totals.sum !== undefined) {
		parts.push(`Sum ${formatNumber(totals.sum)}`);
		parts.push(`Average ${formatNumber(totals.average)}`);
		parts.push(`Min ${formatNumber(totals.minimum)}`);
		parts.push(`Max ${formatNumber(totals.maximum)}`);
	}
	return parts;
}
