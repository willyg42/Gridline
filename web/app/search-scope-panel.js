// The ▾ beside the search box: choose which columns the search covers.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { resetPaging } from "./page-loading.js";
import { hiddenColumnCount, searchableColumns, toggleSearchColumn } from "./search-scope.js";
import { updateSearchScope } from "./search-scope-view.js";
import { offeredColumns } from "./restricted-columns.js";

let showAllColumns = false;

function renderList() {
	const chosen = new Set(state.searchColumns);
	// A restricted column is not offered to search.
	const offered = offeredColumns(state.availableColumns, state.columnLayout);
	const hidden = hiddenColumnCount(offered, state.searchColumns);
	if (elements.searchScopeMore) {
		elements.searchScopeMore.hidden = hidden === 0 && !showAllColumns;
		elements.searchScopeMore.textContent = showAllColumns ? "Show text columns only" : `Show ${hidden} number and date column${hidden === 1 ? "" : "s"}`;
	}
	const items = searchableColumns(offered, state.searchColumns, showAllColumns).map((column) => {
		const label = document.createElement("label");
		label.className = "search-scope-item";
		const box = document.createElement("input");
		box.type = "checkbox";
		box.checked = chosen.has(column.key);
		box.addEventListener("change", () => choose(column.key, box.checked));
		const name = document.createElement("span");
		name.textContent = column.label || column.key;
		const type = document.createElement("small");
		type.textContent = column.type || "";
		label.append(box, name, type);
		return label;
	});
	elements.searchScopeList.replaceChildren(...items);
}

function applyChange() {
	updateSearchScope();
	actions.persistWorkbook();
	// With nothing typed there is nothing to re-run; the choice applies to the next search.
	if (state.search) resetPaging(`Searching for “${state.search}”…`);
}

function choose(key, checked) {
	const result = toggleSearchColumn(state.searchColumns, key, checked);
	if (result.refused) {
		actions.showToast(result.refused);
		renderList();
		return;
	}
	state.searchColumns = result.columns;
	applyChange();
}

export function registerSearchScopeEvents() {
	const details = elements.searchScope;
	if (!details) return;
	details.addEventListener("toggle", () => {
		if (!details.open) return;
		updateSearchScope();
		renderList();
	});
	elements.searchScopeMore?.addEventListener("click", () => {
		showAllColumns = !showAllColumns;
		renderList();
	});
	elements.searchScopeReset?.addEventListener("click", () => {
		state.searchColumns = [];
		renderList();
		applyChange();
	});
	// Close on Escape or a click elsewhere, as the File menu does.
	details.addEventListener("keydown", (event) => {
		if (event.key !== "Escape") return;
		details.open = false;
		elements.searchScopeButton?.focus();
	});
	document.addEventListener("click", (event) => {
		if (details.open && !details.contains(event.target)) details.open = false;
	});
}
