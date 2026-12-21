// What shows the chosen search columns: the placeholder, the note and the reset
// button. Kept apart from the panel's events so query history can refresh it.
import { elements } from "./elements.js";
import { setUnavailable } from "./availability.js";
import { state } from "./state.js";
import { pruneSearchColumns, searchPlaceholder, searchCostNote, searchScopeNote } from "./search-scope.js";

// updateSearchScope refreshes everything that shows the choice.
export function updateSearchScope() {
	if (state.availableColumns.length) state.searchColumns = pruneSearchColumns(state.searchColumns, state.availableColumns);
	elements.search.placeholder = searchPlaceholder(state.searchColumns);
	if (elements.searchScopeButton) elements.searchScopeButton.classList.toggle("active", state.searchColumns.length > 0);
	if (elements.searchScopeNote) elements.searchScopeNote.textContent = searchScopeNote(state.searchColumns);
	if (elements.searchScopeCost) {
		const cost = searchCostNote(state.searchColumns, state.exactCount ?? state.page?.approximateRows);
		elements.searchScopeCost.textContent = cost;
		elements.searchScopeCost.hidden = !cost;
	}
	if (elements.searchScopeReset) setUnavailable(elements.searchScopeReset, state.searchColumns.length === 0 ? "Search already covers every column" : "");
}
