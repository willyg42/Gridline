// The Unique rows toggle: shows each combination of the visible columns once,
// with how many rows it stands for, grouped in Snowflake. The rules are in
// unique-rows-model.js.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { largeScanQuestion, askLargeScan } from "./scan-guard.js";
import { uniqueRowsChange, uniqueRowsLabel } from "./unique-rows-model.js";

export async function toggleUniqueRows() {
	if (!state.source) return renderUniqueRowsButton();
	if (!state.unique) {
		const question = largeScanQuestion("Showing unique rows");
		if (question && !(await askLargeScan(question))) return renderUniqueRowsButton();
	}
	const visibleKeys = (state.page?.columns || []).map((column) => column.key);
	Object.assign(state, uniqueRowsChange({ unique: state.unique, sort: state.sort, direction: state.direction, thenBy: state.thenBy, filters: state.filters, visibleKeys }));
	renderUniqueRowsButton();
	await actions.resetPaging(state.unique ? "Showing unique rows" : "Showing every row");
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
