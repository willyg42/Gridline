// A pivot and the restricted columns: a column restricted after a pivot was
// made is left out of it the next time it is read, on screen (pivot-panel.js)
// and, when asked, in the schedules that send it (scheduled-exports.js).
// Its filters stay: they choose rows and show nothing of the column. Pure
// functions over plain data.
import { splitDimension } from "./field-keys.js";
import { aggregateKey as measureKeyOf } from "./globals.js";
import { exportValueColumns } from "./pivot-draft.js";
import { chartTitleText } from "./chart-view.js";

const base = (key) => splitDimension(String(key || "")).column;

// standIn is what a pivot shows once every value it had was taken out: the
// count a pivot starts with.
const standIn = () => ({ function: "count", column: "" });
export const isStandIn = (measures) => measures?.length === 1 && measures[0].function === "count" && !["column", "when", "from"].some((part) => measures[0][part]);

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
	const next = { ...pivot, rows, columns, measures: kept.length ? kept : [standIn()] };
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

// What a restriction takes out goes as a consequence too: a value compared
// with one that goes, a sort or a Top N by one. All of it is told, on screen,
// in the Restrict dialog and in the files: { values, columns, order, instead }.
// `values` are the figures that go, `columns` the fields, `order` "top" when
// the rows are no longer kept by a value ("sort" when only their order was
// by it), and `instead` says that Count of Rows took their place.

// pivotTakenOut is what went from a pivot `before` to make `after`.
export function pivotTakenOut(before, after, nameOf) {
	const stays = new Set((after.measures || []).map((measure) => JSON.stringify(measure)));
	const values = (before.measures || []).filter((measure) => !stays.has(JSON.stringify(measure))).map((measure) => ({ name: nameOf(measure), function: measure.function, ...(measure.column ? { column: measure.column } : {}), ...(measure.when ? { when: measure.when.column } : {}) }));
	const fields = new Set([...(after.rows || []), ...(after.columns || [])]);
	const rule = before.rowRule;
	return {
		values,
		columns: [...(before.rows || []), ...(before.columns || [])].filter((key) => !fields.has(key)),
		order: !rule || after.rowRule ? "" : rule.limit > 0 || rule.operator ? "top" : "sort",
		instead: values.length > 0 && isStandIn(after.measures) && !stays.has(JSON.stringify(before.measures?.[0])),
	};
}

const valueName = (value) => value.name || `${value.function[0].toUpperCase()}${value.function.slice(1)} of ${value.column ? plainColumnName(value.column) : "Rows"}${value.when ? " for some rows" : ""}`;

// takenOutText words it: "shows Count of Rows instead of Sum of Pay". `labelOf`
// names a field, `future` is for what a restriction is about to do, and
// `plain` names no condition's value (the history keeps none). The
// server words a file's the same (restricted_taken_out.go).
export function takenOutText(taken, labelOf = plainColumnName, { future = false, plain = false } = {}) {
	if (!taken) return "";
	const values = [...new Set((taken.values || []).map((value) => valueName(plain && value.when ? { ...value, name: "" } : value)))];
	const gone = [...(taken.instead ? [] : values), ...(taken.columns || []).map(labelOf)];
	return [
		taken.instead && values.length ? `${future ? "will show" : "shows"} Count of Rows instead of ${list(values)}` : "",
		gone.length ? `${future ? "will no longer have" : "no longer has"} ${list(gone)}` : "",
		taken.order === "top" ? `${future ? "will have" : "has"} every row, as its Top N or value filter used a restricted column` : taken.order ? `${future ? "will lose" : "lost"} its sort, which used a restricted column` : "",
	].filter(Boolean).join(", and ");
}

// mergedTakenOut adds what went now to what went before, for a schedule that
// loses one restricted column after another.
export function mergedTakenOut(before, now) {
	if (!before || !now) return before || now;
	const key = (value) => JSON.stringify([value.name, value.function, value.column, value.denominator]);
	const values = [...(before.values || []), ...(now.values || [])];
	return {
		values: values.filter((value, index) => values.findIndex((other) => key(other) === key(value)) === index),
		columns: [...new Set([...(before.columns || []), ...(now.columns || [])])],
		order: [before.order, now.order].includes("top") ? "top" : now.order || before.order || "",
		instead: Boolean(now.instead || before.instead),
	};
}

