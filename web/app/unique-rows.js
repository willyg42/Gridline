// The Unique rows toggle: shows each combination of the visible columns once,
// with how many rows it stands for, grouped in Snowflake. The rules are in
// unique-rows-model.js.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { takeBackQueryChange } from "./query-history.js";
import { largeScanQuestion, askLargeScan } from "./scan-guard.js";
import { alreadyUniqueOn, uniqueRowsChange, uniqueRowsLabel, uniqueRowsNote } from "./unique-rows-model.js";

export async function toggleUniqueRows() {
	if (!state.source) return renderUniqueRowsButton();
	if (!state.unique) {
		// Showing the table's key, every row is already unique: say so at once,
		// without reading the table, and offer to hide the key.
		const key = alreadyUniqueOn(state.page?.uniqueKey, state.page?.columns);
		if (key) {
			renderUniqueRowsButton();
			const names = key.join(" and ");
			actions.showToast(`No duplicates: every row has its own ${names}. Hide ${key.length === 1 ? "it" : "them"} to see the unique rows of the other columns.`, { label: `Hide ${names}`, run: () => hideKeyThenGroup(state.page.uniqueKey) });
			return;
		}
		const question = largeScanQuestion("Showing unique rows");
		if (question && !(await askLargeScan(question))) return renderUniqueRowsButton();
	}
	const visibleKeys = (state.page?.columns || []).map((column) => column.key);
	const before = { unique: state.unique, sort: state.sort, direction: state.direction, thenBy: state.thenBy, filters: state.filters };
	Object.assign(state, uniqueRowsChange({ ...before, visibleKeys }));
	renderUniqueRowsButton();
	const [last, redo] = [state.editUndo.at(-1), state.editRedo];
	const loading = actions.resetPaging(state.unique ? "Showing unique rows" : "Showing every row", { quietFailure: state.unique });
	const recorded = state.editUndo.at(-1) === last ? null : state.editUndo.at(-1);
	await loading;
	// When unique rows cannot be shown (each row is already unique, say), the
	// view goes back to every row and says why, rather than stopping at an error.
	if (state.unique && state.connectedTableError) {
		const reason = state.connectedTableError;
		Object.assign(state, before);
		takeBackQueryChange(recorded, redo);
		renderUniqueRowsButton();
		await actions.resetPaging("Showing every row", { recordHistory: false });
		actions.showToast(`Unique rows not shown: ${reason}`);
		return;
	}
	const note = state.unique ? uniqueRowsNote({ sort: state.sort, direction: state.direction, rows: state.page?.rows }) : null;
	if (note) actions.showToast(note);
}

// hideKeyThenGroup hides the key's columns and, once the view has its new
// columns, shows unique rows of what is left.
async function hideKeyThenGroup(keys) {
	const { hideColumn } = await import("./columns-panel.js");
	for (const key of keys) hideColumn(key);
	for (let waited = 0; waited < 15000; waited += 100) {
		if (!(state.page?.columns || []).some((column) => keys.includes(column.key))) return toggleUniqueRows();
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

// renderUniqueRowsButton shows the state in the Columns panel's checkbox, and
// on the Columns button, which stays marked while the view is grouped.
export function renderUniqueRowsButton() {
	const label = uniqueRowsLabel(state.unique === true);
	if (elements.uniqueRowsToggle) elements.uniqueRowsToggle.checked = label.checked;
	elements.columnsButton?.classList.toggle("unique-rows", label.checked);
	if (elements.columnsButton) elements.columnsButton.title = label.columnsTitle;
}

export function bindUniqueRows() {
	elements.uniqueRowsToggle?.addEventListener("change", () => { toggleUniqueRows(); });
}
