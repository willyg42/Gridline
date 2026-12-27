// Small cell shortcuts: today's date (Ctrl+;) and showing formulas instead of their values
// (Ctrl+`). Autosum (Alt+=) is in autosum.js.
import { actions } from "./actions.js";
import { validateEntry } from "./validation.js";
import { state } from "./state.js";
import { showToast } from "./toast.js";
import { commitEditAction, overlayFromInput } from "./cell-edits.js";
import { formulaCellKey, overlayForCell } from "./cell-values.js";
import { activeCell } from "./grid-selection.js";
import { loadSelectionFirst } from "./selection-rows.js";

// todayText writes a date as year-month-day in the computer's own time zone.
export function todayText(now = new Date()) {
	return `${String(now.getFullYear()).padStart(4, "0")}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

// insertToday puts today's date in the active cell as a typed value, which can be undone.
export function insertToday(now = new Date()) {
	if (!state.page?.rows.length) return false;
	if (loadSelectionFirst("Today's date", () => insertToday(now), { active: true })) return false;
	const { row, column } = activeCell();
	let next;
	let warning = "";
	try {
		({ overlay: next, warning } = validateEntry(state.page.columns[column], overlayFromInput(todayText(now), state.page.columns[column], true)));
	} catch (error) {
		showToast(error.message);
		return false;
	}
	if (!commitEditAction("Insert today's date", [{ key: formulaCellKey(row, column), previous: overlayForCell(row, column), next }])) return false;
	actions.persistWorkbook();
	actions.render();
	if (warning) showToast(warning);
	return true;
}

// toggleShowFormulas switches the grid between values and the formulas behind them. It is a
// view setting only: nothing is edited or saved.
export function toggleShowFormulas() {
	state.showFormulas = !state.showFormulas;
	actions.render();
	showToast(state.showFormulas ? "Showing formulas" : "Showing values");
}
