// What a restriction takes out of the scheduled exports, part by part (a
// schedule's own export, or a sheet of its pack), and how it comes back. The
// server keeps each part's export as it was (leftOut), so it can be put back
// after a reload and whichever sheet is showing. Pure but for putBack and
// partsWithout, which ask the server.
import { state } from "./state.js";
import { scopedFetch } from "./connection-scope.js";
import { definitionFingerprint } from "./scheduled-exports-model.js";
import { partName, requestUses, sharedRestrictions, withoutColumns } from "./restricted-columns.js";
import { mergedTakenOut, withoutPivotFields } from "./pivot-restricted.js";
import { listed, losesRows } from "./schedule-change-model.js";

const path = "/api/v1/export-schedules";
const sourceOf = (request) => request?.pivot?.source || request?.source || "";

// sentKeys are those of `keys`, columns of `source`, that a part really
// holds: written in its file, or what its rows are sorted by.
export const sentKeys = (request, source, keys) => keys.filter((key) => {
	const uses = requestUses(request, source, [key]);
	return uses.shown || uses.sorted;
});

// sentAcross are those any of the parts holds.
export const sentAcross = (parts, source, keys) => keys.filter((key) => parts.some((part) => sentKeys(part.request, source, [key]).length));

// sendingText says which schedules still send a column just restricted, and
// which send only columns built from it, by name: "The scheduled export Pack
// still sends Pay band, built from it".
export function sendingText(parts, source, keys, nameOf) {
	const own = new Map();
	for (const part of parts) {
		const held = sentKeys(part.request, source, keys);
		const before = own.get(part.schedule.name) || [];
		own.set(part.schedule.name, [...new Set([...before, ...held])]);
	}
	const itself = [...own].filter(([, held]) => held.includes(keys[0]) || !held.length).map(([name]) => name);
	const shown = itself.length > 6 ? [...itself.slice(0, 5), `${itself.length - 5} more`] : itself;
	const texts = itself.length ? [`The scheduled export${itself.length === 1 ? "" : "s"} ${listed(shown)} still send${itself.length === 1 ? "s" : ""} it`] : [];
	for (const [name, held] of own) if (!itself.includes(name)) texts.push(`${texts.length ? "" : "The scheduled export "}${name} still sends ${listed(held.map(nameOf))}, built from it`);
	return texts.join("; ");
}

// whatIsLeft is what taking the columns out of a part leaves: "" for a file
// still worth sending, "one row with no label" for a pivot that loses its only
// row field, or "nothing" when no column or field is left.
export function whatIsLeft(part, changed) {
	if (!changed) return "nothing";
	return losesRows(part.request, changed) ? "one row with no label" : "";
}

// emptied are the parts little or nothing would be left of: { part, left }.
export const emptied = (parts, takenOut) => parts.map((part) => ({ part, left: whatIsLeft(part, takenOut(part)) })).filter(({ left }) => left);

// pausedBy says whether holding back `parts` leaves a schedule with nothing.
function pausedBy(schedule, parts) {
	const gone = new Set(parts.filter((part) => part.schedule.id === schedule.id).map((part) => part.sheet));
	const held = (sheet, part) => gone.has(sheet) || Boolean(part?.leftOut?.whole);
	return held(null, schedule) && (schedule.sheets || []).every((sheet, index) => held(index, sheet));
}

// holdLabel is the Restrict dialog's second tick box, "" when it has none.
export function holdLabel(empties) {
	if (!empties.length) return "";
	const parts = empties.map(({ part }) => part);
	const names = [...new Set(parts.map((part) => (pausedBy(part.schedule, parts) ? `pause ${part.schedule.name}` : `leave the sheet ${part.name} out of ${part.schedule.name}`)))];
	const said = listed(names);
	const left = [...new Set(empties.map((each) => each.left))];
	const why = left.length > 1 ? "nothing useful would be left" : left[0] === "nothing" ? "nothing would be left to send" : `${empties.length === 1 ? "it" : "each"} would be ${left[0]}`;
	return `${said.charAt(0).toUpperCase()}${said.slice(1)} until the restriction is lifted and you put it back, as ${why}`;
}

// heldText says it afterwards: "Paused Pay bands until the restriction is
// lifted and you put it back": no schedule begins to send a column by itself.
export function heldText(parts) {
	const names = [...new Set(parts.map((part) => (pausedBy(part.schedule, parts) ? `paused ${part.schedule.name}` : `left the sheet ${part.name} out of ${part.schedule.name}`)))];
	const said = listed(names);
	return said ? `${said.charAt(0).toUpperCase()}${said.slice(1)} until the restriction is lifted and you put ${parts.length === 1 ? "it" : "them"} back.` : "";
}

