// Schedules and the restricted columns: what a restriction made different is
// no change of the person's, nothing restricted (or worked out from it) goes
// into a schedule without a question, and undoing a restriction changes no
// schedule by itself. The rules of what goes from an export are in
// restricted-columns.js and pivot-restricted.js; this asks and sends.
import { state } from "./state.js";
import { elements } from "./elements.js";
import { nextClose } from "./dialog-close.js";
import { dimensionLabel, splitDimension } from "./field-keys.js";
import { derivedFromRestricted, partName, requestUses, restrictedFormulaNote, restrictedKeys, restrictedReached, sharedRestrictions, withoutColumns } from "./restricted-columns.js";
import { mergedTakenOut, takenOutText, withoutPivotFields } from "./pivot-restricted.js";
import { restrictedExposure } from "./formula-exposure.js";
import { leftOutParts, sentKeys } from "./schedule-left-out.js";
import { losesRows } from "./schedule-change-model.js";
import { viewDifferences } from "./scheduled-exports-model.js";
import { restrictionsFor, takenOutForFile } from "./pivot-put-back.js";
import { activeConnectedTable } from "./workbook-access.js";

const sourceOf = (request) => request?.pivot?.source || request?.source || "";
const labelOf = (key) => dimensionLabel(state.availableColumns, key);
const list = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// restrictedNow are the sheet's restricted columns and those built from them.
export function restrictedNow() {
	return [...restrictedKeys(state.columnLayout), ...derivedFromRestricted(state.calculatedColumns, state.columnLayout).map((column) => column.key)];
}

// builtFromAcross are the calculated columns built from one column on any
// sheet of its table: a schedule may come from a sheet that is not showing.
export function builtFromAcross(source, key) {
	const found = new Map();
	const active = activeConnectedTable();
	const tables = (state.worksheets || []).flatMap((sheet) => (sheet.objects || []).filter((object) => object.type === "connectedTable" && object.source === source && object !== active));
	for (const columns of [...(state.source === source ? [state.calculatedColumns] : []), ...tables.map((table) => table.calculatedColumns)]) {
		for (const column of derivedFromRestricted(columns, { restricted: [key] })) if (!found.has(column.key)) found.set(column.key, column);
	}
	return [...found.values()];
}

// without is an export's definition without those of `keys` that `scheduled`
// (what the schedule sends now, or null) does not use already. Null when
// nothing would be left. A view's columns and its sort are told apart, as a
// schedule may keep the one and not the other.
export function leftOutOf(definition, keys, scheduled = null) {
	const source = sourceOf(definition);
	const wanted = keys.filter((key) => !scheduled || !requestUses(scheduled, source, [key]).shown);
	if (!wanted.length) return definition;
	if (definition.pivot) return requestUses(definition, source, wanted).shown ? withoutPivotFields(definition, source, ["", ...wanted], labelOf) : definition;
	const sorts = (request) => [request?.sort, ...(request?.thenBy || []).map((each) => each.column)];
	const gone = wanted.filter((key) => (definition.columns || []).includes(key) || (sorts(definition).includes(key) && !sorts(scheduled).includes(key)));
	return gone.length ? withoutColumns(definition, ["", ...gone]) : definition;
}

// withoutZeros drops what the server does not keep of a saved request, or fills
// in: a 0 that means none. Decimals, a chart's target and its bounds may well be 0.
const zeroMeans = new Set(["decimals", "target", "axisMin", "axisMax", "rightMin", "rightMax"]);
const withoutZeros = (value) => (Array.isArray(value) ? value.map(withoutZeros) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([key, part]) => part !== 0 || zeroMeans.has(key)).map(([key, part]) => [key, withoutZeros(part)])) : value);

// comparable is a definition with what a restriction changes by itself left
// out of the comparison: which columns a search may read, the formulas marked
// as left out, rules and formulas of the restricted columns, and the title a
// chart gives itself.
function comparable(request, keys) {
	const gone = new Set(keys);
	const { takenOut, ...rest } = request;
	void takenOut;
	const out = { ...rest };
	const calculated = (columns) => columns.filter((column) => !gone.has(column.key)).map(({ formulaLeftOut, ...column }) => (void formulaLeftOut, column));
	if (out.calculatedColumns) out.calculatedColumns = calculated(out.calculatedColumns);
	if (out.conditionalFormats) out.conditionalFormats = out.conditionalFormats.filter((rule) => !gone.has(rule.column));
	const query = (part) => {
		const searched = (part.searchColumns || []).filter((key) => !gone.has(key));
		const next = { ...part };
		if (part.search && searched.length === (part.searchColumns || []).length) next.searchColumns = searched;
		else delete next.searchColumns;
		return next;
	};
	if (!out.pivot) return query(out);
	out.pivot = query({ ...out.pivot, ...(out.pivot.calculatedColumns ? { calculatedColumns: calculated(out.pivot.calculatedColumns) } : {}) });
	const options = { ...(out.pivotOptions || {}) };
	if (options.compare) options.compare = query({ ...options.compare });
	if (options.chart?.titlePeriods) options.chart = { ...options.chart, title: "" };
	out.pivotOptions = options;
	// A pivot's own request has these; the rows' are only filled in.
	for (const part of ["source", "limit", "direction"]) delete out[part];
	return withoutZeros(out);
}

