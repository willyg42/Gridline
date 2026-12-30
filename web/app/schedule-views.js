// Which saved view a schedule was made from, on its card, and the question
// before another view or pivot takes the place of the one it sends. A schedule
// of a saved view is compared with that view, not with what is on screen:
// looking at another view of the sheet is no change. The words are in
// schedule-change-model.js.
import { state } from "./state.js";
import { elements } from "./elements.js";
import { number } from "./format.js";
import { addedLines } from "./schedule-add-model.js";
import { nextClose } from "./dialog-close.js";
import { dimensionLabel, splitDimension } from "./field-keys.js";
import { activeConnectedTable } from "./workbook-access.js";
import { madeFor, shownView, viewsOf } from "./saved-views.js";
import { printedView, withColumnsAdded } from "./saved-views-model.js";
import { savedViewDefinition } from "./export.js";
import { definitionFingerprint, pausedAlikeLines } from "./scheduled-exports-model.js";
import { differencesSince, restrictedNow } from "./schedule-restricted.js";
import { changedFormulas, listed, replacementChanges, replacementHistory, replacementLines, viewStanding } from "./schedule-change-model.js";
import { partName } from "./restricted-columns.js";

const printOf = (definition) => definitionFingerprint(printedView(definition));
const labelOf = (key) => dimensionLabel(state.availableColumns, key);

// originView is what a schedule keeps of a saved view: its id, its name and a
// fingerprint of it as it is now; undefined for none (a pivot, or rows that no
// view saved).
export async function originView(view) {
	const print = view ? await printOf(view.definition) : "";
	return print ? { id: view.id, name: view.name, print } : undefined;
}
export const viewShowing = (pivotShowing) => (pivotShowing ? null : shownView());

const partsOf = (schedule) => [{ ...schedule, sheet: null, name: schedule.sheet || schedule.name, format: schedule.request?.format }, ...(schedule.sheets || []).map((sheet, index) => ({ ...sheet, sheet: index, format: "xlsx" }))];

// scheduleViews works out, for each part of a schedule made from a saved view,
// how that view stands now: { sheet, name, format, made, status, view, on,
// definition, differences, formulas, unsaved }. `on` is the worksheet it is on,
// `definition` what the view would send now, when its sheet is the one open, and
// `unsaved` the columns made since that the sheet shows and the view does not.
export async function scheduleViews(schedule) {
	const found = [];
	for (const part of partsOf(schedule)) {
		if (!part.view || part.leftOut?.whole) continue;
		const standing = await viewStanding(part, state.worksheets, viewsOf, printOf);
		const open = Boolean(state.page) && standing.sheet?.id === state.activeWorksheetId;
		const definition = open && standing.view && standing.table === activeConnectedTable() ? savedViewDefinition(standing.view.definition, part.format) : null;
		const differences = definition && standing.status === "changed" ? differencesSince(part.request, definition, labelOf) : null;
		const status = differences && !differences.length ? "same" : standing.status;
		found.push({ sheet: part.sheet, name: part.name, format: part.format, request: part.request, made: part.view.name, status, view: standing.view, on: standing.sheet?.name || "", open, definition, differences: differences || [], formulas: status === "same" ? changedFormulas(part.request, definition) : [], unsaved: definition ? madeFor(standing.view) : [] });
	}
	return found;
}

// viewLine says it on the schedule's card: { text, use, changed }. `use` says
// what its button would send: "saved" (the view as saved now), "columns" (the
// view with the columns made since put into it), "shown" (what is on screen,
// for a view that is gone) or "".
export function viewLine(part, schedule, pivotShowing) {
	const its = part.sheet === null ? "" : `Its sheet ${part.name}: `;
	const name = part.view?.name || part.made;
	const from = `${its}${its ? "made" : "Made"} from the view ${name}`;
	if (part.status === "deleted") return { changed: true, use: part.open && !pivotShowing ? "shown" : "", text: `${from}, which has been deleted since; runs still send it as it was.` };
	if (part.status === "changed") {
		const named = part.differences.length ? ` (${part.differences.join("; ")})` : "";
		const where = part.definition || !part.on ? "" : ` Open the sheet ${part.on} to use it as it is now.`;
		return { changed: true, use: part.definition ? "saved" : "", text: `${its}${its ? "the" : "The"} view ${name} has changed since ${schedule.name} was scheduled${named}; runs still send it as it was then.${where}` };
	}
	if (part.formulas.length) return { changed: true, use: "saved", text: `${from}. The formula of ${listed(part.formulas)} has changed since; runs still use the earlier one.` };
	if (part.unsaved?.length && !pivotShowing) {
		const [is, it, runs] = part.unsaved.length === 1 ? ["is", "it", "do not send it"] : ["are", "them", "do not send them"];
		return { changed: true, use: "columns", text: `${from}. This sheet now also shows ${listed(part.unsaved.map(labelOf))}, which ${is} not in that view: runs ${runs} until you add ${it}.` };
	}
	return { changed: false, use: "", text: `${from}.` };
}

