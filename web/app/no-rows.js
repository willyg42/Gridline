import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { dateFilterColumn, noRowsView } from "./no-rows-model.js";
import { dataEndState, knownSpans, readDataEnd } from "./data-end.js";
import { coveredSpan } from "./partial-periods.js";
import { offerButton, periodOffers } from "./period-offers.js";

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
	const columns = [...state.availableColumns, ...(state.page?.columns || [])];
	const dateColumn = dateFilterColumn(state.filters, columns);
	const spans = dateColumn ? knownSpans() : [];
	const view = noRowsView({ search: state.search, filters: state.filters, columns, latest: coveredSpan(spans.find((span) => span.column === dateColumn))?.last || "" });
	renderDataEnd(dateColumn, spans);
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
	elements.noRowsClear.textContent = view.clearLabel || "Clear all";
}

// renderDataEnd offers, under a date filter, the latest periods with data, as
// an empty pivot does. Where the data ends is not known until a pivot has read
// the table: a very large table is then read only when its button is pressed.
function renderDataEnd(column, spans) {
	const line = elements.noRowsPeriods;
	if (!line) return;
	const status = column ? dataEndState(column) : "none";
	const buttons = periodOffers(spans).map(({ filter, offer }) => offerButton(filter, offer));
	if (status === "ask" || status === "failed") {
		const find = document.createElement("button");
		find.type = "button";
		find.className = "pivot-period-offer";
		find.textContent = status === "failed" ? "Could not find where the data ends. Try again" : "Find where the data ends";
		find.title = "Reads the date column over the whole table, then offers periods that have data";
		find.addEventListener("click", () => readDataEnd(column, renderNoRows));
		buttons.push(find);
	}
	if (status === "reading" || status === "read") {
		const reading = document.createElement("span");
		reading.textContent = "Finding where the data ends…";
		buttons.push(reading);
	}
	line.hidden = !buttons.length;
	line.replaceChildren(...buttons);
	if (status === "read") readDataEnd(column, renderNoRows);
}

export function registerNoRowsEvents() {
	elements.noRowsClear.addEventListener("click", () => {
		clearSearch();
		state.filters = [];
		actions.resetPaging("Clearing the search and filters…");
	});
}