// differencesSince is viewDifferences without what the restriction itself
// made: a column it took out of the schedule, or keeps out of the sheet.
export function differencesSince(scheduled, current, named = labelOf) {
	if (!scheduled || !current) return viewDifferences(scheduled, current, named);
	const compared = current.pivotOptions?.compare?.source;
	const keys = [...restrictedNow(), ...(compared ? sharedRestrictions(state.worksheets, compared) : [])];
	if (!keys.length && !scheduled.takenOut) return viewDifferences(scheduled, current, named);
	const now = comparable(leftOutOf(current, restrictedNow(), scheduled) || current, keys);
	const then = comparable(scheduled, keys);
	// Searched columns are compared only when both name them.
	for (const [one, other] of [[now, then], [now.pivot, then.pivot], [now.pivotOptions?.compare, then.pivotOptions?.compare]]) {
		if (one && other && !(one.searchColumns && other.searchColumns)) for (const part of [one, other]) delete part.searchColumns;
	}
	return viewDifferences(then, now, named);
}

// toldOf is one column in the question: what can be worked out from it.
function toldOf(key, definition) {
	const column = state.calculatedColumns.find((each) => each.key === key);
	const label = labelOf(key);
	const reached = restrictedReached(column?.dependencies || [], state.calculatedColumns, state.columnLayout).map(labelOf);
	if (!column || !reached.length) return `${label}: restricted, and its own values would be sent.`;
	const exposure = restrictedExposure(column.expression, state.availableColumns, state.calculatedColumns, restrictedKeys(state.columnLayout));
	const pivot = definition.pivot;
	const field = !pivot || [...pivot.rows, ...pivot.columns].some((each) => splitDimension(each).column === key);
	if (!field && ["own", "near"].includes(exposure)) return `${label}: Uses ${list(reached)}, restricted. Totals of ${list(reached)} can be worked out from this pivot, and a group of one row gives that row's value.`;
	return `${label}: ${restrictedFormulaNote(reached, exposure)}`;
}

// askedAboutRestricted asks before a schedule (`name`) begins to send a
// restricted column or one built from it: they stay out unless the person says
// otherwise. `scheduled` is what the part sends now. It resolves to
// { definition, out, kept, chosen } (the names left out, or sent all the same,
// and those columns' keys), or null when it is cancelled.
export async function askedAboutRestricted(definition, name, scheduled = null) {
	const nothing = { definition, out: [], kept: [], chosen: [] };
	if (!definition) return null;
	const source = sourceOf(definition);
	const keys = restrictedNow().filter((key) => {
		const uses = requestUses(definition, source, [key]);
		const had = scheduled ? requestUses(scheduled, source, [key]) : {};
		return (uses.shown && !had.shown) || (uses.sorted && !had.sorted);
	});
	const dialog = elements.keepOutDialog;
	if (!keys.length || !dialog?.showModal) return nothing;
	const without = leftOutOf(definition, keys, scheduled);
	const names = keys.map(labelOf);
	const it = keys.length === 1 ? "it" : "them";
	elements.keepOutTitle.textContent = without ? `Leave ${list(names)} out of ${name}?` : `Send ${list(names)} in ${name}?`;
	elements.keepOutText.textContent = `${keys.length === 1 ? "A column" : "Columns"} on this sheet would tell of a restricted column to whoever gets the file:`;
	elements.keepOutList.replaceChildren(...keys.map((key) => {
		const item = document.createElement("li");
		item.textContent = requestUses(definition, source, [key]).shown ? toldOf(key, definition) : `${labelOf(key)}: only the sort uses it, and the order of the rows tells of its values.`;
		return item;
	}));
	const becomes = without?.takenOut && definition.pivot ? takenOutText(without.takenOut, labelOf, { future: true }) : "";
	// Its only row field gone, it is hardly worth sending: said before, not found in the file.
	const alone = losesRows(definition, without) ? " It has no other row field: one row with no label would be left." : "";
	elements.keepOutEffect.textContent = without ? (becomes ? `Left out, the file ${becomes}.${alone}` : "") : "Without it nothing would be left to send.";
	elements.keepOutEffect.hidden = !elements.keepOutEffect.textContent;
	elements.keepOutConfirm.hidden = !without;
	elements.keepOutConfirm.textContent = `Leave ${it} out`;
	elements.keepOutSend.textContent = `Send ${it} too`;
	dialog.returnValue = "";
	const closed = nextClose(dialog);
	dialog.showModal();
	(without ? elements.keepOutConfirm : elements.keepOutCancel).focus?.();
	await closed;
	if (dialog.returnValue === "out" && without) return { ...nothing, definition: without, out: names };
	return dialog.returnValue === "send" ? { ...nothing, kept: names, chosen: keys } : null;
}

