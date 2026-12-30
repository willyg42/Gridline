// On screen only, a cell that is nothing but COUNTIFS, SUMIFS, AVERAGEIFS,
// MINIFS or MAXIFS over a table whose pivot hides small groups may show a
// figure that pivot is showing now. The formula itself still reads "hidden":
// every other cell, copy, file, schedule and saved value gets that word.
//
// The figure is read out of the hiding pivot's own current result, which
// carries the server's marks where it hides, and only from a place the pivot
// shows. Nothing is worked out or asked for here. Anything that is not plainly
// the same figure stays hidden.
import { state } from "./state.js";
import { buildPivotMatrix, connectedTableForWorksheet } from "./globals.js";
import { pivotRequest } from "./pivot-panel.js";
import { flatRows, pivotLayout } from "./pivot-draft.js";
import { pivotRowPlan } from "./pivot-rows.js";
import { hideLimit, letteredKeys, liveTable, sheetQuery, tableWorksheet } from "./sheet-totals.js";

const measures = { COUNTIFS: "count", SUMIFS: "sum", AVERAGEIFS: "average", MINIFS: "min", MAXIFS: "max" };

// The whole formula: one of those calls, each argument a whole column of a
// sheet, a quoted text or one cell. Anything around or inside it stays hidden.
const sheetName = String.raw`(?:'(?:[^']|'')+'|[A-Za-z_]\w*)`;
const argument = String.raw`\s*(?:${sheetName}!\$?[A-Za-z]+:\$?[A-Za-z]+|"(?:[^"]|"")*"|(?:${sheetName}!)?\$?[A-Za-z]+\$?\d+)\s*`;
const wholeCall = new RegExp(String.raw`^=\s*(COUNTIFS|SUMIFS|AVERAGEIFS|MINIFS|MAXIFS)\s*\(${argument}(?:,${argument})*\)\s*$`, "i");

export const screenFigureNote = "Shown on screen only, as the pivot that hides small groups shows it now. Copies, files, schedules and other formulas read hidden";

const json = (value) => JSON.stringify(value);
const folded = (value) => [String(value).trim().toLowerCase(), String(value).trim().toUpperCase()];
const alike = (one, other) => folded(one)[0] === folded(other)[0] || folded(one)[1] === folded(other)[1];

// namedGroup is the text a criterion names one group by, or null: no other
// comparison, wildcard, blank or number.
function namedGroup(criterion) {
	const text = String(criterion ?? "").replace(/^=/, "");
	if (!text.trim() || /^[<>=]/.test(text) || /[*?~]/.test(text)) return null;
	if (!Number.isNaN(Number(text)) || /^\s*[+-]?(inf|infinity|nan)\s*$|^\s*[+-]?0x|\d_\d/i.test(text)) return null;
	return text;
}

// requestOf is the structured request a worksheet's pivot makes as it
// stands, without the order it is shown in.
function requestOf(table) {
	const view = table.runtime || table.view || {};
	return pivotRequest(
		{ search: view.search || "", searchColumns: view.searchColumns || [], filters: view.filters || [] },
		{ source: table.source, calculatedColumns: table.runtime?.calculatedColumns || table.calculatedColumns || [], worksheets: state.worksheets, columnLayout: table.columnLayout, pivot: { rows: [], columns: [], measures: [], ...view.pivot } },
	);
}

// hidingPivots are the worksheets whose pivot of this table hides small groups,
// or null when their definitions differ: figures of two could be taken apart.
function hidingPivots(source) {
	const found = [];
	for (const worksheet of state.worksheets || []) {
		const table = connectedTableForWorksheet(worksheet) && liveTable(worksheet);
		if (!table || String(table.source).toLowerCase() !== String(source).toLowerCase()) continue;
		if (table.runtime?.pivot?.hideBelow || table.view?.pivot?.hideBelow) found.push(table);
	}
	const definitions = new Set(found.map((table) => {
		const { sortOrders, ...request } = requestOf(table);
		return json([table.connection || "", request]);
	}));
	return definitions.size === 1 ? found : null;
}

const filtersOf = (filters) => json((filters || []).map((filter) => json(filter)).sort());

// sameRows says whether the pivot and the formula read the same rows.
const sameRows = (request, query) => !query.unique && request.source === query.source
	&& (request.search || "") === query.search
	&& (!query.search || json([...(request.searchColumns || [])].sort()) === json([...query.searchColumns].sort()))
	&& filtersOf(request.filters) === filtersOf(query.filters)
	&& json(request.calculatedColumns || []) === json(query.calculatedColumns || []);

// currentResult is what a pivot worksheet shows now, or null: never one that
// is out of date, cut short, narrowed, ranked, joined or of another definition.
function currentResult(table) {
	const runtime = table.runtime;
	const result = runtime?.pivotResult;
	if (!result?.askedAs || runtime.pivotStale) return null;
	const pivot = runtime.pivot;
	const request = requestOf(table);
	if (!result.askedAs.whole || result.askedAs.request !== json(request) || result.askedAs.asOf !== (table.asOf || "")) return null;
	if (!(request.hideSmall?.below >= hideLimit(state.worksheets, table.source))) return null;
	if (request.rowRule || request.pivotFilters || (pivot.measures || []).some((measure) => measure.from)) return null;
	const parts = [result.leaf, result.rowTotals, result.columnTotals, result.grandTotal, ...Object.values(result.parents || {}).map((parent) => parent?.leaf)];
	if (parts.some((part) => part?.truncated)) return null;
	return { result, pivot, request, collapsed: runtime.pivotCollapsed || new Set() };
}

