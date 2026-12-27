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
import { schedulesNote, takeOutLabel } from "./restricted-columns.js";
import { noteChange } from "./change-log.js";
import { keepOutOfSearch } from "./query-history.js";
import { updateSearchScope } from "./search-scope-view.js";
import { openScheduledExports, restrictInSchedules, schedulesSendingColumns, takeOutOfSchedules } from "./scheduled-exports.js";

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
	elements.restrictSchedules.hidden = true;
	pendingSchedules = null;
	dialog.showModal();
	if (!lifting) findSchedules(key, label);
}

// The saved schedules that would still send the column, read when the
// dialog opens: null until read (or when lifting).
let pendingSchedules = null;

// keysRestricting are the column and the calculated columns that would be
// built from a restricted column once it is restricted.
function keysRestricting(key) {
	const layout = { ...state.columnLayout, restricted: [...(state.columnLayout.restricted || []), key] };
	return [key, ...derivedFromRestricted(state.calculatedColumns, layout).map((column) => column.key)];
}

// builtFrom are the calculated columns worked out from one column.
const builtFrom = (key) => derivedFromRestricted(state.calculatedColumns, { restricted: [key] });

// findSchedules says in the dialog which scheduled exports still send the
// column, as a restriction does not change what a saved schedule sends,
// and offers to take it out of them (on by default).
async function findSchedules(key, label) {
	const source = state.source;
	const parts = await schedulesSendingColumns(source, keysRestricting(key));
	const dialog = elements.restrictColumnDialog;
	if (!dialog.open || dialog.dataset.columnKey !== key || state.source !== source) return;
	pendingSchedules = parts;
	if (!parts.length) return;
	const views = parts.filter((part) => !part.pivot);
	const note = schedulesNote(label, parts).replace(`Restricted ${label}, but `, "");
	elements.restrictSchedulesText.textContent = `${note[0].toUpperCase()}${note.slice(1)}: a saved schedule keeps the columns it was made with.${views.length < parts.length ? " A scheduled pivot that uses it is changed in File › Scheduled exports." : ""}`;
	elements.restrictSchedulesTakeOut.hidden = !views.length;
	elements.restrictSchedulesCheck.checked = true;
	const names = [...new Set(views.map((part) => part.schedule.name))];
	elements.restrictSchedulesLabel.textContent = takeOutLabel(names, builtFrom(key).map((column) => column.label || column.name || column.key));
	elements.restrictSchedules.hidden = false;
}

function confirmRestriction() {
	const dialog = elements.restrictColumnDialog;
	const key = dialog.dataset.columnKey;
	const lifting = dialog.dataset.lifting === "true";
	const schedules = pendingSchedules;
	const takeOut = elements.restrictSchedulesCheck.checked && !elements.restrictSchedulesTakeOut.hidden;
	dialog.close();
	const label = labelOf(key);
	if (lifting) {
		Object.assign(state.columnLayout, withoutRestriction(state.columnLayout, key));
		if (!state.columnLayout.restricted.length) delete state.columnLayout.restricted;
		restrictAcross(state.worksheets, state.source, key, false, activeConnectedTable());
		actions.persistWorkbook();
		noteChange({ action: "lift", text: `Lifted the restriction on ${label}` });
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
	const scopeWithout = (searchColumns) => searchScopeWithout(searchColumns, state.availableColumns, key, { textTypes, limit: automaticSearchColumnLimit, restricted: new Set(state.columnLayout.restricted || []) });
	const scope = scopeWithout(state.searchColumns);
	const searchChanged = scope.join("\u001f") !== state.searchColumns.join("\u001f");
	state.searchColumns = scope;
	updateSearchScope();
	keepOutOfSearch(scopeWithout);
	noteChange({ action: "restrict", text: `Restricted ${label}`, columns: [key] });
	actions.persistWorkbook();
	renderColumnPanel();
	if (!schedules?.length) actions.showToast(`Restricted ${label}`);
	if (wasShown || (searchChanged && state.search)) actions.resetPaging("Updating Snowflake projection…");
	else actions.render();
	// Schedules made before keep the column until it is taken out of them.
	const keys = [key, ...derivedFromRestricted(state.calculatedColumns, state.columnLayout).map((column) => column.key)];
	if (!schedules) restrictInSchedules(state.source, keys, label, actions.showToast);
	else if (schedules.length && takeOut) takeOutOfSchedules(schedules, keys, label, actions.showToast);
	else if (schedules.length) actions.showToast(`Restricted ${label}. ${schedulesNote(label, schedules).replace(`Restricted ${label}, but t`, "T")}.`, { label: "Scheduled exports", run: () => openScheduledExports() });
}

export function registerRestrictColumnEvents() {
	elements.cancelRestrictColumn.addEventListener("click", () => elements.restrictColumnDialog.close());
	elements.confirmRestrictColumn.addEventListener("click", confirmRestriction);
}
