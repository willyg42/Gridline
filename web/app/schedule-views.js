// Which saved view a schedule was made from, on its card, and the question
// before another view or pivot takes the place of the one it sends. A schedule
// of a saved view is compared with that view, not with what is on screen:
// looking at another view of the sheet is no change. The words are in
// schedule-change-model.js.
import { state } from "./state.js";
import { elements } from "./elements.js";
import { nextClose } from "./dialog-close.js";
import { dimensionLabel, splitDimension } from "./field-keys.js";
import { activeConnectedTable } from "./workbook-access.js";
import { shownView, viewsOf } from "./saved-views.js";
import { viewDefinition } from "./saved-views-model.js";
import { savedViewDefinition } from "./export.js";
import { definitionFingerprint } from "./scheduled-exports-model.js";
import { differencesSince, restrictedNow } from "./schedule-restricted.js";
import { changedFormulas, listed, replacementChanges, replacementHistory, replacementLines, viewStanding } from "./schedule-change-model.js";

const printOf = (definition) => definitionFingerprint(viewDefinition(definition));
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
// definition, differences, formulas }. `on` is the worksheet it is on, and
// `definition` what the view would send now, when its sheet is the one open.
export async function scheduleViews(schedule) {
	const found = [];
	for (const part of partsOf(schedule)) {
		if (!part.view || part.leftOut?.whole) continue;
		const standing = await viewStanding(part, state.worksheets, viewsOf, printOf);
		const open = Boolean(state.page) && standing.sheet?.id === state.activeWorksheetId;
		const definition = open && standing.view && standing.table === activeConnectedTable() ? savedViewDefinition(standing.view.definition, part.format) : null;
		const differences = definition && standing.status === "changed" ? differencesSince(part.request, definition, labelOf) : null;
		const status = differences && !differences.length ? "same" : standing.status;
		found.push({ sheet: part.sheet, name: part.name, format: part.format, request: part.request, made: part.view.name, status, view: standing.view, on: standing.sheet?.name || "", open, definition, differences: differences || [], formulas: status === "same" ? changedFormulas(part.request, definition) : [] });
	}
	return found;
}

// viewLine says it on the schedule's card: { text, use, changed }. `use` says
// what its button would send: "saved" (the view as saved now), "shown" (what
// is on screen, for a view that is gone) or "".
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
	return { changed: false, use: "", text: `${from}.` };
}

// askedAboutReplacing asks before `after` takes the place of `before`, the
// export `name` sends now, and says what changes in plain words. It resolves
// to the change's words for the history, or null when it is cancelled.
export async function askedAboutReplacing(name, before, after) {
	const flagged = new Set(restrictedNow());
	const options = {
		labelOf, columnOf: (key) => { const { column } = splitDimension(key); return { ...state.availableColumns.find((each) => each.key === column), label: labelOf(key) }; },
		withheld: (key) => flagged.has(splitDimension(key).column), differences: differencesSince(before, after, labelOf),
	};
	const changes = replacementChanges(before, after, options);
	const history = replacementHistory(replacementChanges(before, after, { ...options, search: false }));
	const dialog = elements.replaceScheduledDialog;
	if (!changes.length || !dialog?.showModal) return history;
	elements.replaceScheduledTitle.textContent = `Change what ${name} sends?`;
	elements.replaceScheduledList.replaceChildren(...replacementLines(changes, name).map((line) => {
		const item = document.createElement("li");
		item.textContent = line;
		return item;
	}));
	dialog.returnValue = "";
	const closed = nextClose(dialog);
	dialog.showModal();
	elements.replaceScheduledCancel.focus?.();
	await closed;
	return dialog.returnValue === "change" ? history : null;
}

export function registerScheduleViewEvents() {
	for (const [button, answer] of [[elements.replaceScheduledCancel, ""], [elements.replaceScheduledConfirm, "change"]]) {
		button?.addEventListener("click", () => {
			elements.replaceScheduledDialog.returnValue = answer;
			elements.replaceScheduledDialog.close(answer);
		});
	}
}
