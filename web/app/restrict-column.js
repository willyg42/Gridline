// Restricting a column and lifting the restriction, each asked in a dialog.
// The rules are in column-layout.js and restricted-columns.js, the steps for
// undo in restriction-steps.js.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { otherUsesText, partName, takeOutLabel, filesHoldingText } from "./restricted-columns.js";
import { pivotPlans } from "./pivot-put-back.js";
import { keptPivots, liftStep, restrictionHooks, restrictStep } from "./restriction-steps.js";
import { builtFromAcross, consequences } from "./schedule-restricted.js";
import { emptied, backText as sentAgainText, holdLabel, partsWithout, putBack, sendingText, sentAcross, stillOutText } from "./schedule-left-out.js";
import { noteSchedule } from "./change-log.js";
import { askedAboutPuttingBack } from "./schedule-views.js";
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
	showList(elements.restrictFormulas, lifting ? [] : [
		...formulasReadingText(formulasReading(state.source, key)),
		...builtFromAcross(state.source, key).flatMap((column) => formulasReadingText(formulasReading(state.source, column.key), column.label || column.name || column.key)),
	]);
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
	const text = filesHoldingText(await earlierFiles(source, keysRestricting(source, key), keysRestricting(source, key).map(namesFor(source, key, label))));
	const dialog = elements.restrictColumnDialog;
	if (!text || !dialog.open || dialog.dataset.columnKey !== key || dialog.dataset.lifting === "true" || state.source !== source) return;
	elements.restrictFiles.textContent = text;
	elements.restrictFiles.hidden = false;
}

// The saved schedules that would still use the column, read when the dialog
// opens: { sending, others }, null until read (or when lifting). `others` says
// how schedules use it besides sending it.
let pendingSchedules = null;

// keysRestricting are a column and the calculated columns worked out from it on
// any sheet, and namesFor names them. Columns built from another restricted
// column were decided on when that was restricted.
const namesFor = (source, key, label) => {
	const names = new Map([...builtFromAcross(source, key).map((column) => [column.key, column.label || column.name || column.key]), [key, label]]);
	return (each) => names.get(each) || each;
};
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
	const nameOf = namesFor(source, key, label);
	const sends = parts.length ? `${sendingText(parts, source, keys, nameOf)}: a saved schedule keeps the columns it was made with.${sortedBy ? ` Its sort by ${sortedBy} goes with it.` : ""}` : "";
	elements.restrictSchedulesText.textContent = [sends, others].filter(Boolean).join(" ");
	// A part little is left of is offered to be held back whole, in a line of its own.
	const empties = emptied(parts, (part) => takenOut(part, source, keys));
	const effects = consequences(parts.filter((part) => !empties.some((each) => each.part === part)).map((part) => ({ part, request: takenOut(part, source, keys) })), { future: true }).map((text) => `${text}.`);
	showList(elements.restrictSchedulesEffect, effects);
	elements.restrictSchedulesTakeOut.hidden = !parts.length;
	elements.restrictSchedulesCheck.checked = true;
	elements.restrictSchedulesHoldCheck.disabled = false;
	const names = [...new Set(parts.map((part) => part.schedule.name))];
	const held = sentAcross(parts, source, keys);
	if (parts.length) elements.restrictSchedulesLabel.textContent = takeOutLabel(names, held.filter((each) => each !== key).map(nameOf), held.includes(key) ? "" : label);
	elements.restrictSchedulesHoldLabel.textContent = holdLabel(empties);
	elements.restrictSchedulesHold.hidden = !empties.length;
	elements.restrictSchedulesHoldCheck.checked = true;
	elements.restrictSchedules.hidden = false;
}

const tell = (source, change) => tellRestrictions(source, change).catch(() => {});

// takeOut takes a restricted column out of the schedules, and tells the server
// once that is done: a part it left does not count as keeping it. `hold` holds
// back the parts nothing useful is left of; a redo does as was done before.
function takeOut(restriction, parts, say, hold = restriction.hold ?? true) {
	const { source, key, label } = restriction;
	Object.assign(restriction, { schedules: true, hold });
	return takeOutOfSchedules(parts, source, keysRestricting(source, key), namesFor(source, key, label), say, { hold }).then(() => tell(source, { restrict: [key] }));
}

async function confirmRestriction() {
	const dialog = elements.restrictColumnDialog;
	const key = dialog.dataset.columnKey;
	const lifting = dialog.dataset.lifting === "true";
	const schedules = pendingSchedules;
	const chosen = elements.restrictSchedulesCheck.checked && !elements.restrictSchedulesTakeOut.hidden;
	const hold = elements.restrictSchedulesHoldCheck.checked;
	dialog.close();
	const label = labelOf(key);
	if (lifting) {
		const source = state.source;
		const asked = mayLift(source, key);
		// On another table by the time it is logged, the restriction stays.
		if (asked && (!(await asked) || state.source !== source)) return;
		const { restriction, pivots } = liftStep(key, label);
		const told = tell(state.source, { lift: [key] });
		const said = `${label} is no longer restricted; it stays hidden until you show it.${backText(pivots)}${keptPivots(pivots)}`;
		actions.showToast(said.endsWith("show it.") ? said.slice(0, -1) : said);
		told.then(() => sayStillWithout(restriction, said));
		return;
	}
	const done = restrictStep(key, label);
	if (!done) {
		actions.showToast("At least one column must remain visible");
		return;
	}
	afterRestricting(done, schedules, chosen, hold);
}

