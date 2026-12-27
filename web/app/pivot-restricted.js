// A pivot and the restricted columns: a column restricted after a pivot was
// made is left out of it the next time it is read, on screen (pivot-panel.js)
// and, when asked, in the schedules that send it (scheduled-exports.js).
// Its filters stay: they choose rows and show nothing of the column. Pure
// functions over plain data.
import { splitDimension } from "./field-keys.js";
import { aggregateKey as measureKeyOf } from "./globals.js";

const base = (key) => splitDimension(String(key || "")).column;

// restrictedPivotFields are the restricted columns a pivot shows, as fields or
// in its values, each { key, from }: `from` is the table it is compared with,
// or "". `restrictedOf` gives the Set of a table's restricted columns ("" for
// the pivot's own).
export function restrictedPivotFields(pivot, restrictedOf) {
	const found = new Map();
	const note = (key, from = "") => {
		if (key && restrictedOf(from).has(key)) found.set(`${from}\u001f${key}`, { key, from });
	};
	for (const key of [...(pivot?.rows || []), ...(pivot?.columns || [])]) note(base(key));
	for (const measure of pivot?.measures || []) for (const key of [measure.column, measure.denominator]) note(key, measure.from || "");
	return [...found.values()];
}

// sheetsShowing are the ids of the worksheets with a pivot that shows a column
// of `source`: what formulas elsewhere remember of them goes with it.
export function sheetsShowing(worksheets, source, key) {
	const shows = (table) => table.type === "connectedTable" && restrictedPivotFields(table.view?.pivot, (from) => new Set((from || table.source) === source ? [key] : [])).length > 0;
	return (worksheets || []).filter((sheet) => (sheet.objects || []).some(shows)).map((sheet) => sheet.id);
}

// withoutRestrictedFields is a pivot without them: { pivot, left }, `left`
// being what was left out. Values compared with one that goes, go too. Its
// last value gives way to the count a pivot starts with. A pivot with no
// other field to group by is not changed: `stuck` says so.
export function withoutRestrictedFields(pivot, restrictedOf) {
	const left = restrictedPivotFields(pivot, restrictedOf);
	if (!left.length) return { pivot, left, stuck: false };
	const own = restrictedOf("");
	const rows = (pivot.rows || []).filter((key) => !own.has(base(key)));
	const columns = (pivot.columns || []).filter((key) => !own.has(base(key)));
	if (!rows.length && !columns.length) return { pivot, left, stuck: true };
	const uses = (measure) => [measure.column, measure.denominator].some((key) => key && restrictedOf(measure.from || "").has(key));
	const measures = pivot.measures || [];
	const gone = new Set(measures.filter(uses).map(measureKeyOf));
	const kept = measures.filter((measure) => !uses(measure) && !gone.has(measure.compareTo));
	const next = { ...pivot, rows, columns, measures: kept.length ? kept : [{ function: "count", column: "" }] };
	const rule = pivot.rowRule;
	if (rule) {
		const measureIndex = kept.indexOf(measures[rule.measureIndex]);
		next.rowRule = measureIndex >= 0 && (!rule.field || rows.includes(rule.field)) ? { ...rule, measureIndex } : null;
	}
	// A sort by one column of a value holds while both are as they were.
	if (pivot.columnSort) {
		if (next.rowRule && columns.length === (pivot.columns || []).length) next.columnSort = { ...pivot.columnSort, measureIndex: next.rowRule.measureIndex };
		else delete next.columnSort;
	}
	return { pivot: next, left, stuck: false };
}

// plainColumnName is a column's key in plain words, "Target sales" for
// TARGET_SALES, for a table whose labels are not at hand.
export function plainColumnName(key) {
	const words = String(key).replaceAll("_", " ").toLowerCase();
	return words.charAt(0).toUpperCase() + words.slice(1);
}

const list = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// restrictedPivotText is what a pivot worksheet says instead of a pivot that
// still has restricted fields (`names`), with the button's words.
export function restrictedPivotText(names, stuck) {
	const are = names.length === 1 ? "is" : "are";
	return stuck
		? { text: `${list(names)} ${are} restricted, and this pivot has no other row or column field. Choose another field, or lift the restriction in the Columns panel.`, action: "Choose fields" }
		: { text: `${list(names)} ${are} restricted since this pivot was built, so it is out of date. Choose Update (Alt+F5) to build it again without ${names.length === 1 ? "it" : "them"}.`, action: "Update" };
}

// leftOutOfPivotText is the toast once they are left out, and restrictedNote
// the banner's part.
export const leftOutOfPivotText = (names) => `Left ${list(names)} out of this pivot: ${names.length === 1 ? "it is" : "they are"} restricted in this workbook`;
export const restrictedNote = (names) => (names?.length ? ` · Left out, as restricted: ${names.join(", ")}` : "");