const tookAnything = (taken) => Boolean(taken.values.length || taken.columns.length || taken.order);

// plainColumnName is a column's key in plain words, "Target sales" for
// TARGET_SALES, for a table whose labels are not at hand.
export function plainColumnName(key) {
	const words = String(key).replaceAll("_", " ").toLowerCase();
	return words.charAt(0).toUpperCase() + words.slice(1);
}

const list = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// restrictedPivotText is what a pivot worksheet says instead of a pivot that
// still has restricted fields (`names`), with the button's words.
export function restrictedPivotText(names, stuck, becomes = "") {
	const are = names.length === 1 ? "is" : "are";
	return stuck
		? { text: `${list(names)} ${are} restricted, and this pivot has no other row or column field. Choose another field, or lift the restriction in the Columns panel.`, action: "Choose fields" }
		: { text: `${list(names)} ${are} restricted since this pivot was built, so it is out of date. Choose Update (Alt+F5) to build it again without ${names.length === 1 ? "it" : "them"}.${becomes ? ` It ${becomes}.` : ""}`, action: "Update" };
}

// leftOutOfPivotText is the toast once they are left out, and restrictedNote
// the banner's part.
export const leftOutOfPivotText = (names) => `Left ${list(names)} out of this pivot: ${names.length === 1 ? "it is" : "they are"} restricted in this workbook`;
// (`instead`, what a count stands in for, stays said while it does).
// restrictedBrief is the few words of it that stay in the bar; the rest, when
// there is more to say, is behind Details.
export function restrictedBrief(names, instead = "") {
	if (names?.length) return ` · Without ${names.length > 2 ? `${names.length} restricted fields` : `${list(names)} (restricted)`}`;
	return instead ? " · Changed by a restriction" : "";
}
export const restrictedNote = (names, instead = "") => `${names?.length ? ` · Left out, as restricted: ${names.join(", ")}` : ""}${instead ? ` · ${instead[0].toUpperCase()}${instead.slice(1)}` : ""}`;

// restrictedLiftedText is what a pivot that waits for Update says once the
// restriction that took fields out of it is lifted.
export const restrictedLiftedText = (names) => ({ text: `${list(names)} ${names.length === 1 ? "is" : "are"} no longer restricted, and this pivot has ${names.length === 1 ? "it" : "them"} again. Choose Update (Alt+F5) to build it.`, action: "Update" });

// chartWithout is an export's chart once values went: one that plotted a value
// that is gone plots the one now in its place, as on screen, without what was
// set for the other: its title, and its value axis.
export function chartWithoutValue(chart) {
	const kept = { ...chart };
	for (const setting of ["yTitle", "axisMin", "axisMax", "target"]) delete kept[setting];
	return kept;
}
function chartWithout(chart, place, values, axis, axisChanged) {
	const at = place(chart.value || 0);
	const value = at < 0 ? Math.min(chart.value || 0, values.length - 1) : at;
	const next = { ...(at < 0 ? chartWithoutValue(chart) : chart), value };
	const lines = (chart.lines || []).map(place).filter((index) => index >= 0 && index !== value);
	if (lines.length) next.lines = lines;
	else for (const setting of ["lines", "secondary", "rightTitle", "rightMin", "rightMax"]) delete next[setting];
	if (at < 0 || (chart.titlePeriods && (axisChanged || lines.length !== (chart.lines || []).length))) {
		next.title = chartTitleText({}, [value, ...lines].map((index) => values[index]?.name || ""), axis).slice(0, 200);
		next.titlePeriods = true;
	}
	return next;
}

