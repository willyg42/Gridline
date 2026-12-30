// Where the lists of a blank sheet's list formulas go. A list formula
// (list-formula.js) shows its first value in its own cell and the rest in the
// cells below and to the right. Those are not typed or kept: they are worked
// out from the formula, and other formulas, copies and charts read them as
// cells. A cell already in use stops the whole list: the formula shows #SPILL!.
import { columnLetter, maximumBlankSheetColumns, maximumBlankSheetRows, placeOf } from "./blank-sheet-model.js";
import { isEachFormula, isListFormula, isSummaryFormula, listPlan, maximumListRows } from "./list-formula.js";
import { listHooks } from "./list-hooks.js";
import { parseCellReference } from "./globals.js";
import { abandonList, hiddenNote, hiddenRefusal, listSheet, noteHidden, otherSheetList, otherSheetListTotals, typedOnKeys } from "./sheet-totals.js";
import { whileWorkingOut } from "./formula-stop.js";
import { sheetError } from "./sheet-errors.js";

const numeric = new Set(["number", "currency", "percent"]);
const none = { at: new Map(), anchors: new Map(), pending: [], keys: [], boxes: [] };

// Worked out once for the code at hand, per sheet (its formulas), and again
// after anything changed (forgetSpills).
let kept = new WeakMap();
const computing = new Map();
// The questions each sheet's lists last asked, to cancel those replaced.
const asked = new Map();
let expiring = false;

export function forgetSpills() {
	kept = new WeakMap();
}

export const placeKey = (row, column) => `${row},${column}`;

// spillsOf is where the lists of a blank sheet go: `at` the cells they fill
// (by placeKey of row from 1 and column from 0), `anchors` what each formula's
// own cell shows. `table` holds the sheet's formulas and values, `scalar(text)`
// works out a value a list formula writes and `typeOf(sheet, letters)` the kind
// of a column. `each(record, row, column)` works out a conditional total with
// many criteria, as an array. `owner` is the worksheet on screen, whose
// replaced questions are cancelled.
export function spillsOf(table, { scalar, typeOf, each = null, owner = "", again = null }) {
	const formulas = table?.formulas;
	if (!formulas) return none;
	const found = kept.get(formulas);
	if (found) return found;
	// A list's own condition may read a cell of a list: what is known so far.
	const running = computing.get(formulas);
	if (running) {
		running.reentered = true;
		return running.partial;
	}
	const lists = [];
	for (const [key, record] of Object.entries(formulas)) {
		const expression = typeof record === "string" ? record : record?.expression;
		const place = isListFormula(expression) ? placeOf(key) : null;
		if (place) lists.push({ ...place, record, expression });
	}
	if (!lists.length) {
		cancelReplaced(owner, new Set());
		kept.set(formulas, none);
		expire();
		return none;
	}
	lists.sort((left, right) => left.row - right.row || left.column - right.column);
	const state = { partial: none, reentered: false };
	computing.set(formulas, state);
	let result;
	const wanted = new Set();
	// What is placed so far is what a later list reads of an earlier one.
	const context = { scalar, typeOf, each, wanted, placing: (partial) => { state.partial = partial; } };
	try {
		result = place(table, lists, context);
		// Read again what was read before the list it reads had been placed,
		// until nothing moves: a list may read a list that reads another.
		for (let pass = 0, before = ""; state.reentered && pass < 4; pass += 1) {
			// What was worked out from cells not yet filled is worked out again.
			again?.();
			const placed = result;
			result = place(table, lists, { ...context, placing: () => { state.partial = placed; } });
			const now = JSON.stringify([...result.anchors].map(([key, { value }]) => [key, value]).concat([...result.at].map(([key, { value }]) => [key, value])));
			if (now === before) break;
			before = now;
		}
	} finally {
		computing.delete(formulas);
	}
	cancelReplaced(owner, wanted);
	kept.set(formulas, result);
	expire();
	return result;
}

function expire() {
	if (expiring) return;
	expiring = true;
	queueMicrotask(() => { expiring = false; forgetSpills(); });
}

function cancelReplaced(owner, wanted) {
	if (!owner) return;
	for (const key of asked.get(owner) || []) if (!wanted.has(key)) abandonList(key);
	asked.set(owner, wanted);
}

