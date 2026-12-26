// A Top N or value filter on a pivot can add up what it leaves out as one
// "Other" row, so the rows shown and Other make the grand total ("the top 5
// channels and the rest"). A sum or a count is the total less the rows shown,
// exactly; an average, a distinct count, a median, a ratio or a balance at a
// date cannot be worked out that way, so it is left blank.

// otherShown says whether the applied pivot draws an Other row: its rule
// keeps only some rows, asks for Other, and ranks whole rows or the first
// row field, so Other sits beside the rows it stands for.
export function otherShown(pivot) {
	const rule = pivot?.rowRule;
	if (!rule?.other || !(rule.limit > 0 || rule.operator) || !pivot.rows?.length) return false;
	return !rule.field || rule.field === pivot.rows[0] || pivot.rows.length === 1;
}

// otherProblem is why the Other choice cannot be used with a draft, or "".
export function otherProblem(draft) {
	const rule = draft?.rowRule;
	if (!rule) return "Choose a value to rank by first";
	if (!(rule.limit > 0 || rule.operator)) return "Choose Top/Bottom rows or a value filter first";
	if (rule.field && draft.rows.length > 1 && rule.field !== draft.rows[0]) return "Other adds up whole rows or the first row field's items";
	return "";
}

// addsUp says whether a value can be found as the total less its parts.
export function addsUp(measure) {
	const kind = String(measure?.function || "").toLowerCase();
	return (kind === "sum" && !measure.timeRule) || kind === "count";
}

// decimalParts reads a number as a whole number of 10^-scale units, so the
// difference of totals in the trillions keeps its cents.
function decimalParts(value) {
	const text = String(value ?? "").trim();
	const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
	if (!match) {
		const number = Number(text);
		if (!Number.isFinite(number) || text === "") return null;
		return decimalParts(number.toFixed(Math.min(6, (String(number).split(".")[1] || "").length)));
	}
	const fraction = match[3] || "";
	return { units: BigInt(`${match[1]}${match[2]}${fraction}`), scale: fraction.length };
}

// difference is total less every part, as a number, or null when the total
// is missing. Parts that are blank count as nothing.
export function difference(total, parts) {
	const whole = decimalParts(total);
	if (!whole) return null;
	const read = parts.map(decimalParts).filter(Boolean);
	const scale = Math.max(whole.scale, ...read.map((part) => part.scale));
	const scaled = (part) => part.units * 10n ** BigInt(scale - part.scale);
	let left = scaled(whole);
	for (const part of read) left -= scaled(part);
	const negative = left < 0n;
	const digits = (negative ? -left : left).toString().padStart(scale + 1, "0");
	const text = scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits;
	return Number(`${negative ? "-" : ""}${text}`);
}

// otherValues are Other's values: its total of each value that adds up, and
// the same under each column. `shown` are the top rows' totals; `shownCells`
// gives a top row's cells under a column.
export function otherValues({ measures, keyOf, grand, columnTotals, columns, shown, shownCells }) {
	const total = {};
	const byColumn = new Map(columns.map((column) => [column.key, {}]));
	for (const measure of measures) {
		if (!addsUp(measure)) continue;
		const key = keyOf(measure);
		const rest = difference(grand?.[key], shown.map((row) => row?.[key]));
		if (rest !== null) total[key] = rest;
		for (const column of columns) {
			const value = difference(columnTotals.get(column.key)?.[key], shownCells(column).map((cell) => cell?.[key]));
			if (value !== null) byColumn.get(column.key)[key] = value;
		}
	}
	return { total, byColumn };
}

// otherLabel names the Other row with how many items it holds, when the
// warehouse counted them: "Other (8,412 items)".
export function otherLabel(count) {
	const items = Number(count);
	if (count === null || count === undefined || !Number.isFinite(items) || items < 0) return "Other";
	return `Other (${items.toLocaleString("en-US")} ${items === 1 ? "item" : "items"})`;
}

// otherKey is the Other row's key; no tuple of field values makes it.
export const otherKey = "\u0000other";

// withOther is a pivot matrix with Other as a last row, for a chart: a slice
// or a bar for the rest. It is the matrix itself when there is no Other.
export function withOther(matrix, pivot, cutShort, count = null) {
	// count 0: the rule left nothing out, so there is no Other to add.
	if (!matrix || cutShort || !otherShown(pivot) || !matrix.rowFields.length || count === 0) return matrix;
	const top = matrix.rows;
	const values = otherValues({
		measures: matrix.measures, keyOf: matrix.aggregateKey, grand: matrix.grandTotal, columnTotals: matrix.columnTotals, columns: matrix.columns,
		shown: top.map((node) => (node.leaf ? matrix.rowTotals.get(node.key) : matrix.parentTotals.get(node.key))),
		shownCells: (column) => top.map((node) => (node.leaf ? matrix.cells : matrix.parentCells).get(`${node.key}\u001f${column.key}`)),
	});
	const node = { key: otherKey, level: 0, label: otherLabel(count), sortLabel: "Other", path: [], children: [], leaf: true, other: true };
	const cells = new Map(matrix.cells);
	for (const column of matrix.columns) cells.set(`${otherKey}\u001f${column.key}`, values.byColumn.get(column.key));
	// Other's values as a chart reads them: as they are, or as a share of the
	// grand total; any other "show values as" has nothing to compare it with.
	const shown = (measure, value) => {
		const kind = measure?.showAs;
		if (!kind || kind === "normal") return value;
		const grand = Number(matrix.grandTotal?.[matrix.aggregateKey(measure)]);
		return kind === "percentOfGrand" && value !== undefined && grand ? Number(value) / grand : null;
	};
	return {
		...matrix, rows: [...top, node], rowTotals: new Map([...matrix.rowTotals, [otherKey, values.total]]), cells,
		shownValue: (measure, rowKey, columnKey) => (rowKey === otherKey ? shown(measure, values.byColumn.get(columnKey)?.[matrix.aggregateKey(measure)]) : matrix.shownValue?.(measure, rowKey, columnKey)),
		shownRowTotal: (measure, rowKey) => (rowKey === otherKey ? shown(measure, values.total[matrix.aggregateKey(measure)]) : matrix.shownRowTotal?.(measure, rowKey)),
	};
}
