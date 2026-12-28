// Schedules and the restricted columns: what a restriction made different is
// no change of the person's, nothing restricted (or worked out from it) goes
// into a schedule without a question, and undoing a restriction changes no
// schedule by itself. The rules of what goes from an export are in
// restricted-columns.js and pivot-restricted.js; this asks and sends.
import { state } from "./state.js";
import { elements } from "./elements.js";
import { scopedFetch } from "./connection-scope.js";
import { nextClose } from "./dialog-close.js";
import { dimensionLabel, splitDimension } from "./field-keys.js";
import { derivedFromRestricted, partName, requestUses, restrictedFormulaNote, restrictedKeys, restrictedReached, schedulesSending, sharedRestrictions, withoutColumns } from "./restricted-columns.js";
import { mergedTakenOut, takenOutText, withoutPivotFields } from "./pivot-restricted.js";
import { restrictedExposure } from "./formula-exposure.js";
import { viewDifferences } from "./scheduled-exports-model.js";
import { restrictionsFor, takenOutForFile } from "./pivot-put-back.js";
import { activeConnectedTable } from "./workbook-access.js";

const path = "/api/v1/export-schedules";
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
// { definition, out, kept } (the names left out, or sent all the same), or
// null when it is cancelled.
export async function askedAboutRestricted(definition, name, scheduled = null) {
	const nothing = { definition, out: [], kept: [] };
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
	elements.keepOutEffect.textContent = without ? (becomes ? `Left out, the file ${becomes}.` : "") : "Without it nothing would be left to send.";
	elements.keepOutEffect.hidden = !elements.keepOutEffect.textContent;
	elements.keepOutConfirm.hidden = !without;
	elements.keepOutConfirm.textContent = `Leave ${it} out`;
	elements.keepOutSend.textContent = `Send ${it} too`;
	dialog.returnValue = "";
	const closed = nextClose(dialog);
	dialog.showModal();
	(without ? elements.keepOutConfirm : elements.keepOutCancel).focus?.();
	await closed;
	if (dialog.returnValue === "out" && without) return { definition: without, out: names, kept: [] };
	return dialog.returnValue === "send" ? { ...nothing, kept: names } : null;
}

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
export function takenOutLines(schedule, columnName) {
	return (schedule.restricted || []).filter((part) => part.takenOut).map((part) => {
		const request = part.sheet ? (schedule.sheets || []).find((sheet) => sheet.name === part.sheet)?.request : schedule.request;
		const source = sourceOf(request);
		const calculated = [...(request?.calculatedColumns || []), ...(request?.pivot?.calculatedColumns || [])];
		const named = (key) => calculated.find((column) => column.key === key)?.name || columnName(key, source);
		const text = takenOutText(part.takenOut, named);
		return part.sheet ? `Because of a restriction, its sheet ${part.sheet} ${text}.` : `Because of a restriction, it ${text}.`;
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

async function schedulesNow() {
	const response = await scopedFetch(path);
	if (!response.ok) throw new Error("the scheduled exports could not be read");
	return (await response.json()).schedules || [];
}

// stillWithout are those of the parts changed by a restriction (`taken`, each
// { part, request, fingerprint }) that are still as it left them. After an
// undo they go on leaving the column out: the message says so.
export async function stillWithout(taken) {
	if (!taken?.length) return [];
	const schedules = await schedulesNow().catch(() => []);
	return taken.filter(({ part, fingerprint }) => {
		const schedule = schedules.find((each) => each.id === part.schedule.id);
		const now = part.sheet === null ? schedule : schedule?.sheets?.[part.sheet];
		return now && fingerprint && now.fingerprint === fingerprint;
	});
}

// putBackInSchedules sends them again as they were before the restriction,
// once asked: never one changed since, nor one that would send a column
// restricted now. It gives the names of those put back and of the others.
export async function putBackInSchedules(taken) {
	const back = [];
	const left = [];
	const still = await stillWithout(taken);
	for (const each of taken) {
		const { part } = each;
		const source = sourceOf(part.request);
		const restricted = [...sharedRestrictions(state.worksheets, source)];
		const keys = [...restricted, ...restricted.flatMap((key) => builtFromAcross(source, key).map((column) => column.key))];
		const compared = part.request.pivotOptions?.compare?.source;
		const held = schedulesSending([{ request: part.request }], source, keys).length || (compared && schedulesSending([{ request: part.request }], compared, [...sharedRestrictions(state.worksheets, compared)]).length);
		if (!still.includes(each) || held) {
			left.push(partName(part));
			continue;
		}
		const fingerprint = (part.sheet === null ? part.schedule : part.schedule.sheets?.[part.sheet])?.fingerprint || "";
		const response = await scopedFetch(`${path}/${encodeURIComponent(part.schedule.id)}/request`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ export: part.request, fingerprint, ...(part.sheet === null ? {} : { sheet: part.sheet }) }) }).catch(() => null);
		(response?.ok ? back : left).push(partName(part));
	}
	return { back, left };
}
