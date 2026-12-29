// What a restriction took out of a pivot is kept with its table, so undoing or
// lifting the restriction puts it back: the values, fields, sort and chart
// settings, unless the pivot was changed since. The record is
// table.pivotLeftOut = { before, after }, each { pivot, charts }. Every sheet's
// pivot is dealt with as the column is restricted, on a table of any size;
// only reading it again may wait for Update (table.pivotWaits). The rules of
// what goes are in pivot-restricted.js.
import { aggregateKey, measureIdentity, measureKeysFor, normalizePivot, resolveMeasures } from "./globals.js";
import { state } from "./state.js";
import { splitDimension, dimensionLabel } from "./field-keys.js";
import { shownMeasureLabel, draftFromPivot } from "./pivot-draft.js";
import { chartMeasuresAfter } from "./pivot-field-menu-model.js";
import { chartWithoutValue, isStandIn, pivotTakenOut, plainColumnName, restrictedPivotFields, takenOutText, withoutRestrictedFields } from "./pivot-restricted.js";
import { sharedRestrictions } from "./restricted-columns.js";
import { keptCollapsed } from "./pivot-rows.js";
import { isPivotActive } from "./worksheet-state.js";
import { activeConnectedTable } from "./workbook-access.js";

const asText = (value) => JSON.stringify(value ?? null);
// Update writes the automatic format out: that is no change.
const plainPivot = (pivot) => {
	const plain = normalizePivot(pivot);
	return { ...plain, measures: plain.measures.map(({ format, ...measure }) => (format && format !== "automatic" ? { ...measure, format } : measure)) };
};
const samePivot = (left, right) => asText(plainPivot(left)) === asText(plainPivot(right));

const chartsOf = (sheet, table) => (sheet?.objects || []).filter((object) => object.type === "chart" && (!object.sourceObjectId || object.sourceObjectId === table.id));
const settingsOf = (chart) => structuredClone({ id: chart.id, title: chart.title || "", config: chart.config || {} });

// chartAfter is a chart's settings once the pivot's values changed: one that
// plotted a value that went plots the one in its place, without its title.
function chartAfter(chart, before, after) {
	const config = resolveMeasures(chart.config, before);
	const next = chartMeasuresAfter(config, before, after, aggregateKey, measureIdentity);
	const plotted = before[config.measureIndex || 0];
	const gone = plotted && !after.some((measure) => measureIdentity(measure) === measureIdentity(plotted));
	const kept = gone ? { ...chartWithoutValue(next), measureIndex: Math.max(0, Math.min(next.measureIndex || 0, after.length - 1)) } : next;
	return { ...chart, title: gone ? "" : chart.title, config: { ...kept, measureKeys: measureKeysFor(kept, after) } };
}

// withoutRestrictedValues is a pivot to remember: a sort by one column holds
// that column's values, which are not kept for a restricted field.
function rememberedPivot(pivot, own) {
	const kept = structuredClone(pivot);
	if (kept.columnSort && (kept.columns || []).some((key) => own.has(splitDimension(key).column))) delete kept.columnSort;
	return kept;
}

// A chart remembers its colours by the names it draws. Once a restricted field
// is out of the pivot those may be its values, so only colours of the pivot's
// own values (Sum of Net sales) are kept.
const fieldsOf = (pivot) => asText([pivot.rows || [], pivot.columns || []]);
function withoutFieldColors(chart, names) {
	if (!chart.config?.seriesColors) return chart;
	const { seriesColors, ...config } = chart.config;
	const kept = seriesColors.filter((item) => names.has(item?.name));
	return { ...chart, config: { ...config, ...(kept.length ? { seriesColors: kept } : {}) } };
}
// A chart drawn again remembers colours anew: that is no change to it.
const sameChart = (left, right) => asText(withoutFieldColors(left || {}, new Set())) === asText(withoutFieldColors(right, new Set()));

const standing = (table, pivot) => Boolean(table?.pivotLeftOut) && samePivot(table.pivotLeftOut.after.pivot, pivot);

// leaveOut is what a table's pivot becomes without its restricted fields:
// { pivot, charts, record, taken, stuck }, or null when it shows none.
// Restricting a second column starts from the pivot before the first.
export function leaveOut(table, pivot, charts, restrictedOf) {
	const now = withoutRestrictedFields(pivot, restrictedOf);
	if (!now.left.length) return null;
	if (now.stuck) return { ...now, charts };
	let from = standing(table, pivot) ? table.pivotLeftOut.before : { pivot: rememberedPivot(pivot, restrictedOf("")), charts: charts.map(settingsOf) };
	const next = withoutRestrictedFields(from.pivot, restrictedOf).pivot;
	if (fieldsOf(from.pivot) !== fieldsOf(next)) {
		const names = new Set((from.pivot.measures || []).map(nameIn(table, from.pivot)));
		from = { ...from, charts: from.charts.map((chart) => withoutFieldColors(chart, names)) };
		charts = charts.map((chart) => withoutFieldColors(chart, names));
	}
	const after = { pivot: structuredClone(next), charts: charts.map(settingsOf).map((chart) => chartAfter(from.charts.find((each) => each.id === chart.id) || chart, from.pivot.measures || [], next.measures)) };
	return { pivot: after.pivot, charts: after.charts, left: now.left, stuck: false, record: { before: from, after } };
}

