// What shows the chosen search columns: the placeholder, the note and the reset
// button. Kept apart from the panel's events so query history can refresh it.
import { elements } from "./elements.js";
import { setUnavailable } from "./availability.js";
import { state } from "./state.js";
import { automaticSearchColumnLimit, defaultSearch, pruneSearchColumns, searchPlaceholder, searchCostNote, searchScopeNote, textTypes } from "./search-scope.js";
import { restrictedKeys, searchScopeWithout } from "./restricted-columns.js";

// updateSearchScope refreshes everything that shows the choice.
export function updateSearchScope() {
	if (state.availableColumns.length) {
		state.searchColumns = pruneSearchColumns(state.searchColumns, state.availableColumns);
		// With a column restricted the search always names its columns (a
		// sheet saved before, Reset, or every column unticked), as the table's
		// own search could match the restricted one.
		const restricted = restrictedKeys(state.columnLayout);
		if (restricted.size && !state.searchColumns.length) state.searchColumns = searchScopeWithout([], state.availableColumns, "", { textTypes, limit: automaticSearchColumnLimit, restricted });
	}
	elements.search.placeholder = searchPlaceholder(state.searchColumns);
	if (elements.searchScopeButton) elements.searchScopeButton.classList.toggle("active", state.searchColumns.length > 0);
	if (elements.searchScopeNote) elements.searchScopeNote.textContent = searchScopeNote(state.searchColumns, defaultSearch(state.page?.defaultSearchColumns, state.availableColumns));
	if (elements.searchScopeCost) {
		// Demo data costs nothing to search, however wide.
		const cost = state.sourceInfo?.info?.sample === true ? "" : searchCostNote(state.searchColumns, state.exactCount ?? state.page?.approximateRows);
		elements.searchScopeCost.textContent = cost;
		elements.searchScopeCost.hidden = !cost;
	}
	if (elements.searchScopeReset) setUnavailable(elements.searchScopeReset, state.searchColumns.length === 0 ? "Already searching the default columns" : "");
}
