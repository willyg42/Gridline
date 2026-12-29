// Restricting a column and lifting the restriction, each asked in a dialog.
// The rules are in column-layout.js and restricted-columns.js, the steps for
// undo in restriction-steps.js.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { filesHoldingText, otherUsesText, partName, schedulesNote, takeOutLabel } from "./restricted-columns.js";
import { pivotPlans } from "./pivot-put-back.js";
import { keptPivots, liftStep, restrictionHooks, restrictStep } from "./restriction-steps.js";
import { builtFromAcross, consequences, putBackInSchedules, stillWithout } from "./schedule-restricted.js";
import { noteSchedule } from "./change-log.js";
import { mayLift, noteRestricted } from "./hosted.js";
import { formulasReading, formulasReadingText } from "./restricted-formulas.js";
import { earlierFiles, noteLeftIn, openScheduledExports, restrictInSchedules, schedulesUsingColumns, takeOutOfSchedules, takenOut, tellRestrictions } from "./scheduled-exports.js";

export { restoreRestriction } from "./restriction-steps.js";

const labelOf = (key) => state.availableColumns.find((column) => column.key === key)?.label || key;
const and = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

function showList(list, lines) {
	list.replaceChildren(...lines.map((line) => {
		const item = document.createElement("li");
		item.textContent = line;
		return item;
	}));
	list.hidden = !lines.length;
}

// askToRestrict opens the dialog for restricting a column, or for lifting its
// restriction when it has one.
export function askToRestrict(key) {
	const lifting = Boolean(state.columnLayout.restricted?.includes(key));
	const label = labelOf(key);
	const dialog = elements.restrictColumnDialog;
	dialog.dataset.columnKey = key;
	dialog.dataset.lifting = String(lifting);
	elements.restrictColumnTitle.textContent = lifting ? `Lift the restriction on ${label}?` : `Restrict ${label}?`;
	elements.restrictColumnText.textContent = lifting
		? `${label} will be offered again in pivot fields, filters and search on every sheet of this table, and can be shown from the Columns panel.`
		: `${label} will be hidden on every sheet of this table and left out of pivot fields, filters, search, formula suggestions and exports until the restriction is lifted. Calculated columns built from it keep working, and say so.`;
	const plans = pivotPlans(key, { lifting });
	showList(elements.restrictPivots, plans);
	elements.restrictPivotsNote.hidden = lifting || !plans.length;
	elements.restrictPivotsNote.textContent = "Undo, or lifting the restriction, puts a pivot back unless it was changed since.";
	showList(elements.restrictFormulas, lifting ? [] : formulasReadingText(formulasReading(state.source, key)));
	elements.restrictFiles.hidden = true;
	elements.confirmRestrictColumn.textContent = lifting ? "Lift restriction" : "Restrict column";
	elements.restrictSchedules.hidden = true;
	pendingSchedules = null;
	dialog.showModal();
	if (lifting) return;
	findSchedules(key, label);
	findFiles(key, label);
}

// findFiles says in the dialog which files schedules already wrote hold the
// column: a restriction does not reach them.
async function findFiles(key, label) {
	const source = state.source;
	const text = filesHoldingText(await earlierFiles(source, keysRestricting(source, key), [label, ...builtNames(source, key)]));
	const dialog = elements.restrictColumnDialog;
	if (!text || !dialog.open || dialog.dataset.columnKey !== key || dialog.dataset.lifting === "true" || state.source !== source) return;
	elements.restrictFiles.textContent = text;
	elements.restrictFiles.hidden = false;
}

// The saved schedules that would still use the column, read when the dialog
// opens: { sending, others }, null until read (or when lifting). `others` says
// how schedules use it besides sending it.
let pendingSchedules = null;

// stillSending says which schedules send the column, as a sentence of its own.
function stillSending(label, parts) {
	const note = schedulesNote(label, parts).replace(`Restricted ${label}, but `, "");
	return `${note.charAt(0).toUpperCase()}${note.slice(1)}`;
}

