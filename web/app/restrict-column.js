// Restricting a column and lifting the restriction, each asked in a dialog.
// The rules are in column-layout.js and restricted-columns.js.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { withoutRestriction, withRestriction } from "./column-layout.js";
import { restrictAcross, searchScopeWithout } from "./restricted-columns.js";
import { activeConnectedTable } from "./workbook-access.js";
import { automaticSearchColumnLimit, textTypes } from "./search-scope.js";
import { renderColumnPanel } from "./columns-panel.js";
import { derivedFromRestricted } from "./restricted-columns.js";
import { restrictInSchedules } from "./scheduled-exports.js";

const labelOf = (key) => state.availableColumns.find((column) => column.key === key)?.label || key;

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
	elements.confirmRestrictColumn.textContent = lifting ? "Lift restriction" : "Restrict column";
	dialog.showModal();
}

function confirmRestriction() {
	const dialog = elements.restrictColumnDialog;
	const key = dialog.dataset.columnKey;
	const lifting = dialog.dataset.lifting === "true";
	dialog.close();
	const label = labelOf(key);
	if (lifting) {
		Object.assign(state.columnLayout, withoutRestriction(state.columnLayout, key));
		if (!state.columnLayout.restricted.length) delete state.columnLayout.restricted;
		restrictAcross(state.worksheets, state.source, key, false, activeConnectedTable());
		actions.persistWorkbook();
		renderColumnPanel();
		actions.render();
		actions.showToast(`${label} is no longer restricted; it stays hidden until you show it`);
		return;
	}
	const wasShown = !state.columnLayout.hidden.includes(key);
	const change = withRestriction(state.columnLayout, key);
	if (!change) {
		actions.showToast("At least one column must remain visible");
		return;
	}
	Object.assign(state.columnLayout, change);
	restrictAcross(state.worksheets, state.source, key, true, activeConnectedTable());
	const scope = searchScopeWithout(state.searchColumns, state.availableColumns, key, { textTypes, limit: automaticSearchColumnLimit, restricted: new Set(state.columnLayout.restricted || []) });
	const searchChanged = scope.join("\u001f") !== state.searchColumns.join("\u001f");
	state.searchColumns = scope;
	actions.persistWorkbook();
	renderColumnPanel();
	actions.showToast(`Restricted ${label}`);
	if (wasShown || (searchChanged && state.search)) actions.resetPaging("Updating Snowflake projection…");
	else actions.render();
	// Schedules made before keep the column until it is taken out of them.
	const keys = [key, ...derivedFromRestricted(state.calculatedColumns, state.columnLayout).map((column) => column.key)];
	restrictInSchedules(state.source, keys, label, actions.showToast);
}

export function registerRestrictColumnEvents() {
	elements.cancelRestrictColumn.addEventListener("click", () => elements.restrictColumnDialog.close());
	elements.confirmRestrictColumn.addEventListener("click", confirmRestriction);
}