// planOf reads a list formula with the columns its worksheet gives its letters.
function planOf(list, { scalar, typeOf }) {
	const record = typeof list.record === "string" ? {} : list.record;
	if (record.missing || record.sheetMissing) throw new Error("#REF!");
	return listPlan(list.expression, { scalar, typeOf, span: record.listSpan || null, keyOf: (sheet, letters) => listSheet(sheet).keyOf(letters) });
}

// eachAnswer is the figures of a conditional total with many criteria, laid
// out as its criteria are.
function eachAnswer(list, { each }) {
	if (!each) throw new Error("#VALUE!");
	const own = `${columnLetter(list.column)}${list.row}#`;
	if (String(list.expression).replaceAll("$", "").toUpperCase().includes(own)) throw new Error("#CYCLE!");
	const result = each(typeof list.record === "string" ? { expression: list.record } : list.record, list.row, list.column);
	const values = Array.isArray(result) ? result : [result];
	const width = (Array.isArray(result) && result.width) || 1;
	const rows = [];
	for (let at = 0; at < values.length; at += width) rows.push(values.slice(at, at + width));
	const across = { length: width };
	return { plan: { columns: Array.from(across), take: null, ifEmpty: undefined, each: true }, answer: { rows, columns: Array.from(across, () => ({ type: "" })), more: false } };
}

function answerOf(list, { scalar, typeOf, each, wanted }) {
	if (isEachFormula(list.expression)) return eachAnswer(list, { each });
	return whileWorkingOut(list.expression, () => {
		const plan = planOf(list, { scalar, typeOf });
		let answer;
		try {
			answer = otherSheetList(plan, wanted);
		} catch (error) {
			// How wide a list is shows before it arrives.
			if (error.message === "#BUSY!") error.width = plan.columns.length;
			throw error;
		}
		return { plan, answer };
	});
}