// withoutPivotFields is a scheduled pivot's export request without `keys`,
// columns of `source`, as a view's is without its own (withoutColumns). Null
// when nothing would be left to group by, or it cannot be taken apart.
export function withoutPivotFields(request, source, keys) {
	const gone = new Set(keys);
	const { pivot, pivotOptions = {} } = request;
	const own = pivot.source === source ? gone : new Set();
	const other = pivotOptions.compare?.source === source ? gone : new Set();
	const keptAt = (fields) => (fields || []).map((key, index) => (own.has(base(key)) ? -1 : index)).filter((index) => index >= 0);
	const rowsAt = keptAt(pivot.rows);
	const columnsAt = keptAt(pivot.columns);
	if (!rowsAt.length && !columnsAt.length) return null;
	const pick = (fields, places) => places.map((index) => fields?.[index]).filter((key) => key !== undefined);
	const fieldsChanged = rowsAt.length !== (pivot.rows || []).length || columnsAt.length !== (pivot.columns || []).length;
	const uses = (measure, set) => set.has(measure.column) || set.has(measure.denominator);
	const measures = pivot.measures || [];
	const ownKept = measures.filter((measure) => !uses(measure, own));
	const nextMeasures = ownKept.length ? ownKept : [{ function: "count", column: "" }];
	const next = { ...request, pivot: { ...pivot, rows: pick(pivot.rows, rowsAt), columns: pick(pivot.columns, columnsAt), measures: nextMeasures } };
	const options = { ...pivotOptions };
	let compare = pivotOptions.compare || null;
	const compared = compare?.measures || [];
	// A table matched by a column that goes cannot be compared any more.
	if (compare) {
		const matched = [...(compare.rows || []), ...(compare.columns || [])].some((key) => other.has(base(key)));
		const kept = matched ? [] : compared.filter((measure) => !uses(measure, other));
		compare = kept.length ? { ...compare, rows: pick(compare.rows, rowsAt), columns: pick(compare.columns, columnsAt), measures: kept } : null;
	}
	// Where each summary was read, and is now: this table's, then the other's.
	const placeOf = (index) => {
		if (index < measures.length) return ownKept.indexOf(measures[index]);
		const at = compare ? compare.measures.indexOf(compared[index - measures.length]) : -1;
		return at < 0 ? -1 : nextMeasures.length + at;
	};
	const valueAt = [];
	const values = [];
	for (const value of pivotOptions.values || []) {
		const measure = placeOf(value.measure || 0);
		const compareTo = value.kind ? placeOf(value.compareTo || 0) : 0;
		valueAt.push(measure < 0 || compareTo < 0 ? -1 : values.length);
		if (measure >= 0 && compareTo >= 0) values.push(value.kind ? { ...value, measure, compareTo } : { ...value, measure });
	}
	const listed = Boolean(pivotOptions.values?.length);
	const place = (index) => (listed ? valueAt[index] ?? -1 : placeOf(index));
	if (compare && values.length) options.compare = compare;
	else delete options.compare;
	if (values.length) options.values = values;
	else delete options.values;
	const order = options.layout?.order;
	if (order) {
		const value = place(order.value || 0);
		options.layout = { ...options.layout };
		if (value < 0 || (order.field && !next.pivot.rows.includes(order.field)) || (order.column?.length && fieldsChanged)) delete options.layout.order;
		else options.layout.order = { ...order, value };
	}
	if (options.chart) {
		const value = place(options.chart.value || 0);
		if (value < 0) delete options.chart;
		else options.chart = { ...options.chart, value, ...(options.chart.lines ? { lines: options.chart.lines.map(place).filter((index) => index >= 0) } : {}) };
	}
	if (request.pivotOptions) next.pivotOptions = options;
	const rule = pivot.rowRule;
	if (rule) {
		const measureIndex = placeOf(rule.measureIndex || 0);
		if (measureIndex < 0 || (rule.field && !next.pivot.rows.includes(rule.field))) delete next.pivot.rowRule;
		else next.pivot.rowRule = { ...rule, measureIndex };
	}
	if (request.measureNames) {
		const names = ownKept.map((measure) => request.measureNames[measures.indexOf(measure)] || "");
		if (names.some(Boolean)) next.measureNames = names;
		else delete next.measureNames;
	}
	if (request.conditionalFormats) {
		next.conditionalFormats = request.conditionalFormats.flatMap((format) => {
			if (!Number.isInteger(format.measure)) return [format];
			const measure = place(format.measure);
			return measure < 0 ? [] : [{ ...format, measure }];
		});
	}
	return next;
}