// tookText says which columns went from which schedules, each named only
// where it was: "Took Pay band out of MoM pack, from its next run".
export function tookText(done, source, keys, nameOf) {
	const by = new Map();
	for (const { part } of done) {
		const names = listed(sentKeys(part.request, source, keys).map(nameOf));
		by.set(names, [...(by.get(names) || []), partName(part)]);
	}
	const texts = [...by].map(([names, parts]) => `${names} out of ${listed([...new Set(parts)])}`);
	return texts.length ? `Took ${texts.join("; ")}, from ${done.length === 1 ? "its" : "their"} next run.` : "";
}

// knownTakenOut is what an export says a restriction took out, once it is a
// schedule's: only what the part sent before (`scheduled`, null for a new
// one). A file never held the rest, and would name a sensitive column to
// people who never had it.
export function knownTakenOut(definition, scheduled = null) {
	const { takenOut, ...rest } = definition;
	const before = scheduled?.takenOut;
	if (!takenOut || !scheduled) return before ? { ...rest, takenOut: before } : rest;
	const measures = [...(scheduled.pivot?.measures || []), ...(scheduled.pivotOptions?.compare?.measures || [])];
	const fields = [...(scheduled.columns || []), ...(scheduled.pivot?.rows || []), ...(scheduled.pivot?.columns || [])];
	const values = (takenOut.values || []).filter((value) => measures.some((measure) => measure.function === value.function && (measure.column || "") === (value.column || "")));
	const columns = (takenOut.columns || []).filter((key) => fields.includes(key));
	const ordered = Boolean(scheduled.sort || scheduled.pivot?.rowRule || scheduled.pivotOptions?.layout?.order);
	const known = { ...takenOut, values, columns, order: ordered ? takenOut.order || "" : "", instead: Boolean(takenOut.instead && values.length) };
	const merged = mergedTakenOut(before, values.length || columns.length || known.order ? known : null);
	return merged ? { ...rest, takenOut: merged } : rest;
}

const partsOf = (schedule) => [{ schedule, sheet: null, name: schedule.sheet || schedule.name, request: schedule.request, leftOut: schedule.leftOut }, ...(schedule.sheets || []).map((sheet, index) => ({ schedule, sheet: index, name: sheet.name, request: sheet.request, leftOut: sheet.leftOut }))].filter((part) => part.leftOut?.columns?.length);

// restrictedIn says whether a column of a table is restricted, as the export
// a part goes back to knows it: the server is told of every restriction made
// or lifted.
function restrictedIn(request, { source, column }) {
	const own = sourceOf(request).toLowerCase() === source.toLowerCase();
	return ((own ? request.restrictedColumns : request.restrictedCompared) || []).includes(column);
}

// leftOutParts are the parts of a schedule a restriction took something out
// of: { part, lifted, still }, the columns no longer restricted and the others.
export const leftOutParts = (schedule) => partsOf(schedule).map((part) => ({
	part,
	lifted: part.leftOut.columns.filter((column) => !restrictedIn(part.leftOut.request, column)),
	still: part.leftOut.columns.filter((column) => restrictedIn(part.leftOut.request, column)),
}));

// leftOutLines say it on a schedule's card: { text, part, column }, `column`
// being one that can be put back, or null. `nameOf` names a table's column.
export function leftOutLines(schedule, nameOf) {
	return leftOutParts(schedule).flatMap(({ part, lifted, still }) => {
		const its = part.sheet === null && !schedule.sheets?.length ? "" : part.sheet === null ? "its first sheet" : `its sheet ${part.name}`;
		const names = (columns) => listed(columns.map(({ source, column }) => nameOf(column, source)));
		const lines = lifted.map((column) => ({ part, column, text: `${names([column])} is no longer restricted, but ${its || "this schedule"} ${part.leftOut.whole ? (its ? "is still left out" : "is still paused") : "still leaves it out"}.` }));
		if (part.leftOut.whole && still.length) lines.unshift({ part, column: null, text: its ? `${its.charAt(0).toUpperCase()}${its.slice(1)} is left out while ${names(still)} ${still.length === 1 ? "is" : "are"} restricted.` : `Paused while ${names(still)} ${still.length === 1 ? "is" : "are"} restricted: nothing useful would be left to send.` });
		return lines;
	});
}

// isPaused says that every part of a schedule is held back.
export const isPaused = (schedule) => Boolean(schedule.leftOut?.whole && (schedule.sheets || []).every((sheet) => sheet.leftOut?.whole));

