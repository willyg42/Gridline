// The Filter panel (add or edit a condition), the chips that show active
// filters, and the value suggestions loaded from the full dataset. The rules are
// in filter-model.js; this file reads and writes the live state and the DOM.
import { api } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { number } from "./format.js";
import { closeOtherPanels, registerPanel } from "./panels.js";
import {
	describeFilter, filterGroupKeys, filterHint, filterNeedsValue, filterUsesRangeInput, groupLogic, groupedFilters, inputTypeFor,
	nextFilterGroup, normalizedFilter, operatorsFor, valueLabelFor,
} from "./filter-model.js";

const filterableColumns = () => state.availableColumns.filter((column) => !column.calculated || state.page?.supportsWarehouseFormulas);

// renderFilterControls refreshes the panel's column list, group choices and
// condition list, and the chips, after the source or the filters change.
export function renderFilterControls() {
	state.filters = state.filters.map(normalizedFilter);
	const selectedColumn = elements.filterColumn.value;
	elements.filterColumn.replaceChildren();
	filterableColumns().forEach((column) => {
		const option = document.createElement("option");
		option.value = column.key;
		option.textContent = column.label;
		elements.filterColumn.append(option);
	});
	if (filterableColumns().some((column) => column.key === selectedColumn)) elements.filterColumn.value = selectedColumn;
	renderFilterGroupOptions(elements.filterGroup.value || state.filters[0]?.group || "group-1");
	updateFilterOperators();
	renderFilterChips();
}

function renderFilterGroupOptions(selected = "group-1") {
	elements.filterGroup.replaceChildren();
	filterGroupKeys(state.filters, selected).forEach((group, index) => elements.filterGroup.append(new Option(`Group ${index + 1}`, group)));
	elements.filterGroup.append(new Option("＋ New group", "__new__"));
	elements.filterGroup.value = selected;
	elements.filterGroupLogic.value = groupLogic(state.filters, selected);
	// Groups only matter once there is a condition to combine with.
	elements.filterGroupControls.hidden = state.filters.length === 0;
}

// openFilterPanel opens the panel to add a condition (optionally on a given
// column) or, with a filter index, to edit that condition.
export function openFilterPanel(columnKey = "", filterIndex = -1) {
	if (!state.page) return;
	closeOtherPanels("filters");
	elements.filterPanel.hidden = false;
	elements.filterButton.classList.add("active");
	state.editingFilterIndex = filterIndex;
	const editing = filterIndex >= 0 ? normalizedFilter(state.filters[filterIndex]) : null;
	if (editing) {
		elements.filterColumn.value = editing.column;
		renderFilterGroupOptions(editing.group);
	} else {
		renderFilterGroupOptions(state.filters.at(-1)?.group || "group-1");
	}
	if (columnKey) elements.filterColumn.value = columnKey;
	updateFilterOperators();
	if (editing) {
		elements.filterOperator.value = editing.operator;
		updateSecondFilterValue();
		elements.filterValue.value = editing.value || "";
		elements.filterValueTo.value = editing.valueTo || "";
	}
	elements.applyFilter.textContent = editing ? "Update filter" : "Apply filter";
	elements.cancelFilterEdit.hidden = !editing;
	loadDistinctFilterValues();
	elements.filterValue.focus();
}

export function closeFilterPanel() {
	state.distinctValueController?.abort();
	elements.filterPanel.hidden = true;
	elements.filterButton.classList.remove("active");
	state.editingFilterIndex = -1;
}

// updateFilterOperators fills the condition list for the chosen column and sets
// the value inputs to suit it, keeping the chosen condition when the new column offers it.
function updateFilterOperators() {
	if (!state.page || !elements.filterColumn.value) return;
	const column = state.availableColumns.find((item) => item.key === elements.filterColumn.value) || state.availableColumns[0];
	const previousOperator = elements.filterOperator.value;
	elements.filterOperator.replaceChildren();
	operatorsFor(column.type).forEach(([value, label]) => {
		const option = document.createElement("option");
		option.value = value;
		option.textContent = label;
		elements.filterOperator.append(option);
	});
	if ([...elements.filterOperator.options].some((option) => option.value === previousOperator)) {
		elements.filterOperator.value = previousOperator;
	}
	const inputType = inputTypeFor(column.type, elements.filterOperator.value);
	elements.filterValue.type = inputType;
	elements.filterValueTo.type = inputType;
	elements.filterValue.step = inputType === "number" ? "any" : "";
	elements.filterValueTo.step = inputType === "number" ? "any" : "";
	updateSecondFilterValue();
	elements.filterHint.textContent = filterHint(column.type, elements.filterOperator.value);
	scheduleDistinctFilterValues();
}

// updateSecondFilterValue shows the value inputs the chosen condition needs.
function updateSecondFilterValue() {
	const between = filterUsesRangeInput(elements.filterOperator.value);
	const valueRequired = filterNeedsValue(elements.filterOperator.value);
	elements.filterValueLabel.hidden = !valueRequired;
	elements.filterValue.required = valueRequired;
	if (!valueRequired) elements.filterValue.value = "";
	elements.filterValueToLabel.hidden = !between;
	elements.filterValueTo.required = between;
	if (!between) elements.filterValueTo.value = "";
	elements.filterValueLabel.firstChild.textContent = valueLabelFor(elements.filterOperator.value);
	scheduleDistinctFilterValues();
}