// builtNames are the calculated columns worked out from one column, on any
// sheet; keysRestricting are the column and those. Columns built from another
// restricted column were decided on when that was restricted.
const builtNames = (source, key) => builtFromAcross(source, key).map((column) => column.label || column.name || column.key);
const keysRestricting = (source, key) => [key, ...builtFromAcross(source, key).map((column) => column.key)];

async function schedulesFor(source, key, label) {
	const parts = await schedulesUsingColumns(source, keysRestricting(source, key));
	const built = builtFromAcross(source, key).map((column) => ({ key: column.key, label: column.label || column.name || column.key }));
	return { sending: parts.filter((part) => part.uses.shown), others: otherUsesText(parts, source, [{ key, label }, ...built]) };
}

// findSchedules says in the dialog which scheduled exports use the column, as
// a restriction does not change what a saved schedule sends, offers to take
// it out of those that send it (on by default), and names what goes with it.
async function findSchedules(key, label) {
	const source = state.source;
	const found = await schedulesFor(source, key, label);
	const dialog = elements.restrictColumnDialog;
	if (!dialog.open || dialog.dataset.columnKey !== key || state.source !== source) return;
	pendingSchedules = found;
	const { sending: parts, others } = found;
	if (!parts.length && !others) return;
	const keys = keysRestricting(source, key);
	const sortKey = parts.flatMap(({ request }) => [request.sort, ...(request.thenBy || []).map((each) => each.column)]).find((each) => keys.includes(each));
	const sortedBy = sortKey ? labelOf(sortKey) : "";
	const sends = parts.length ? `${stillSending(label, parts)}: a saved schedule keeps the columns it was made with.${sortedBy ? ` Its sort by ${sortedBy} goes with it.` : ""}` : "";
	elements.restrictSchedulesText.textContent = [sends, others].filter(Boolean).join(" ");
	const effects = consequences(parts.map((part) => ({ part, request: takenOut(part, source, keys) })), { future: true }).map((text) => `${text}.`);
	showList(elements.restrictSchedulesEffect, effects);
	elements.restrictSchedulesTakeOut.hidden = !parts.length;
	elements.restrictSchedulesCheck.checked = true;
	const names = [...new Set(parts.map((part) => part.schedule.name))];
	if (parts.length) elements.restrictSchedulesLabel.textContent = takeOutLabel(names, builtNames(source, key));
	elements.restrictSchedules.hidden = false;
}

const tell = (source, change) => tellRestrictions(source, change).catch(() => {});

// takeOut takes a restricted column out of the schedules, remembers what they
// sent for an undo to offer, and tells the server once that is done: a part it
// left does not count as keeping it.
function takeOut(restriction, parts, say) {
	const { source, key, label } = restriction;
	const taking = takeOutOfSchedules(parts, source, keysRestricting(source, key), label, say, builtNames(source, key));
	restriction.schedules = taking;
	return taking.then(() => tell(source, { restrict: [key] }));
}

async function confirmRestriction() {
	const dialog = elements.restrictColumnDialog;
	const key = dialog.dataset.columnKey;
	const lifting = dialog.dataset.lifting === "true";
	const schedules = pendingSchedules;
	const chosen = elements.restrictSchedulesCheck.checked && !elements.restrictSchedulesTakeOut.hidden;
	dialog.close();
	const label = labelOf(key);
	if (lifting) {
		const source = state.source;
		const asked = mayLift(source, key);
		// On another table by the time it is logged, the restriction stays.
		if (asked && (!(await asked) || state.source !== source)) return;
		const { restriction, pivots } = liftStep(key, label);
		tell(state.source, { lift: [key] });
		const said = `${label} is no longer restricted; it stays hidden until you show it.${backText(pivots)}${keptPivots(pivots)}`;
		actions.showToast(said.endsWith("show it.") ? said.slice(0, -1) : said);
		sayStillWithout(restriction, said);
		return;
	}
	const done = restrictStep(key, label);
	if (!done) {
		actions.showToast("At least one column must remain visible");
		return;
	}
	afterRestricting(done, schedules, chosen);
}