// changedText says what the pivots became, but for what said tells already of
// the same change in a schedule.
const changedText = (pivots, said = "") => pivots.filter((each) => !each.stuck && !said.includes(` ${each.text}.`)).map((each) => ` The pivot on ${each.sheet.name} ${each.text}.`).join("");
function backText(pivots) {
	const names = pivots.filter((each) => !each.changed).map((each) => each.sheet.name);
	return names.length ? ` The pivot on ${and(names)} is as it was before.` : "";
}

function afterRestricting({ restriction, pivots }, schedules, chosen, hold) {
	const { source, key, label } = restriction;
	noteRestricted(source, key);
	const say = (text, action) => actions.showToast(`${text}${changedText(pivots, text)}${schedules?.others ? ` ${schedules.others}` : ""}`, action);
	const sending = schedules?.sending || [];
	const nameOf = namesFor(source, key, label);
	if (sending.length && chosen) {
		takeOut(restriction, sending, say, hold);
		return;
	}
	tell(source, { restrict: [key] });
	if (sending.length) {
		noteLeftIn(sending, label, source);
		say(`Restricted ${label}. ${sendingText(sending, source, keysRestricting(source, key), nameOf)}.`, { label: "Scheduled exports", run: () => openScheduledExports() });
		return;
	}
	const more = changedText(pivots) || schedules?.others;
	say(`Restricted ${label}${more ? "." : ""}`);
	if (!schedules) restrictInSchedules(source, keysRestricting(source, key), nameOf, say, (parts) => takeOut(restriction, parts, say));
}

// sayStillWithout says, once the restriction is gone, which schedules still
// leave the column out, however long ago it was taken out of them, and offers
// to put it back: no schedule begins to send it by itself.
async function sayStillWithout(restriction, said) {
	const { source, key, label } = restriction;
	const keys = keysRestricting(source, key);
	const nameOf = namesFor(source, key, label);
	const parts = await partsWithout(source, key).catch(() => []);
	if (!parts.length) return;
	actions.showToast(`${said} ${stillOutText(parts, source, keys, nameOf)}`, {
		label: "Put it back",
		run: async () => {
			// Read again: one changed since, or put back from its card, is left as it is.
			const lacking = await partsWithout(source, key);
			if (!await askedAboutPuttingBack(lacking, [label])) return;
			const { back, left } = await putBack(lacking, source, key, builtFromAcross, labelOf);
			const done = sentAgainText(back, source, keys, nameOf);
			if (back.length) noteSchedule(`Put back in the schedule${back.length === 1 ? "" : "s"}: ${done.replace(" again, from the next run.", "")}`, null, source);
			actions.showToast([done, left.length ? `${and(left.map(partName))} could not be put back: it would send a column that is still restricted.` : "", back.length || left.length ? "" : "Nothing was left to put back."].filter(Boolean).join(" "));
		},
	});
}

// afterStep is the rest of an undo or a redo: the server is told, and the
// message says what the schedules do.
async function afterStep({ restriction, on, redone, label: step, pivots }) {
	const { source, key, label } = restriction;
	const done = `${step} ${redone ? "redone" : "undone"}.`;
	if (!on) {
		const told = tell(source, { lift: [key] });
		const said = `${done}${keptPivots(pivots)}`;
		if (said !== done) actions.showToast(said);
		await told;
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
	say(`${done} ${sendingText(sending, source, keysRestricting(source, key), namesFor(source, key, label))}.`, { label: "Take it out", run: () => takeOut(restriction, sending, say) });
}

export function registerRestrictColumnEvents() {
	restrictionHooks.after = afterStep;
	restrictionHooks.mayLift = mayLift;
	elements.cancelRestrictColumn.addEventListener("click", () => elements.restrictColumnDialog.close());
	elements.confirmRestrictColumn.addEventListener("click", confirmRestriction);
	// Holding a sheet back goes with taking the column out.
	elements.restrictSchedulesCheck.addEventListener("change", () => { elements.restrictSchedulesHoldCheck.disabled = !elements.restrictSchedulesCheck.checked; });
	for (const [button, answer] of [[elements.keepOutCancel, ""], [elements.keepOutSend, "send"], [elements.keepOutConfirm, "out"]]) {
		button?.addEventListener("click", () => {
			elements.keepOutDialog.returnValue = answer;
			elements.keepOutDialog.close(answer);
		});
	}
}