// withoutPivotFields is a scheduled pivot's export request without `keys`,
// columns of `source`, as a view's is without its own (withoutColumns), with
// what went besides them (takenOut). Null when nothing would be left to group
// by. A column that only matches the two tables stays: its values are not in
// the file, and without it the other table's figures would go, which nobody
// restricted. `labelOf` names a field for a chart's title.
export function withoutPivotFields(request, source, keys, labelOf = plainColumnName) {
	const gone = new Set(keys);
	// "" stands for no column, as a count of rows has none: it stays.
	gone.delete("");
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
	let compare = pivotOptions.compare || null;
	const compared = compare?.measures || [];
	if (compare) {
		const kept = compared.filter((measure) => !uses(measure, other));
		compare = kept.length ? { ...compare, rows: pick(compare.rows, rowsAt), columns: pick(compare.columns, columnsAt), measures: kept } : null;
	}
	const nextMeasures = ownKept.length ? ownKept : [standIn()];
	const next = { ...request, pivot: { ...pivot, rows: pick(pivot.rows, rowsAt), columns: pick(pivot.columns, columnsAt), measures: nextMeasures } };
	const options = { ...pivotOptions };
	// Where each summary was read, and is now: this table's, then the other's.
	const placeOf = (index) => {
		if (index < measures.length) return ownKept.indexOf(measures[index]);
		const at = compare ? compare.measures.indexOf(compared[index - measures.length]) : -1;
		return at < 0 ? -1 : nextMeasures.length + at;
	};
	const valueAt = [];
	const values = [];
	const went = [];
	const told = (index, name) => {
		const { function: summary, column, denominator, when } = [...measures, ...compared][index] || {};
		// A condition on a restricted column is not told, so nor is a name that may hold it.
		const withheld = when && [...keys, ...(request.restrictedColumns || []), ...(request.restrictedCompared || [])].includes(when.column);
		return { ...(name && !withheld ? { name } : {}), function: summary, ...(column ? { column } : {}), ...(denominator ? { denominator } : {}), ...(when ? { when: when.column } : {}) };
	};
	for (const value of pivotOptions.values || []) {
		const measure = placeOf(value.measure || 0);
		const compareTo = value.kind ? placeOf(value.compareTo || 0) : 0;
		valueAt.push(measure < 0 || compareTo < 0 ? -1 : values.length);
		if (measure >= 0 && compareTo >= 0) values.push(value.kind ? { ...value, measure, compareTo } : { ...value, measure });
		else went.push(told(value.measure || 0, value.name));
	}
	const listed = Boolean(pivotOptions.values?.length);
	if (!listed) [...measures, ...compared].forEach((measure, index) => { if (placeOf(index) < 0) went.push(told(index, request.measureNames?.[index])); });
	const place = (index) => (listed ? valueAt[index] ?? -1 : placeOf(index));
	// With no value left a count stands in for them, named as a pivot's own is.
	const counts = !ownKept.length && !values.length && !(compare && !listed);
	if (counts) values.push(...exportValueColumns(nextMeasures, nextMeasures, []).values);
	if (compare && !counts) options.compare = compare;
	else delete options.compare;
	if (values.length) options.values = values;
	else delete options.values;
	const order = options.layout?.order;
	let orderWent = "";
	if (order) {
		const value = place(order.value || 0);
		options.layout = { ...options.layout };
		if ((order.value !== undefined && value < 0) || (order.field && !next.pivot.rows.includes(order.field)) || (order.column?.length && fieldsChanged)) {
			delete options.layout.order;
			delete options.layout.other;
			orderWent = order.limit > 0 || order.operator ? "top" : "sort";
		} else if (order.value !== undefined) options.layout.order = { ...order, value };
	}
	if (options.chart) {
		const drawn = values.length ? values : [...nextMeasures, ...(compare?.measures || [])];
		options.chart = chartWithout(options.chart, place, drawn, (options.chart.switched ? next.pivot.columns : next.pivot.rows).map(labelOf), fieldsChanged);
	}
	if (request.pivotOptions || counts) next.pivotOptions = options;
	const rule = pivot.rowRule;
	if (rule) {
		const measureIndex = placeOf(rule.measureIndex || 0);
		if (measureIndex < 0 || (rule.field && !next.pivot.rows.includes(rule.field))) {
			delete next.pivot.rowRule;
			orderWent = rule.limit > 0 || rule.operator ? "top" : orderWent || "sort";
		} else next.pivot.rowRule = { ...rule, measureIndex };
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
	const fields = [...(pivot.rows || []), ...(pivot.columns || [])].filter((key) => own.has(base(key)) && base(key) !== keys[0]);
	const taken = { values: went, columns: fields, order: orderWent, instead: counts && went.length > 0 };
	if (tookAnything(taken)) next.takenOut = mergedTakenOut(request.takenOut, taken);
	return next;
}