const valueOf = (value, type) => {
	if (value === null || value === undefined) return "";
	if (numeric.has(type) && typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
	return value;
};

function place(table, lists, context) {
	const at = new Map();
	const anchors = new Map();
	const pending = [];
	const keys = [];
	// The rectangle each list fills, so how far they reach is known without
	// reading every cell of them: that is asked for each cell drawn.
	const boxes = [];
	const result = { at, anchors, pending, keys, boxes };
	context.placing(result);
	const used = (row, column) => {
		const key = `sheet:${row}\u001f${columnLetter(column)}`;
		return Boolean(table.formulas?.[key]) || (table.values?.[key] !== undefined && table.values[key] !== "");
	};
	for (const list of lists) {
		const anchor = placeKey(list.row, list.column);
		let found;
		try {
			found = answerOf(list, context);
		} catch (error) {
			const refused = error.message === hiddenRefusal;
			const code = refused || error.message?.startsWith("#") ? error.message : "#VALUE!";
			anchors.set(anchor, { value: code, reason: error.reason || null, notes: refused ? [hiddenNote] : [] });
			if (code === "#BUSY!") pending.push({ top: list.row, left: list.column, width: error.width || 1 });
			continue;
		}
		const { plan, answer } = found;
		if (!answer.rows.length) {
			anchors.set(anchor, plan.ifEmpty !== undefined
				? { value: plan.ifEmpty, reason: null, notes: [] }
				: { value: "#CALC!", reason: sheetError("#CALC!", { summary: "found no rows to list.", detail: "FILTER's third argument gives a value to show instead." }).reason, notes: [] });
			continue;
		}
		const width = answer.columns.length;
		const height = answer.rows.length;
		let blocker = "";
		if (list.column + width > maximumBlankSheetColumns || list.row + height - 1 > maximumBlankSheetRows) blocker = "the edge of the sheet";
		for (let row = 0; row < height && !blocker; row += 1) {
			for (let column = 0; column < width; column += 1) {
				const [r, c] = [list.row + row, list.column + column];
				if ((row || column) && (used(r, c) || at.has(placeKey(r, c)))) { blocker = `${columnLetter(c)}${r}`; break; }
			}
		}
		if (blocker) {
			anchors.set(anchor, { value: "#SPILL!", notes: [], reason: sheetError("#SPILL!", { summary: `lists ${height.toLocaleString("en-US")} rows and ${width} ${width === 1 ? "column" : "columns"}, and ${blocker} is in the way.`, detail: "Clear the cells the list needs, or move the formula." }).reason });
			continue;
		}
		const notes = [];
		if (answer.more && plan.group) notes.push(`This summary is cut: it shows the first ${(answer.shown ?? height).toLocaleString("en-US")}${answer.total > answer.shown ? ` of ${answer.total.toLocaleString("en-US")}` : ""} groups, and no total row. Narrow it with its filter_array, or sort it by a figure to see the largest. A formula over a range of these cells shows #CALC!, as it would count only these groups.`);
		else if (answer.more) notes.push(`This list is cut: it shows the first ${height.toLocaleString("en-US")}${answer.total > height ? ` of ${answer.total.toLocaleString("en-US")}` : ""} rows. Narrow it with FILTER or TAKE (a list shows ${maximumListRows.toLocaleString("en-US")} at most). A formula over a range of these cells shows #CALC!, as it would count only these rows${plan.unique || plan.take !== null ? "" : `; SUM(${columnLetter(list.column)}${list.row}#) totals every row`}.`);
		const typed = plan.each ? 0 : plan.columns.reduce((total, key) => total + typedOnKeys(answer.sheet, key).length, 0);
		if (typed) notes.push("Values typed over the table's cells are not in the list.");
		const info = { anchor: { row: list.row, column: list.column }, rows: height, columns: width, cut: answer.more, expression: list.expression, ...(plan.each ? { each: true } : {}), ...(plan.group ? { summary: true } : {}) };
		for (let row = 0; row < height; row += 1) {
			for (let column = 0; column < width; column += 1) {
				const type = answer.columns[column].type;
				const value = valueOf(answer.rows[row][column], type);
				if (row || column) at.set(placeKey(list.row + row, list.column + column), { ...info, value, type });
				else anchors.set(anchor, { ...info, value, type, reason: null, notes });
			}
		}
		keys.push(`sheet:${list.row + height - 1}\u001f${columnLetter(list.column + width - 1)}`);
		boxes.push({ top: list.row, left: list.column, height, width });
	}
	return result;
}

// listFigures is what SUM, COUNTA, ROWS and the like have of a list standing
// as their argument (`expression`), for every row it lists: either
// { totals } worked out by Snowflake, or the list's own values, with its
// `height`. A figure that would cover only the rows a cut list shows is not
// given.
export function listFigures(list, context, want = null) {
	try {
		return figuresOfList(list, context, want);
	} catch (error) {
		// What is worked out from a refused list is hidden with it.
		if (error.message === hiddenRefusal) noteHidden();
		throw error;
	}
}

function figuresOfList({ expression, record = {} }, context, want) {
	const plan = planOf({ expression, record }, context);
	const none = () => {
		if (plan.ifEmpty !== undefined) return Object.assign([plan.ifEmpty], { height: 1 });
		throw sheetError("#CALC!", { summary: "reads a list that found no rows.", detail: "FILTER's third argument gives a value to use instead." });
	};
	// A list that is only chosen, filtered and sorted is totalled over all its
	// rows; so are the first rows of one in an order, past what a list shows.
	if (!plan.unique && (plan.take === null || (plan.take > maximumListRows && (plan.sorts.length || plan.groups.length)))) {
		const totals = otherSheetListTotals(plan, plan.take === null ? null : { from: 1, to: plan.take }, null, want);
		return totals.rows ? { totals } : none();
	}
	const answer = otherSheetList(plan);
	if (answer.more || answer.short) {
		throw sheetError("#CALC!", {
			summary: `reads a list cut to its first ${answer.rows.length.toLocaleString("en-US")} rows, so a figure from it would be partial.`,
			detail: "To count different values, use COUNTA(UNIQUE(...)) over the table's own column; to total rows by a condition, use SUMIFS. Or narrow the list with FILTER or TAKE.",
		});
	}
	if (!answer.rows.length) return none();
	const values = answer.rows.flatMap((row) => row.map((value, column) => valueOf(value, answer.columns[column].type)));
	return Object.assign(values, { height: answer.rows.length });
}

// listArgument is a list standing in a formula as an argument: written there
// (`text`), or named by its first cell (`spill`, as A1#), which holds a list
// formula on a blank sheet. `formulas` are the sheet's own and `record` the
// formula's that asks.
function listArgument({ text, spill }, { formulas, record, blank, scalar, spills = null }, want = null) {
	let expression = text;
	let kept = record;
	if (spill) {
		const at = parseCellReference(spill);
		kept = formulas?.[`sheet:${at.globalRow}\u001f${columnLetter(at.column)}`];
		expression = typeof kept === "string" ? kept : kept?.expression;
		if (!blank || !isListFormula(expression)) {
			throw sheetError("#REF!", { summary: `asks for the list at ${spill.replaceAll("$", "")}, and no list formula is there.`, detail: "A1# names a list by the cell its formula is in." });
		}
	}
	if (spill && (isEachFormula(expression) || isSummaryFormula(expression))) {
		const values = spillValues(spills(), spill, formulas);
		const wrong = values.find((value) => typeof value === "string" && value.startsWith("#"));
		if (wrong) throw new Error(wrong);
		return values;
	}
	return listFigures({ expression, record: typeof kept === "string" ? {} : kept }, { scalar, typeOf: listHooks.typeOf }, want);
}

// spillValues are every value of the list at `reference` (A1), row by row,
// with its width and height, for a criterion (A1#): all of it or nothing.
export function spillValues(spills, reference, formulas) {
	const at = parseCellReference(reference);
	const [row, column] = [at.globalRow, at.column];
	const found = spills?.anchors.get(placeKey(row, column));
	if (!found) {
		const stored = formulas?.[`sheet:${row}\u001f${columnLetter(column)}`];
		if (isListFormula(stored?.expression ?? stored)) throw new Error("#BUSY!");
		throw sheetError("#REF!", { summary: `asks for the list at ${reference.replaceAll("$", "")}, and no list formula is there.`, detail: "A1# names a list by the cell its formula is in." });
	}
	if (found.value === hiddenRefusal) {
		noteHidden();
		throw new Error(hiddenRefusal);
	}
	if (found.reason) throw Object.assign(new Error(found.value), { reason: found.reason });
	if (found.cut) throw cutListError(found);
	const values = [];
	for (let down = 0; down < (found.rows || 1); down += 1) {
		for (let across = 0; across < (found.columns || 1); across += 1) values.push(down || across ? spills.at.get(placeKey(row + down, column + across)).value : found.value);
	}
	return Object.assign(values, { width: found.columns || 1, height: found.rows || 1 });
}
listHooks.figures = listArgument;

// cutListIn is the cut list a block of cells (rows from 1, columns from 0)
// takes in down to the last row it shows, or null. A figure worked out from
// such a block would pass for one of the whole list. A block that stops above
// that row is the stretch of cells it names, and is whole.
export function cutListIn(spills, { top, bottom, left, right }) {
	for (const list of spills?.anchors.values() || []) {
		if (!list.cut) continue;
		const last = list.anchor.row + list.rows - 1;
		if (left < list.anchor.column + list.columns && right >= list.anchor.column && top <= last && bottom >= last) return list;
	}
	return null;
}

// cutListError is what a formula that reads such a block shows instead of a figure.
export function cutListError({ anchor, rows, summary }) {
	if (summary) {
		return sheetError("#CALC!", {
			summary: `reads the summary from ${columnLetter(anchor.column)}${anchor.row}, which does not show every group, so a figure from it would be partial.`,
			detail: "Total with SUMIFS or COUNTIFS over the table's own columns, or narrow the summary with its filter_array until it shows all it finds.",
		});
	}
	return sheetError("#CALC!", {
		summary: `reads the list from ${columnLetter(anchor.column)}${anchor.row}, which is cut to its first ${rows.toLocaleString("en-US")} rows, so a figure from it would be partial.`,
		detail: `To total or count every row of it, name the list by its first cell, as SUM(${columnLetter(anchor.column)}${anchor.row}#), or use SUMIFS or COUNTIFS over the table's own columns. Or narrow the list with FILTER or TAKE until it shows all it finds.`,
	});
}

// pendingAt says whether a cell may yet be filled by a list still on its way:
// a formula that reads it waits rather than taking it as empty.
export const pendingAt = (spills, row, column) => spills.pending.some((list) => row >= list.top && row < list.top + maximumListRows && column >= list.left && column < list.left + list.width);

// extentOf is the last row and column the lists reach, from (row from 1,
// column from 0); { row: 0, column: -1 } for none. A formula's own cell is not
// counted: it is typed.
export function extentOf(spills, first = 0, last = maximumBlankSheetColumns) {
	const extent = { row: 0, column: -1 };
	for (const { top, left, height, width } of spills.boxes) {
		// A list one row long fills nothing in its formula's own column.
		const from = Math.max(first, height > 1 ? left : left + 1);
		const to = Math.min(last, left + width - 1);
		if (from > to) continue;
		extent.row = Math.max(extent.row, top + height - 1);
		extent.column = Math.max(extent.column, to);
	}
	return extent;
}