function renderFilterChips() {
	elements.filterChips.replaceChildren();
	elements.filterChips.hidden = state.filters.length === 0;
	groupedFilters(state.filters).forEach((group, groupIndex) => {
		const wrapper = document.createElement("span");
		wrapper.className = "filter-group-chip";
		const groupLabel = document.createElement("strong");
		groupLabel.textContent = `Group ${groupIndex + 1} · ${group.logic === "or" ? "Any" : "All"}`;
		wrapper.append(groupLabel);
		group.entries.forEach(({ filter, index }) => {
			const column = state.availableColumns.find((item) => item.key === filter.column);
			const chip = document.createElement("span");
			chip.className = "filter-chip";
			const edit = document.createElement("button");
			edit.type = "button";
			edit.className = "filter-edit";
			edit.textContent = describeFilter(filter, column);
			edit.title = "Edit filter";
			edit.addEventListener("click", () => openFilterPanel("", index));
			chip.append(edit);
			const remove = document.createElement("button");
			remove.type = "button";
			remove.textContent = "×";
			remove.title = "Remove filter";
			remove.setAttribute("aria-label", `Remove ${column?.label || filter.column} filter`);
			remove.addEventListener("click", () => {
				state.filters.splice(index, 1);
				actions.resetPaging("Updating filters…");
			});
			chip.append(remove);
			wrapper.append(chip);
		});
		const clearGroup = document.createElement("button");
		clearGroup.type = "button";
		clearGroup.className = "filter-group-clear";
		clearGroup.textContent = "×";
		clearGroup.title = `Clear group ${groupIndex + 1}`;
		clearGroup.setAttribute("aria-label", `Clear filter group ${groupIndex + 1}`);
		clearGroup.addEventListener("click", () => {
			state.filters = state.filters.filter((filter) => normalizedFilter(filter).group !== group.group);
			actions.resetPaging("Clearing filter group…");
		});
		wrapper.append(clearGroup);
		elements.filterChips.append(wrapper);
	});
}

function scheduleDistinctFilterValues() {
	clearTimeout(state.distinctValueTimer);
	state.distinctValueTimer = setTimeout(loadDistinctFilterValues, 180);
}

// loadDistinctFilterValues suggests values for the chosen column from the full
// dataset, narrowed by the text typed so far and by the other active filters.
async function loadDistinctFilterValues() {
	if (elements.filterPanel.hidden || !elements.filterColumn.value || !filterNeedsValue(elements.filterOperator.value)) return;
	state.distinctValueController?.abort();
	const controller = new AbortController();
	state.distinctValueController = controller;
	elements.filterValueStatus.textContent = "Loading values from Snowflake…";
	try {
		const filters = state.filters.filter((_, index) => index !== state.editingFilterIndex);
		const result = await api("/api/v1/distinct-values", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				source: state.source, column: elements.filterColumn.value, search: elements.filterValue.value.trim(), filters, limit: 50,
				calculatedColumns: state.calculatedColumns.map(({ key, name, expression, type }) => ({ key, name, expression, type })),
			}),
			signal: controller.signal,
			fallbackMessage: "Could not load values",
		});
		if (controller.signal.aborted) return;
		elements.filterValueSuggestions.replaceChildren();
		for (const item of result.values || []) {
			const option = document.createElement("option");
			option.value = item.value ?? "";
			option.label = `${number.format(item.count)} rows`;
			elements.filterValueSuggestions.append(option);
		}
		elements.filterValueStatus.textContent = `${number.format(result.values?.length || 0)} values${result.truncated ? " · refine your search" : ""}`;
	} catch (error) {
		if (error.name !== "AbortError") elements.filterValueStatus.textContent = error.message;
	} finally {
		if (state.distinctValueController === controller) state.distinctValueController = null;
	}
}

export function registerFilterEvents() {
	registerPanel("filters", closeFilterPanel);
	elements.filterButton.addEventListener("click", () => {
		if (elements.filterPanel.hidden) openFilterPanel();
		else closeFilterPanel();
	});
	elements.closeFilter.addEventListener("click", closeFilterPanel);
	elements.filterColumn.addEventListener("change", updateFilterOperators);
	elements.filterOperator.addEventListener("change", updateFilterOperators);
	elements.filterValue.addEventListener("input", scheduleDistinctFilterValues);
	elements.filterGroup.addEventListener("change", () => {
		if (elements.filterGroup.value === "__new__") renderFilterGroupOptions(nextFilterGroup(state.filters));
		else elements.filterGroupLogic.value = groupLogic(state.filters, elements.filterGroup.value);
	});
	elements.cancelFilterEdit.addEventListener("click", closeFilterPanel);
	elements.clearAllFilters.addEventListener("click", () => {
		if (!state.filters.length) return;
		state.filters = [];
		closeFilterPanel();
		actions.resetPaging("Clearing filters…");
	});
	elements.filterForm.addEventListener("submit", (event) => {
		event.preventDefault();
		const group = elements.filterGroup.value === "__new__" ? nextFilterGroup(state.filters) : elements.filterGroup.value;
		const filter = {
			column: elements.filterColumn.value,
			operator: elements.filterOperator.value,
			value: elements.filterValue.value.trim(),
			group,
			groupLogic: elements.filterGroupLogic.value,
		};
		if (filterUsesRangeInput(filter.operator)) filter.valueTo = elements.filterValueTo.value.trim();
		state.filters = state.filters.map((existing) => normalizedFilter(existing).group === group ? { ...existing, group, groupLogic: filter.groupLogic } : existing);
		const wasEditing = state.editingFilterIndex >= 0;
		if (wasEditing) state.filters[state.editingFilterIndex] = filter;
		else state.filters.push(filter);
		elements.filterForm.reset();
		closeFilterPanel();
		actions.resetPaging(wasEditing ? "Updating filter in Snowflake…" : "Applying filter in Snowflake…");
	});
}