const matrices = new WeakMap();
function matrixOf(result, pivot) {
	const key = json(pivot);
	if (matrices.get(result)?.key !== key) matrices.set(result, { key, matrix: buildPivotMatrix(result, pivot) });
	return matrices.get(result).matrix;
}

// shownRows are the keys of the groups whose rows show values, by the same plan
// the grid draws.
function shownRows(matrix, pivot, collapsed) {
	const layout = pivotLayout(pivot);
	const tabular = layout.layout === "tabular" && matrix.rowFields.length > 1;
	const plan = pivotRowPlan(matrix.rows, { tabular, subtotals: layout.subtotals, atBottom: layout.subtotalsAt === "bottom", collapsed: tabular && flatRows(pivot) ? new Set() : collapsed, depth: matrix.rowFields.length });
	return new Set(plan.filter((entry) => entry.values).map((entry) => entry.node.key));
}

// figureIn is the value the pivot shows for the groups named, or null.
function figureIn({ result, pivot, collapsed }, measure, named) {
	const layout = pivotLayout(pivot);
	const matrix = matrixOf(result, pivot);
	const { rowFields, columnFields } = matrix;
	let rows = 0;
	while (rows < rowFields.length && named.has(rowFields[rows])) rows += 1;
	const columns = columnFields.length && columnFields.every((field) => named.has(field)) ? columnFields.length : 0;
	if (!named.size || rows + columns !== named.size) return null;
	const level = [];
	const visit = (nodes) => nodes.forEach((node) => {
		if (rows && node.path.length === rows) level.push(node);
		else visit(node.children || []);
	});
	if (rows) visit(matrix.rows);
	// Each name must be one group of its field, as the pivot labels them.
	const chosen = new Map();
	for (const [fields, lines] of [[rowFields.slice(0, rows), level], [columnFields.slice(0, columns), matrix.columns]]) {
		for (const field of fields) {
			const labels = lines.map((line) => line.path.find((step) => step.dimension === field)?.value ?? null);
			if (labels.some((label) => label !== null && typeof label !== "string")) return null;
			const matches = new Set(labels.filter((label) => label !== null && alike(label, named.get(field))));
			// The server matches a criterion as typed, spaces and all.
			if (matches.size !== 1 || [...matches][0].toLowerCase() !== named.get(field).toLowerCase()) return null;
			chosen.set(field, [...matches][0]);
		}
	}
	const is = (line) => line.path.every((step) => step.value === chosen.get(step.dimension));
	const node = rows ? level.find(is) : null;
	const at = columns ? matrix.columns.findIndex(is) : -1;
	const column = matrix.columns[at];
	if ((rows && !node) || (columns && !column)) return null;
	let source;
	let shown;
	if (rows) {
		if (!shownRows(matrix, pivot, collapsed).has(node.key)) return null;
		if (columns) source = (node.leaf ? matrix.cells : matrix.parentCells)?.get(`${node.key}\u001f${column.key}`);
		else if (!columnFields.length || layout.grandTotalColumn) source = (node.leaf ? matrix.rowTotals : matrix.parentTotals).get(node.key);
		shown = matrix.measuresAt(columns ? at : -1);
	} else {
		if (!rowFields.length) source = matrix.cells.get(`${matrix.rows[0]?.key}\u001f${column.key}`);
		else if (layout.grandTotalRow) source = matrix.columnTotals.get(column.key);
		shown = matrix.measuresAt(at);
	}
	const plain = shown.find((each) => String(each.function).toLowerCase() === measure.function
		&& (measure.function === "count" ? !each.column : each.column === measure.column)
		&& (!each.showAs || each.showAs === "normal") && !each.from && !each.when && !each.denominator && !each.timeRule);
	const value = plain ? source?.[matrix.aggregateKey(plain)] : null;
	// The mark of a hidden figure is not a number.
	if (typeof value === "number") return Number.isFinite(value) ? value : null;
	return typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : null;
}

// screenFigure is the number to draw in a formula's cell that reads hidden, or
// null. `question` is the conditional the formula was refused.
export function screenFigure(expression, question) {
	const name = wholeCall.exec(String(expression || ""))?.[1].toUpperCase();
	if (!name || !question?.sheet || question.sheet === state.activeWorksheetId || question.want || question.rows) return null;
	const found = tableWorksheet(state.worksheets, question.sheet);
	if (!found) return null;
	const { table } = found;
	const keys = letteredKeys(table);
	const keyOf = (letters) => keys[[...String(letters).replaceAll("$", "").toUpperCase()].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0) - 1];
	const columns = [...(table.runtime?.availableColumns || []), ...(table.runtime?.page?.columns || [])];
	const named = new Map();
	for (const condition of question.conditions) {
		const key = keyOf(condition.column);
		const text = namedGroup(condition.criterion);
		// Only text is grouped by the very value a criterion names.
		if (!key || text === null || named.has(key) || !["text", "status"].includes(columns.find((column) => column.key === key)?.type)) return null;
		named.set(key, text);
	}
	const measure = { function: measures[name], column: name === "COUNTIFS" ? "" : keyOf(question.sum) };
	if (name !== "COUNTIFS" && !measure.column) return null;
	const query = sheetQuery(table, state.worksheets, true);
	for (const pivotTable of hidingPivots(table.source) || []) {
		if ((pivotTable.connection || "") !== (table.connection || "")) continue;
		const current = currentResult(pivotTable);
		if (!current || !sameRows(current.request, query)) continue;
		const value = figureIn(current, measure, named);
		if (value !== null) return value;
	}
	return null;
}