// changedText says what the pivots became, but for what said tells already of
// the same change in a schedule.
const changedText = (pivots, said = "") => pivots.filter((each) => !each.stuck && !said.includes(` ${each.text}.`)).map((each) => ` The pivot on ${each.sheet.name} ${each.text}.`).join("");
function backText(pivots) {
	const names = pivots.filter((each) => !each.changed).map((each) => each.sheet.name);
	return names.length ? ` The pivot on ${and(names)} is as it was before.` : "";
}

function afterRestricting({ restriction, pivots }, schedules, chosen) {
	const { source, key, label } = restriction;
	noteRestricted(source, key);
	const say = (text, action) => actions.showToast(`${text}${changedText(pivots, text)}${schedules?.others ? ` ${schedules.others}` : ""}`, action);
	const sending = schedules?.sending || [];
	if (sending.length && chosen) {
		takeOut(restriction, sending, say);
		return;
	}
	tell(source, { restrict: [key] });
	if (sending.length) {
		noteLeftIn(sending, label, source);
		say(`Restricted ${label}. ${stillSending(label, sending)}.`, { label: "Scheduled exports", run: () => openScheduledExports() });
		return;
	}
	const more = changedText(pivots) || schedules?.others;
	say(`Restricted ${label}${more ? "." : ""}`);
	if (!schedules) restrictInSchedules(source, keysRestricting(source, key), label, say, builtNames(source, key), (parts) => takeOut(restriction, parts, say));
}

// sayStillWithout says, once the restriction is gone, which schedules still
// leave the column out, and offers to put it back: no schedule begins to send
// it by itself.
async function sayStillWithout(restriction, said) {
	const { source, label } = restriction;
	const taken = await restriction.schedules?.catch?.(() => []);
	const left = await stillWithout(taken);
	if (!left.length) return;
	const names = [...new Set(left.map(({ part }) => partName(part)))];
	actions.showToast(`${said} ${and(names)} still ${names.length === 1 ? "leaves" : "leave"} ${label} out.`, {
		label: "Put it back",
		run: async () => {
			const { back, left: kept } = await putBackInSchedules(left);
			if (back.length) noteSchedule(`Put ${label} back in the schedule${back.length === 1 ? "" : "s"} ${back.join(", ")}`, null, source);
			actions.showToast([back.length ? `${and(back)} ${back.length === 1 ? "sends" : "send"} ${label} again, from the next run.` : "", kept.length ? `${and(kept)} could not be put back: changed since, or it would send a restricted column.` : ""].filter(Boolean).join(" "));
		},
	});
}

// afterStep is the rest of an undo or a redo: the server is told, and the
// message says what the schedules do.
async function afterStep({ restriction, on, redone, label: step, pivots }) {
	const { source, key, label } = restriction;
	const done = `${step} ${redone ? "redone" : "undone"}.`;
	if (!on) {
		tell(source, { lift: [key] });
		const said = `${done}${keptPivots(pivots)}`;
		if (said !== done) actions.showToast(said);
		await sayStillWithout(restriction, said);
		return;
	}
	noteRestricted(source, key, redone ? "redo" : "undo");
	const say = (text, action) => actions.showToast(`${text}${changedText(pivots)}`, action);
	if (changedText(pivots)) say(done);
	const { sending } = await schedulesFor(source, key, label);
	const chose = Boolean(restriction.schedules);
	if (sending.length && chose && redone) {
		await takeOut(restriction, sending, say);
		return;
	}
	await tell(source, { restrict: [key] });
	if (!sending.length) return;
	noteLeftIn(sending, label, source);
	say(`${done} ${stillSending(label, sending)}.`, { label: "Take it out", run: () => takeOut(restriction, sending, say) });
}

export function registerRestrictColumnEvents() {
	restrictionHooks.after = afterStep;
	restrictionHooks.mayLift = mayLift;
	elements.cancelRestrictColumn.addEventListener("click", () => elements.restrictColumnDialog.close());
	elements.confirmRestrictColumn.addEventListener("click", confirmRestriction);
	for (const [button, answer] of [[elements.keepOutCancel, ""], [elements.keepOutSend, "send"], [elements.keepOutConfirm, "out"]]) {
		button?.addEventListener("click", () => {
			elements.keepOutDialog.returnValue = answer;
			elements.keepOutDialog.close(answer);
		});
	}
}