// withUnsaved is such a part with those columns put into its view.
export function withUnsaved(part) {
	const definition = withColumnsAdded(part.view.definition, part.unsaved);
	return { ...part, view: { ...part.view, definition }, definition: savedViewDefinition(definition, part.format), columnsAdded: part.unsaved.map(labelOf) };
}

// askedAboutReplacing asks before `after` takes the place of `before`, the
// export `name` sends now, and says what changes in plain words. It resolves
// to the change's words for the history, or null when it is cancelled.
// `renamed` is the name a schedule nobody named takes with it.
export async function askedAboutReplacing(name, before, after, renamed = "") {
	const options = { ...naming(), differences: differencesSince(before, after, labelOf) };
	const changes = replacementChanges(before, after, options);
	const history = replacementHistory(replacementChanges(before, after, { ...options, search: false }));
	if (!changes.length || !elements.replaceScheduledDialog?.showModal) return history;
	return (await asked(`Change what ${name} sends?`, replacementLines(changes, name), renamed ? { note: `From its next run. It is then named ${renamed}, as nobody typed its name. Its times and recipients stay as they are.` } : {})) ? history : null;
}

// naming is how this sheet's columns are told in words.
function naming() {
	const flagged = new Set(restrictedNow());
	return {
		labelOf, columnOf: (key) => { const { column } = splitDimension(key); return { ...state.availableColumns.find((each) => each.key === column), label: labelOf(key) }; },
		withheld: (key) => flagged.has(splitDimension(key).column),
	};
}

// askedAboutAdding asks before `after` becomes one more sheet, `sheet`, of a
// schedule, when it sends more than the schedule does now: rows its filters
// leave out, a column or a table. It resolves to whether to add it.
export async function askedAboutAdding(schedule, sheet, after, rows = null) {
	const lines = addedLines(schedule, after, { ...naming(), rows, formatNumber: (value) => number.format(value) });
	if (!lines.length || !elements.replaceScheduledDialog?.showModal) return true;
	const to = list(schedule.emailTo);
	const note = `As its sheet ${sheet}, from its next run${to.length ? `, emailed to ${listed(to)}` : ""}. Its other sheets stay as they are.`;
	return asked(`Add more to what ${schedule.name} sends?`, lines, { note, confirm: "Add it", cancel: "Do not add it" });
}

// askedAboutPaused asks before what a reviewer of the audit log paused is sent
// to the same address by another schedule. It resolves to whether to go on.
export async function askedAboutPaused(paused) {
	if (!elements.replaceScheduledDialog?.showModal) return false;
	return asked("Send what a reviewer paused?", pausedAlikeLines(paused), { note: "Ask them first if you are not sure. If you go on, the audit log names the paused schedule beside this one, for them to see.", confirm: "Send it anyway", cancel: "Do not send it" });
}

const list = (value) => (Array.isArray(value) ? value : []);

// askedAboutPuttingBack asks before columns taken out for a restriction go
// into files again: the riskier step, named with who receives them. It
// resolves to whether to.
export async function askedAboutPuttingBack(parts, columns) {
	if (!parts.length || !elements.replaceScheduledDialog?.showModal) return true;
	const lines = parts.map((part) => {
		const to = list(part.schedule.emailTo);
		return `${partName(part)}${to.length ? `, emailed to ${listed(to)}` : ""}`;
	});
	const many = parts.length > 1;
	return asked(`Send ${listed(columns)} again?`, lines, { note: `${many ? "These" : "This"} will send ${columns.length > 1 ? "them" : "it"} from the next run: ${columns.length > 1 ? "their values go" : "its values go"} into the file again.`, confirm: many ? `Send from all ${parts.length}` : "Send it again", cancel: "Keep leaving it out" });
}

// asked puts a question about what a schedule sends, and says whether it was
// agreed to.
async function asked(title, lines, { note = "From its next run. Its name, times and recipients stay as they are.", confirm = "Change it", cancel = "Keep it as it is" } = {}) {
	const dialog = elements.replaceScheduledDialog;
	elements.replaceScheduledTitle.textContent = title;
	if (elements.replaceScheduledNote) elements.replaceScheduledNote.textContent = note;
	elements.replaceScheduledConfirm.textContent = confirm;
	elements.replaceScheduledCancel.textContent = cancel;
	elements.replaceScheduledList.replaceChildren(...lines.map((line) => {
		const item = document.createElement("li");
		item.textContent = line;
		return item;
	}));
	dialog.returnValue = "";
	const closed = nextClose(dialog);
	dialog.showModal();
	elements.replaceScheduledCancel.focus?.();
	await closed;
	return dialog.returnValue === "change";
}

export function registerScheduleViewEvents() {
	for (const [button, answer] of [[elements.replaceScheduledCancel, ""], [elements.replaceScheduledConfirm, "change"]]) {
		button?.addEventListener("click", () => {
			elements.replaceScheduledDialog.returnValue = answer;
			elements.replaceScheduledDialog.close(answer);
		});
	}
}
