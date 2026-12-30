// What a blank sheet shows and refuses. A blank sheet has no warehouse table
// behind it, so the controls that read one (filters, pivots, the
// column list, search and refresh) say why they are unavailable, and the
// paging and edited-cell marks are hidden: every cell there is
// typed, so marking typed cells says nothing. Chart stays: it plots the cells.
// Its formulas may read other worksheets' tables, so it has a Query history of
// those reads, and SQL lists them (query-info.js).
import { elements } from "./elements.js";
import { state } from "./state.js";
import { setUnavailable } from "./availability.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";

export const blankSheetReason = "A blank sheet has no Snowflake table to read. Open a table on another worksheet for this.";

const warehouseControls = () => [
	elements.columnsButton, elements.filterButton, elements.pivotButton,
	elements.search, elements.refresh, elements.autoRefreshSelect,
	elements.asOfButton, elements.uniqueRowsToggle, elements.columnStatsButton,
];

let shownBlank = false;

export const blankSheetActive = () => isBlankSheetSource(state.source);

// renderBlankSheetControls is called with every render; it changes the
// controls only when the worksheet becomes, or stops being, a blank sheet,
// so it never clears a reason another module gave.
export function renderBlankSheetControls() {
	const blank = blankSheetActive();
	globalThis.document?.body?.classList?.toggle?.("blank-sheet", blank);
	if (blank === shownBlank) return;
	shownBlank = blank;
	for (const control of warehouseControls()) setUnavailable(control, blank ? blankSheetReason : "");
}