// withChosen tells the server which of these the person chose to send, for a
// hosted deployment's audit log. It is no part of what is sent, so a schedule
// is not marked as changed by it.
export const withChosen = (definition, { chosen }) => (chosen?.length ? { ...definition, restrictedChosen: chosen } : definition);

// outText and keptText say it afterwards, in the dialog's status and the history.
export const outText = ({ out }) => (out.length ? ` ${list(out)} ${out.length === 1 ? "is" : "are"} left out of it, as restricted or built from a restricted column.` : "");
export const keptText = ({ kept, out = [] }) => [[", with", kept], [", leaving out", out]].map(([how, names]) => (names.length ? `${how} ${list(names)} (restricted, or built from a restricted column)` : "")).join("");

// withTakenOut adds to an export what a restriction took out of the pivot it
// is of, so its record and email say so.
export function withTakenOut(definition) {
	const table = activeConnectedTable();
	if (!definition?.pivot || !table) return definition;
	const taken = mergedTakenOut(takenOutForFile(table, state.pivot, restrictionsFor(table)), definition.takenOut);
	return taken ? { ...definition, takenOut: taken } : definition;
}

// takenOutLines are a schedule's lines on what a restriction took out of it.
// Each names the restricted column too, and a part that lost only that column
// has a line as well. One held back whole, or whose column is no longer
// restricted, is told of by leftOutLines.
export function takenOutLines(schedule, columnName) {
	const its = (sheet) => (sheet ? `its sheet ${sheet.name}` : schedule.sheets?.length ? "its first sheet" : "it");
	return [null, ...(schedule.sheets || [])].flatMap((sheet) => {
		const { request, leftOut } = sheet || schedule;
		if (leftOut?.whole) return [];
		const taken = (schedule.restricted || []).find((part) => (part.sheet || "") === (sheet?.name || ""))?.takenOut;
		const source = sourceOf(request);
		const calculated = [request, leftOut?.request].flatMap((each) => [...(each?.calculatedColumns || []), ...(each?.pivot?.calculatedColumns || [])]);
		const named = (key) => calculated.find((column) => column.key === key)?.name || columnName(key, source);
		const still = leftOutParts({ ...schedule, request, leftOut, sheets: [] }).flatMap((part) => part.still);
		const own = still.filter((column) => column.source.toLowerCase() === source.toLowerCase()).map(({ column }) => column);
		// A view's own column; a pivot's values say which went.
		const went = request?.pivot ? [] : sentKeys(leftOut?.request, source, own).filter((key) => !sentKeys(request, source, [key]).length);
		const text = takenOutText(went.length || taken ? { ...taken, columns: [...new Set([...went, ...(taken?.columns || [])])] } : null, named);
		const names = still.map((column) => (column.source.toLowerCase() === source.toLowerCase() ? named(column.column) : columnName(column.column, column.source)));
		if (!text && !names.length) return [];
		const why = names.length ? `${list([...new Set(names)])} ${new Set(names).size === 1 ? "is" : "are"} restricted` : "of a restriction";
		return [`Because ${why}, ${its(sheet)} ${text || "no longer uses it"}.`];
	});
}

// consequences name what taking the columns out of schedules (`changed`, each
// { part, request }) takes with it, a sentence for each part, called "it" when
// `plain` (the history, which names no condition's value).
export function consequences(changed, options) {
	return changed.flatMap(({ part, request }) => {
		const now = request?.takenOut;
		if (!now || !part.pivot) return [];
		const before = new Set((part.request.takenOut?.values || []).map((value) => JSON.stringify(value)));
		const text = takenOutText({ ...now, values: now.values.filter((value) => !before.has(JSON.stringify(value))) }, (key) => labelOf(key), options);
		return text ? [`${options?.plain ? "it" : partName(part)} ${text}`] : [];
	});
}
