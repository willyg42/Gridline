// One line beside the sort buttons and under the search box saying what a sort
// or a search of a very large table reads. Nothing is asked: the line is there
// to be read before, and gone where filters let Snowflake skip rows.
import { elements } from "./elements.js";
import { quietScanNote } from "./scan-rules.js";
import { state } from "./state.js";

function show(element, what) {
	if (!element) return;
	const note = quietScanNote(what, {
		rows: state.exactCount ?? state.page?.approximateRows,
		narrowed: state.filters.length > 0,
		sample: state.sourceInfo?.info?.sample === true,
	});
	element.textContent = note;
	element.hidden = !note;
}

export const renderSortNote = () => show(elements.filterSortNote, "Sorting");

// The search box's line shows while the box is in use (styles.css).
export function registerReadNotes() {
	elements.search?.addEventListener("focus", () => show(elements.searchReadNote, "Searching"));
}