// namedIn names a column as an export does, which has its calculated columns'
// names, or as `nameOf` does.
export const namedIn = (request, nameOf) => (key, source) => [...(request?.calculatedColumns || []), ...(request?.pivot?.calculatedColumns || [])].find((column) => column.key === key)?.name || nameOf(key, source);

// partsWithout are the parts that still leave out a column of `source`.
export async function partsWithout(source, column) {
	const response = await scopedFetch(path).catch(() => null);
	const schedules = response?.ok ? (await response.json()).schedules || [] : [];
	return schedules.flatMap(partsOf).filter((part) => part.leftOut.columns.some((each) => each.column === column && each.source.toLowerCase() === source.toLowerCase()));
}

// withoutKeys is an export without columns of `source`, keys[0] restricted
// and the others built from it; null when nothing would be left of it.
export const withoutKeys = (request, source, keys, labelOf) => (request.pivot ? withoutPivotFields(request, source, keys, labelOf) : withoutColumns(request, keys));

// missingNames names what a part would send again.
const missingNames = (part, source, keys, nameOf) => sentKeys(part.leftOut.request, source, keys).filter((key) => part.leftOut.whole || !sentKeys(part.request, source, [key]).length).map(nameOf);

// byMissing groups parts, named by `called`, by the columns each lacks, so
// none is said to lack one it never sent: [["Txn book"], "Transactions"].
function byMissing(parts, source, keys, nameOf, called) {
	const each = new Map();
	for (const part of parts) {
		const name = called(part);
		each.set(name, new Set([...(each.get(name) || []), ...missingNames(part, source, keys, nameOf)]));
	}
	const groups = new Map();
	for (const [name, missing] of each) {
		const columns = listed([...missing]) || nameOf(keys[0]);
		groups.set(columns, [...(groups.get(columns) || []), name]);
	}
	return [...groups].map(([columns, names]) => [names, columns]);
}

// stillOutText says what schedules go on leaving out once the restriction on
// keys[0] is gone: "Txn book still leaves Transactions out".
export function stillOutText(parts, source, keys, nameOf) {
	return `${byMissing(parts, source, keys, nameOf, (part) => part.schedule.name).map(([names, columns]) => `${listed(names)} still ${names.length === 1 ? "leaves" : "leave"} ${columns} out`).join("; ")}.`;
}

// backText says what was put back: "Txn book sends Transactions again".
export function backText(parts, source, keys, nameOf) {
	return parts.length ? `${byMissing(parts, source, keys, nameOf, partName).map(([names, columns]) => `${listed(names)} ${names.length === 1 ? "sends" : "send"} ${columns}`).join("; ")} again, from the next run.` : "";
}

// putBack has parts send a column again as they did before it was restricted,
// but never one restricted still: what they do not send now of those stays
// out. It resolves to those put back and the others.
export async function putBack(parts, source, column, builtFrom, labelOf) {
	const back = [];
	const left = [];
	for (const part of parts) {
		const { leftOut } = part;
		const compared = leftOut.request.pivotOptions?.compare?.source;
		let next = leftOut.request;
		for (const table of new Set([sourceOf(next), compared].filter(Boolean))) {
			const own = table === sourceOf(leftOut.request);
			const restricted = new Set([...sharedRestrictions(state.worksheets, table), ...((own ? leftOut.request.restrictedColumns : leftOut.request.restrictedCompared) || [])]);
			for (const key of restricted) {
				const keys = [key, ...builtFrom(table, key).map((each) => each.key)];
				const out = next ? sentKeys(next, table, keys).filter((each) => leftOut.whole || !sentKeys(part.request, table, [each]).length) : [];
				if (out.length) next = withoutKeys(next, table, [key, ...out.filter((each) => each !== key)], labelOf);
			}
		}
		const whole = Boolean(leftOut.whole && whatIsLeft({ request: leftOut.request }, next));
		if (!next && !whole) {
			left.push(part);
			continue;
		}
		const sent = next || leftOut.request;
		const fingerprint = sent === leftOut.request ? leftOut.fingerprint || "" : await definitionFingerprint({ ...sent, format: part.sheet === null ? sent.format : "xlsx" });
		const response = await scopedFetch(`${path}/${encodeURIComponent(part.schedule.id)}/request`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ export: sent, fingerprint, putBack: { source, column }, ...(whole ? { whole } : {}), ...(part.sheet === null ? {} : { sheet: part.sheet }) }) }).catch(() => null);
		(response?.ok && !whole ? back : left).push(part);
	}
	return { back, left };
}
