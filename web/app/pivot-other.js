// A Top N or value filter on a pivot can add up what it leaves out as one
// "Other" row, so the rows shown and Other make the grand total ("the top 5
// channels and the rest"). A sum or a count is the total less the rows shown,
// exactly; an average, a distinct count, a median, a ratio or a balance at a
// date cannot be worked out that way, so it is left blank.

import { hiddenValue, isHidden, otherInGroups, showAsFraction, tupleKey, varianceOf } from "./globals.js";

// otherShown says whether the applied pivot draws an Other row: its rule
// keeps only some rows, asks for Other, and ranks whole rows or the first
// row field, so Other sits beside the rows it stands for.
export function otherShown(pivot) {
	const rule = pivot?.rowRule;
	if (!rule?.other || !(rule.limit > 0 || rule.operator) || !pivot.rows?.length) return false;
	return !rule.field || rule.field === pivot.rows[0] || pivot.rows.length === 1;
}

// groupOtherShown says whether it draws one in each group instead: the rest of
// each region's restaurants, under a Top N inside the regions.
export function groupOtherShown(pivot) {
	return otherInGroups(pivot) > 0;
}

// otherProblem is why the Other choice cannot be used with a draft, or "".
export function otherProblem(draft) {
	const rule = draft?.rowRule;
	if (!rule) return "Choose a value to sort by first";
	if (!(rule.limit > 0 || rule.operator)) return "Choose Top/Bottom rows or a value filter first";
	if (rule.field && draft.rows.length > 1 && rule.field !== draft.rows[0]) {
		if (rule.operator) return "Inside another field, Other works with Top or Bottom rows only: a value filter can leave out whole groups";
		if ((draft.measures || []).some((measure) => measure.from)) return "Inside another field, Other is not available beside another table's values";
		if (!otherInGroups({ ...draft, rowRule: { ...rule, other: true } })) return "Inside another field, Other needs the rows sorted by a value shown as it is, not as a share, change or rank";
	}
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

// restOf is that difference, or hidden when the total or a part of it is.
const restOf = (total, parts) => ([total, ...parts].some(isHidden) ? hiddenValue : difference(total, parts));

// otherValues are Other's values: its total of each value that adds up, and
// the same under each column. `shown` are the top rows' totals; `shownCells`
// gives a top row's cells under a column.
export function otherValues({ measures, keyOf, grand, columnTotals, columns, shown, shownCells }) {
	const total = {};
	const byColumn = new Map(columns.map((column) => [column.key, {}]));
	for (const measure of measures) {
		if (!addsUp(measure)) continue;
		const key = keyOf(measure);
		const rest = restOf(grand?.[key], shown.map((row) => row?.[key]));
		if (rest !== null) total[key] = rest;
		for (const column of columns) {
			const value = restOf(columnTotals.get(column.key)?.[key], shownCells(column).map((cell) => cell?.[key]));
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

// otherDrawn says whether a value is shown in a group's Other row: one that adds
// up, as it is, as a share of a total, or as a change from the previous column.
// A rank, a running total or a change from the row above has no meaning there.
export function otherDrawn(measure) {
	const kind = measure?.showAs;
	return addsUp(measure) && (!kind || kind === "normal" || kind.startsWith("percentOf") && kind !== "percentOfValue" || kind.endsWith("FromPreviousColumn"));
}

// groupOthers are the Other rows of a pivot whose Top N ranks a field inside
// another, by the key of the group each closes, or null when there are none.
// A row carries its values itself (`total`, and `cells` by column), worked out
// as the group's own totals less those of the rows kept. A pivot cut short has
// none: the rows it did not read would be counted as Other.
export function groupOthers(matrix, pivot, result) {
	const level = otherInGroups(pivot);
	if (!level || !matrix || !Array.isArray(result?.groupOthers) || matrix.cutShort || result.rowTotals?.truncated) return null;
	const counts = new Map(result.groupOthers.map((entry) => [tupleKey(entry.group || []), entry.count]));
	const others = new Map();
	const visit = (nodes) => {
		for (const node of nodes) {
			if (node.level < level - 1) {
				visit(node.children);
				continue;
			}
			const count = counts.get(node.key);
			// The rule left nothing of this group out.
			if (count === 0) continue;
			const under = (key, column) => `${key}\u001f${column.key}`;
			const values = otherValues({
				measures: matrix.measures, keyOf: matrix.aggregateKey, columns: matrix.columns,
				grand: matrix.parentTotals.get(node.key),
				columnTotals: new Map(matrix.columns.map((column) => [column.key, matrix.parentCells.get(under(node.key, column))])),
				shown: node.children.map((child) => (child.leaf ? matrix.rowTotals : matrix.parentTotals).get(child.key)),
				shownCells: (column) => node.children.map((child) => (child.leaf ? matrix.cells : matrix.parentCells).get(under(child.key, column))),
			});
			const label = otherLabel(count);
			others.set(node.key, {
				key: `${node.key}${otherKey}`, level, label, sortLabel: "Other", count, children: [], leaf: true, other: true,
				// Its last step is no item of the field, so nothing is filtered by it.
				path: [...node.path, { dimension: matrix.rowFields[level], value: label, other: true }],
				total: values.total,
				// A column the group has nothing under stays empty.
				cells: new Map([...values.byColumn].filter(([key]) => matrix.parentCells.get(`${node.key}\u001f${key}`))),
			});
		}
	};
	visit(matrix.rows);
	return others.size ? others : null;
}

// withGroupOthers puts each group's Other after the rows of it that are kept.
// It is done once the rows are in order, so no sort, rank or change from the
// row above ever meets an Other.
export function withGroupOthers(nodes, others) {
	if (!others) return nodes;
	return nodes.map((node) => {
		if (!node.children.length) return node;
		const other = others.get(node.key);
		return { ...node, children: other ? [...node.children, other] : withGroupOthers(node.children, others) };
	});
}

// flatGroupOthers are the same rows for a pivot shown as one list: each under a
// copy of its groups, to come after every other row.
export function flatGroupOthers(nodes, others) {
	return nodes.flatMap((node) => {
		const other = others?.get(node.key);
		return (other ? [other] : flatGroupOthers(node.children, others)).map((inner) => ({ ...node, children: [inner] }));
	});
}

// withGroupOthersCharted is a pivot matrix with them, for a chart.
export function withGroupOthersCharted(matrix, pivot, result) {
	const others = groupOthers(matrix, pivot, result);
	if (!others) return matrix;
	const byKey = new Map([...others.values()].map((node) => [node.key, node]));
	const cells = new Map(matrix.cells);
	for (const node of byKey.values()) for (const [column, values] of node.cells) cells.set(`${node.key}\u001f${column}`, values);
	const shown = (measure, node, columnKey) => {
		if (!otherDrawn(measure)) return null;
		const key = matrix.aggregateKey(measure);
		const value = (columnKey === null ? node.total : node.cells.get(columnKey))?.[key];
		const kind = measure.showAs;
		if (!kind || kind === "normal") return value;
		if (kind.endsWith("FromPreviousColumn")) {
			const before = columnKey === null ? null : matrix.columns[matrix.columns.findIndex((column) => column.key === columnKey) - 1];
			return before ? varianceOf(kind, value, node.cells.get(before.key)?.[key])?.amount ?? null : null;
		}
		const column = columnKey === null ? matrix.grandTotal : matrix.columnTotals.get(columnKey);
		const parents = matrix.parentsOf?.(node, columnKey, node.total, (at) => node.cells.get(at));
		return showAsFraction(kind, value ?? null, { grand: matrix.grandTotal?.[key], row: node.total[key], column: column?.[key], parentRow: parents?.parentRow?.[key], parentColumn: parents?.parentColumn?.[key] });
	};
	return {
		...matrix, rows: withGroupOthers(matrix.rows, others), rowTotals: new Map([...matrix.rowTotals, ...[...byKey].map(([key, node]) => [key, node.total])]), cells,
		shownValue: (measure, rowKey, columnKey) => (byKey.has(rowKey) ? shown(measure, byKey.get(rowKey), columnKey) : matrix.shownValue?.(measure, rowKey, columnKey)),
		shownRowTotal: (measure, rowKey) => (byKey.has(rowKey) ? shown(measure, byKey.get(rowKey), null) : matrix.shownRowTotal?.(measure, rowKey)),
	};
}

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
	// grand total or of its parent; any other "show values as" has nothing to
	// compare it with.
	const shown = (measure, value, columnKey) => {
		const kind = measure?.showAs;
		if (!kind || kind === "normal") return value;
		const key = matrix.aggregateKey(measure);
		if (kind.startsWith("percentOfParent")) {
			const parents = matrix.parentsOf?.(node, columnKey, values.total, (at) => values.byColumn.get(at));
			return showAsFraction(kind, value ?? null, { parentRow: parents?.parentRow?.[key], parentColumn: parents?.parentColumn?.[key] });
		}
		if (kind === "percentOfGrand" && isHidden(value)) return value;
		const grand = Number(matrix.grandTotal?.[key]);
		return kind === "percentOfGrand" && value !== undefined && grand ? Number(value) / grand : null;
	};
	return {
		...matrix, rows: [...top, node], rowTotals: new Map([...matrix.rowTotals, [otherKey, values.total]]), cells,
		shownValue: (measure, rowKey, columnKey) => (rowKey === otherKey ? shown(measure, values.byColumn.get(columnKey)?.[matrix.aggregateKey(measure)], columnKey) : matrix.shownValue?.(measure, rowKey, columnKey)),
		shownRowTotal: (measure, rowKey) => (rowKey === otherKey ? shown(measure, values.total[matrix.aggregateKey(measure)], null) : matrix.shownRowTotal?.(measure, rowKey)),
	};
}
