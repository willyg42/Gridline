// Frozen packs: File › Pin every table to now, and the bar that says a workbook is frozen
// and offers to read current data. The rules are in frozen-pack-model.js.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { showToast } from "./toast.js";
import { activeConnectedTable } from "./workbook-access.js";
import { primaryLabel } from "./connection-scope.js";
import { persistWorkbook } from "./workbook-persistence.js";
import { renderAsOf } from "./as-of.js";
import { saveWorksheetTable } from "./worksheets.js";
import { frozenAt, frozenText, freezeMessage, pinAll, pinTime, readableTables, unpinAll } from "./frozen-pack-model.js";

// renderFrozenBar shows or hides the bar for the workbook as it is now.
export function renderFrozenBar() {
	if (!elements.frozenBar) return;
	const at = frozenAt(state.worksheets);
	elements.frozenBar.hidden = !at;
	if (at) elements.frozenBarText.textContent = frozenText(at, readableTables(state.worksheets).length);
}

function readAgain() {
	renderAsOf();
	renderFrozenBar();
	persistWorkbook();
	elements.refresh?.click();
}

// freezeWorkbook pins every table to now and reads the one on screen again.
export function freezeWorkbook() {
	const table = activeConnectedTable();
	if (!table?.source || (!primaryLabel() && !table.connection)) {
		showToast("Connect to Snowflake and choose a table first. Demo data cannot be pinned.");
		return;
	}
	saveWorksheetTable();
	const iso = pinTime();
	const result = pinAll(state.worksheets, iso, table.id);
	showToast(freezeMessage(result, iso));
	readAgain();
}

// readCurrentData unpins every table.
export function readCurrentData() {
	const table = activeConnectedTable();
	saveWorksheetTable();
	if (!unpinAll(state.worksheets, table?.id)) return;
	showToast("Reading current data");
	readAgain();
}

export function registerFrozenPackEvents() {
	elements.freezeWorkbookButton?.addEventListener("click", freezeWorkbook);
	elements.frozenReadCurrent?.addEventListener("click", readCurrentData);
}
