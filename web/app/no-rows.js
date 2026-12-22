import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { noRowsView } from "./no-rows-model.js";

// clearSearch empties the search box and the search it applies.
function clearSearch() {
	elements.search.value = "";
	state.search = "";
}

// renderNoRows shows why a result is empty, with a way back: remove the
// search or one filter, or clear them all. It is hidden whenever rows show.
export function renderNoRows() {
	const panel = elements.noRows;
	const empty = Boolean(state.page) && !state.pivotResult && state.page.rows.length === 0;
	panel.hidden = !empty;
	if (!empty) return;
	// The page's own columns name what only it has, such as the count of a unique-rows view.
	const view = noRowsView({ search: state.search, filters: state.filters, columns: [...state.availableColumns, ...(state.page?.columns || [])] });
	elements.noRowsTitle.textContent = view.title;
	elements.noRowsDetail.textContent = view.detail;
	elements.noRowsItems.replaceChildren(...view.items.map((item) => {
		const chip = document.createElement("span");
		chip.className = "filter-chip";
		const text = document.createElement("span");
		text.className = "no-rows-text";
		text.textContent = item.text;
		const remove = document.createElement("button");
		remove.type = "button";
		remove.textContent = "×";
		remove.title = item.kind === "search" ? "Clear the search" : "Remove this filter";
		remove.setAttribute("aria-label", `Remove ${item.text}`);
		remove.addEventListener("click", () => {
			if (item.kind === "search") clearSearch();
			else state.filters.splice(item.index, 1);
			actions.resetPaging(item.kind === "search" ? "Clearing search…" : "Updating filters…");
		});
		chip.append(text, remove);
		return chip;
	}));
	elements.noRowsClear.hidden = !view.canClear;
}

export function registerNoRowsEvents() {
	elements.noRowsClear.addEventListener("click", () => {
		clearSearch();
		state.filters = [];
		actions.resetPaging("Clearing the search and filters…");
	});
}