// putBack is the pivot with what is no longer restricted: { pivot, charts,
// record }, the record null once nothing is left out. Null when the pivot was
// changed since, or nothing comes back.
export function putBack(table, pivot, charts, restrictedOf) {
	if (!standing(table, pivot)) return null;
	const { before, after } = table.pivotLeftOut;
	const { pivot: next, left, stuck } = withoutRestrictedFields(before.pivot, restrictedOf);
	if (stuck || samePivot(next, pivot)) return null;
	const back = charts.map(settingsOf).map((chart) => {
		const was = after.charts.find((each) => each.id === chart.id);
		const first = before.charts.find((each) => each.id === chart.id);
		// A chart changed since keeps its settings, over the values that are back.
		if (!first || !was || !sameChart(was, chart)) return chartAfter(chart, pivot.measures || [], next.measures);
		return left.length ? chartAfter(first, before.pivot.measures, next.measures) : structuredClone(first);
	});
	const whole = structuredClone(next);
	return { pivot: whole, charts: back, record: left.length ? { before, after: { pivot: structuredClone(whole), charts: structuredClone(back) } } : null };
}

// columnsOf are the columns a table's pivot is named by: those on screen, for
// another sheet of the same table with its own calculated columns.
function columnsOf(table) {
	const known = table.source === state.source ? state.availableColumns || [] : [];
	return [...known, ...(table.calculatedColumns || []).map((column) => ({ key: column.key, label: column.name || column.label || column.key, type: column.type }))];
}
const nameIn = (table, pivot) => {
	const columns = columnsOf(table);
	const named = (measure) => (measure.column && !columns.some((column) => column.key === measure.column) ? { ...measure, name: measure.name || `${measure.function[0].toUpperCase()}${measure.function.slice(1)} of ${plainColumnName(measure.column)}` } : measure);
	return (measure) => shownMeasureLabel(named(measure), pivot.measures, columns);
};
export const fieldName = (table, key) => (columnsOf(table).some((column) => column.key === splitDimension(key).column) ? dimensionLabel(columnsOf(table), key) : plainColumnName(splitDimension(key).column));

// becomesText says what a pivot shows once `after` is in place of `before`.
export function becomesText(table, before, after, options) {
	return takenOutText(pivotTakenOut(before, after, nameIn(table, before)), (key) => fieldName(table, key), options);
}

// leftOutNow is what a table's pivot is without, for its bar and its files:
// { fields, taken }. What a count stands in for stays said while the pivot is
// that count, however else it was changed; the rest only while it is as the
// restriction left it.
export function leftOutNow(table, pivot, restrictedOf) {
	const record = table?.pivotLeftOut;
	if (!record || !isPivotActive(pivot)) return { fields: [], taken: null };
	const { before, after } = record;
	const taken = pivotTakenOut(before.pivot, after.pivot, nameIn(table, before.pivot));
	if (standing(table, pivot)) return { fields: restrictedPivotFields(before.pivot, restrictedOf), taken };
	if (taken.instead && isStandIn(pivot.measures)) return { fields: [], taken: { values: taken.values, columns: [], order: "", instead: true } };
	return { fields: [], taken: null };
}

// takenOutForFile is the same for a file's record and email: figures by their
// summary and column, named as on screen unless the name may hold a condition
// on a restricted column.
export function takenOutForFile(table, pivot, restrictedOf) {
	const { taken } = leftOutNow(table, pivot, restrictedOf);
	if (!taken) return null;
	const { before, after } = table.pivotLeftOut;
	const stays = new Set((after.pivot.measures || []).map(asText));
	const own = (measure) => restrictedOf(measure.from || "");
	const name = nameIn(table, before.pivot);
	return {
		...taken,
		values: (before.pivot.measures || []).filter((measure) => !stays.has(asText(measure))).map((measure) => {
			const withheld = measure.when && own(measure).has(measure.when.column);
			return { ...(withheld ? {} : { name: name(measure) }), ...(measure.when ? { when: measure.when.column } : {}), function: measure.function, ...(measure.column ? { column: measure.column } : {}), ...(measure.denominator ? { denominator: measure.denominator } : {}) };
		}),
		columns: taken.columns.filter((key) => !restrictedOf("").has(splitDimension(key).column)),
	};
}

// restrictionsFor gives a table's restricted columns ("" for its own, else
// those of the table compared with), with `key` of `source` among them or not.
export const restrictionsFor = (table, { source = "", restrict = "", lift = "" } = {}) => (from) => {
	const of = from || table.source;
	const own = from ? [] : (table === activeConnectedTable() ? state.columnLayout : table.columnLayout)?.restricted || [];
	const keys = new Set([...own, ...sharedRestrictions(state.worksheets, of)]);
	if (of === source && restrict) keys.add(restrict);
	if (of === source && lift) keys.delete(lift);
	return keys;
};

// pivotTables are the worksheets' tables with a pivot: { sheet, table, active,
// pivot, charts }, the one on screen as it is now.
export function pivotTables() {
	const active = activeConnectedTable();
	return (state.worksheets || []).flatMap((sheet) => (sheet.objects || []).filter((object) => object.type === "connectedTable").map((table) => ({
		sheet, table, active: table === active, pivot: table === active ? state.pivot : table.view?.pivot, charts: chartsOf(sheet, table),
	}))).filter(({ pivot }) => isPivotActive(pivot));
}

// setPivot puts a changed pivot and its charts on a sheet. The result read
// before goes with it, and one on screen is read again by whoever changed it.
export function setPivot({ table, active, pivot, charts }, next) {
	for (const chart of charts) {
		const settings = (next.charts || []).find((each) => each.id === chart.id);
		if (settings) Object.assign(chart, { title: settings.title, config: structuredClone(settings.config) });
	}
	if (next.record) table.pivotLeftOut = next.record;
	else delete table.pivotLeftOut;
	const collapsed = (closed) => keptCollapsed(closed || [], pivot.rows || [], next.pivot.rows || []);
	if (!active) {
		table.view = { ...table.view, pivot: structuredClone(next.pivot) };
		table.pivotCollapsed = [...collapsed(table.pivotCollapsed)];
		if (table.runtime) Object.assign(table.runtime, { pivot: structuredClone(next.pivot), pivotResult: null, pivotStale: false, pivotCollapsed: collapsed(table.runtime.pivotCollapsed) });
		return;
	}
	state.pivotController?.abort();
	state.pivotCollapsed = collapsed(state.pivotCollapsed);
	state.pivot = structuredClone(next.pivot);
	Object.assign(state, { pivotResult: null, pivotStale: false, pivotHeld: null });
	const waiting = state.pivotPendingDraft?.sheetId === state.activeWorksheetId ? state.pivotPendingDraft : null;
	// A draft with changes of its own keeps them; one without follows the pivot.
	const draftAfter = (draft) => (samePivot(draft, pivot) ? draftFromPivot(state.pivot, true) : withoutRestrictedFields(draft, restrictionsFor(table)).pivot);
	if (waiting) state.pivotPendingDraft = { ...waiting, draft: draftAfter(waiting.draft), pivot: asText(state.pivot) };
	if (state.pivotDraft) state.pivotDraft = draftAfter(state.pivotDraft);
}

// leaveOutEverywhere takes a column just restricted out of every sheet's
// pivot, and returns what each became: { sheet, table, active, text, plain }.
export function leaveOutEverywhere() {
	return pivotTables().flatMap((each) => {
		const next = leaveOut(each.table, each.pivot, each.charts, restrictionsFor(each.table));
		if (!next || next.stuck) return next ? [{ ...each, stuck: true, text: "" }] : [];
		const text = becomesText(each.table, each.pivot, next.pivot);
		const plain = becomesText(each.table, each.pivot, next.pivot, { plain: true });
		each.table.pivotWaits = { lifted: false, columns: next.left.map(({ key, from }) => (from ? plainColumnName(key) : fieldName(each.table, key))) };
		setPivot(each, next);
		return [{ ...each, stuck: false, text, plain }];
	});
}

// putBackEverywhere puts back what a restriction of `key` in `source` took
// out, once it is lifted. `changed` marks a pivot that had it and was changed
// since, which stays as it is.
export function putBackEverywhere(source, key) {
	return pivotTables().flatMap((each) => {
		const had = each.table.pivotLeftOut && restrictedPivotFields(each.table.pivotLeftOut.before.pivot, (from) => new Set((from || each.table.source) === source ? [key] : [])).length > 0;
		if (!had) return [];
		const next = putBack(each.table, each.pivot, each.charts, restrictionsFor(each.table));
		if (!next) return standing(each.table, each.pivot) ? [] : [{ ...each, changed: true }];
		each.table.pivotWaits = { lifted: true, columns: [fieldName(each.table, key)] };
		setPivot(each, next);
		return [{ ...each, changed: false }];
	});
}

// pivotPlans are what restricting `key` of the table on screen will do to each
// sheet's pivot, a sentence each, for the dialog; or what lifting it will.
export function pivotPlans(key, { lifting = false } = {}) {
	const source = state.source;
	return pivotTables().flatMap((each) => {
		if (lifting) {
			const next = putBack(each.table, each.pivot, each.charts, restrictionsFor(each.table, { source, lift: key }));
			if (!next) return [];
			const { values, columns } = pivotTakenOut(next.pivot, each.pivot, nameIn(each.table, next.pivot));
			const back = [...values.map((value) => value.name), ...columns.map((column) => fieldName(each.table, column))];
			return [`The pivot on ${each.sheet.name} will have ${back.join(", ") || "its sort"} again.`];
		}
		const next = leaveOut(each.table, each.pivot, each.charts, restrictionsFor(each.table, { source, restrict: key }));
		if (!next) return [];
		return [next.stuck ? `The pivot on ${each.sheet.name} has no other row or column field, so it shows nothing until you choose one.` : `The pivot on ${each.sheet.name} ${becomesText(each.table, each.pivot, next.pivot, { future: true })}.`];
	});
}
