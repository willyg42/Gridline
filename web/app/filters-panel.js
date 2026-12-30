// The Filter panel (add or edit a condition), the chips that show active
// filters, and the value suggestions loaded from the full dataset. The rules are
// in filter-model.js; this file reads and writes the live state and the DOM.
import { valueListCache, valueListKey } from "./value-list-cache.js";
import { api } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { number } from "./format.js";
import { showToast } from "./toast.js";
import { setLiveText } from "./live-text.js";
import { customWords, sortChips, sortedAs, sortPhrase, sortWith, sortWithout, sortWords } from "./sort-model.js";
import { uniqueRowsColumn } from "./unique-rows-model.js";
import { setUnavailable } from "./availability.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { closeOtherPanels, keyboardOnGrid, registerPanel } from "./panels.js";
import {
	describeFilter, firstFilterOperator, listedRowCount, listValues, maximumListValues, picksValues, filterGroupKeys, filterHint, filterNeedsValue, filterPanelPlace, suggestsValues, filterUsesRangeInput, groupLogic, groupedFilters, inputTypeFor, parseFilterNumber, filterValueText,
	hasSameFilter, isRollingDate, nextFilterGroup, normalizedFilter, operatorsFor, relativeDatesNote, rollingMost, rollingProblem, valueLabelFor,
} from "./filter-model.js";
import { maximumFilters, maximumMonths, monthFilters, monthsLabel, monthsOperator, tickedMonths } from "./filter-months.js";
import { enterValueList, pickSearchMatches, pickedValues, registerValueListEvents, renderMonthList, renderValueList, resetPickedValues } from "./filter-values.js";
import { calculatedColumnSpecs } from "./calculated-specs.js";
import { isPivotActive } from "./worksheet-state.js";
import { activeConnectedTable } from "./workbook-access.js";
import { currentMatchingKey, noteKnownMatching } from "./row-count.js";
import { askLargeScan, largeScanQuestion } from "./scan-guard.js";
import { valuesRead } from "./scan-rules.js";
import { noteListedValues } from "./unique-fields.js";
import { registerReadNotes, renderSortNote } from "./read-notes.js";
import { hasCustomOrder, orderableColumn, recogniseCalendar } from "./sort-order.js";
import { openSortOrder } from "./sort-order-dialog.js";

// A unique-rows view can also be filtered by its count of rows, which only its pages list.
const countColumn = () => (state.unique ? state.page?.columns.filter((column) => column.key === uniqueRowsColumn) || [] : []);
const knownColumns = () => [...state.availableColumns, ...countColumn()];
// A restricted column is not offered, unless a filter already uses it.
const filterableColumns = () => [...state.availableColumns.filter((column) => (!column.calculated || state.page?.supportsWarehouseFormulas) && (!state.columnLayout.restricted?.includes(column.key) || state.filters.some((filter) => filter.column === column.key))), ...countColumn()];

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
// placeFilterPanel opens the panel under the column's heading, or, opened from
// the toolbar or a filter chip, under the Filter button as before.
function placeFilterPanel(columnKey) {
	const panel = elements.filterPanel;
	panel.style.left = "";
	panel.style.top = "";
	fitFilterPanel();
	const heading = columnKey ? [...document.querySelectorAll("#dataGrid thead th")].find((cell) => cell.dataset.columnKey === columnKey && cell.getClientRects().length) : null;
	const area = panel.offsetParent;
	if (!heading || !area) return;
	const place = filterPanelPlace({ heading: heading.getBoundingClientRect(), area: area.getBoundingClientRect(), panelWidth: panel.offsetWidth });
	if (!place) return;
	panel.style.left = `${place.left}px`;
	panel.style.top = `${place.top}px`;
	fitFilterPanel();
}

// fitFilterPanel keeps the panel's foot (Apply, Clear all filters) inside the
// window: a long value list scrolls within the panel instead.
function fitFilterPanel() {
	const panel = elements.filterPanel;
	const top = panel.getBoundingClientRect?.().top;
	if (!Number.isFinite(top) || !globalThis.innerHeight) return;
	panel.style.maxHeight = `${Math.max(240, Math.floor(globalThis.innerHeight - top - 12))}px`;
}

// Where Escape puts the keyboard: the grid when the panel was opened for a
// column (its heading, its menu or Alt+Down) or by a command run from a cell,
// else the toolbar's button.
let openedFromGrid = false;
export const filterPanelOpener = () => (openedFromGrid ? elements.grid : elements.filterButton);

// openColumnFilter opens the panel on a column from the keyboard, as its
// heading's filter button does, or says why that column has none.
export function openColumnFilter(column) {
	if (!column) return;
	if (isBlankSheetSource(state.source)) showToast("A blank sheet has no column filters");
	else if (!filterableColumns().some((item) => item.key === column.key)) showToast(`${column.label} cannot be filtered`);
	else openFilterPanel(column.key);
}

export function openFilterPanel(columnKey = "", filterIndex = -1) {
	if (!state.page) return;
	openedFromGrid = (Boolean(columnKey) && filterIndex < 0) || keyboardOnGrid();
	closeOtherPanels("filters");
	setStatus("");
	elements.filterPanel.hidden = false;
	placeFilterPanel(columnKey);
	elements.filterButton.classList.add("active");
	elements.filterButton.setAttribute?.("aria-expanded", "true");
	// Opening a column that already has ticked values shows those ticks.
	if (filterIndex < 0 && columnKey) filterIndex = state.filters.findIndex((filter) => filter.column === columnKey && filter.operator === "in_list");
	state.editingFilterIndex = filterIndex;
	// A date column shows the months a filter on it keeps, ticked.
	const dated = filterIndex < 0 && columnKey && knownColumns().find((column) => column.key === columnKey)?.type === "date";
	const ticked = dated ? tickedMonths(state.filters, columnKey) : null;
	replacing = ticked?.indexes || [];
	const editing = filterIndex >= 0 ? normalizedFilter(state.filters[filterIndex]) : null;
	if (editing) {
		elements.filterColumn.value = editing.column;
		renderFilterGroupOptions(editing.group);
	} else {
		renderFilterGroupOptions(ticked?.group || state.filters.at(-1)?.group || "group-1");
	}
	if (columnKey) elements.filterColumn.value = columnKey;
	else if (!editing) {
		// From the toolbar, start on the column being worked in rather than the first one.
		const current = state.page.columns[state.selection?.focusColumn]?.key;
		if (current && filterableColumns().some((column) => column.key === current)) elements.filterColumn.value = current;
	}
	updateFilterOperators();
	renderFilterSort();
	resetPickedValues(editing?.operator === "in_list" ? listValues(editing) : ticked?.months || []);
	// Opened from a column, words and months are offered to tick and amounts start on Greater than.
	const first = dated ? monthsOperator : columnKey && !editing ? firstFilterOperator(chosenColumn()?.type) : "";
	if (first === monthsOperator || (first === "in_list" && picksValues(chosenColumn()?.type))) {
		elements.filterOperator.value = first;
		elements.filterValue.value = "";
		updateSecondFilterValue();
		elements.filterHint.textContent = hintFor(chosenColumn().type);
	} else if (first === "greater_than") {
		elements.filterOperator.value = first;
		// The value box and its hint follow the condition, as when it is picked.
		updateFilterOperators();
		updateSecondFilterValue();
		elements.filterHint.textContent = hintFor(chosenColumn().type);
	}
	if (editing) {
		elements.filterOperator.value = editing.operator;
		// The value box suits the condition before its value goes in.
		updateFilterOperators();
		const columnType = knownColumns().find((item) => item.key === editing.column)?.type;
		elements.filterValue.value = editing.operator === "in_list" ? "" : filterValueText(editing.value || "", columnType);
		elements.filterValueTo.value = filterValueText(editing.valueTo || "", columnType);
		elements.filterHint.textContent = hintFor(columnType);
	}
	elements.applyFilter.textContent = editing || ticked ? "Update filter" : "Apply filter";
	elements.cancelFilterEdit.hidden = !editing && !ticked;
	// Loaded now, so the load queued while the panel was set up is not run too.
	// Opened from the toolbar, no column was asked for: the values of the one
	// it starts on are read only once the person asks for a list (clicks or
	// types in the value box, or picks a column or condition), so opening the
	// panel over a billion rows runs no query.
	clearTimeout(state.distinctValueTimer);
	if (columnKey || editing) loadDistinctFilterValues();
	else deferValueList();
	focusValues();
}

// replacing are the filters the months ticked replace, by their place, when
// the panel opened on a column that has some.
let replacing = [];
const replaced = () => (replacing.length ? replacing : state.editingFilterIndex >= 0 ? [state.editingFilterIndex] : []);

// focusValues puts the keyboard where the condition is filled in.
function focusValues() {
	if (!tickingMonths()) elements.filterValue.focus();
	else focusableValues().focus();
}

const focusableValues = () => (elements.filterListValues?.hidden === false ? elements.filterListValues : elements.filterPickAll);

export function closeFilterPanel() {
	state.distinctValueController?.abort();
	elements.filterPanel.hidden = true;
	openedFromGrid = false;
	elements.filterButton.classList.remove("active");
	elements.filterButton.setAttribute?.("aria-expanded", "false");
	state.editingFilterIndex = -1;
	replacing = [];
}

const chosenColumn = () => knownColumns().find((item) => item.key === elements.filterColumn.value);
const tickingMonths = () => elements.filterOperator.value === monthsOperator;
const picking = () => elements.filterOperator.value === "in_list" || tickingMonths();
// The conditions on offer: a date's years and months to tick come first.
const offeredOperators = (columnType) => (columnType === "date" ? [[monthsOperator, monthsLabel], ...operatorsFor(columnType)] : operatorsFor(columnType));

// Custom order… closes the panel, as the sort buttons do, and opens its dialog.
elements.sortCustom?.addEventListener("click", () => {
	const column = chosenColumn();
	closeFilterPanel();
	openSortOrder(column);
});

// The panel's sort buttons act on the column it is open for, named for its type.
export function renderFilterSort() {
	const column = chosenColumn();
	const words = sortWords(column?.type);
	const led = column ? sortedAs(state, column.key) : "";
	for (const [button, direction] of [[elements.sortAscending, "asc"], [elements.sortDescending, "desc"]]) {
		button.textContent = words[direction];
		button.title = column ? `Sort by ${column.label}, ${words[direction].toLowerCase()} (Shift+click to add it to the sort)` : "";
		button.setAttribute("aria-pressed", String(led === direction));
		setUnavailable(button, column && column.sortable === false ? `${column.label} cannot be sorted` : "");
	}
	if (elements.sortCustom) elements.sortCustom.hidden = !orderableColumn(column) || isBlankSheetSource(state.source);
	renderSortNote();
}

// A sort closes the panel, as a header menu does, so the next click lands on
// the grid; Shift+click, which adds a column to the sort, keeps it open.
function sortChosenColumn(direction, addToSort) {
	sortColumn(chosenColumn(), direction, addToSort);
	renderFilterSort();
	if (addToSort) return;
	const inPanel = elements.filterPanel.contains?.(document.activeElement);
	closeFilterPanel();
	if (inPanel) elements.grid.focus?.({ preventScroll: true });
}

// sortColumn sorts by one column, or with addToSort adds it after the other keys.
export function sortColumn(column, direction, addToSort = false) {
	if (!column) return;
	if (column.sortable === false) {
		showToast(`${column.label} cannot be sorted`);
		return;
	}
	recogniseCalendar(column);
	const words = hasCustomOrder(state.columnLayout, column.key) ? customWords(direction) : sortPhrase(column.type, direction);
	if (addToSort) {
		const next = sortWith(state, column.key, direction);
		if (!next) {
			showToast("Sort by at most four columns.");
			return;
		}
		Object.assign(state, next);
		actions.resetPaging(`Adding ${column.label} to the sort (${words})…`);
	} else {
		Object.assign(state, { sort: column.key, direction, thenBy: [] });
		actions.resetPaging(`Sorting by ${column.label} (${words})…`);
	}
}

const hintFor = (columnType) => (tickingMonths() ? "Tick the years and months to keep." : picking() ? "Tick the values to keep. ↓ goes to the list." : [filterHint(columnType, elements.filterOperator.value), relativeDatesNote(elements.filterOperator.value, elements.filterValue.value)].filter(Boolean).join(" "));

// updateFilterOperators fills the condition list for the chosen column and sets
// the value inputs to suit it, keeping the chosen condition when the new column offers it.
function updateFilterOperators() {
	if (!state.page || !elements.filterColumn.value) return;
	const column = knownColumns().find((item) => item.key === elements.filterColumn.value) || state.availableColumns[0];
	const previousOperator = elements.filterOperator.value;
	elements.filterOperator.replaceChildren();
	offeredOperators(column.type).forEach(([value, label]) => {
		const option = document.createElement("option");
		option.value = value;
		option.textContent = label;
		elements.filterOperator.append(option);
	});
	if ([...elements.filterOperator.options].some((option) => option.value === previousOperator)) {
		elements.filterOperator.value = previousOperator;
	}
	const inputType = picking() ? "search" : inputTypeFor(column.type, elements.filterOperator.value);
	elements.filterValue.type = inputType;
	elements.filterValueTo.type = inputType;
	elements.filterValue.step = isRollingDate(elements.filterOperator.value) ? "1" : inputType === "number" ? "any" : "";
	elements.filterValue.min = isRollingDate(elements.filterOperator.value) ? "1" : "";
	elements.filterValue.max = isRollingDate(elements.filterOperator.value) ? String(rollingMost(elements.filterOperator.value)) : "";
	// Amounts are typed as text (for 30% and 1,250) but still bring up a number keyboard.
	const amount = !picking() && ["number", "currency", "percent"].includes(column.type) && inputType === "text";
	for (const input of [elements.filterValue, elements.filterValueTo]) {
		if (amount) input.inputMode = "decimal";
		else input.removeAttribute("inputmode");
	}
	elements.filterValueTo.step = inputType === "number" ? "any" : "";
	updateSecondFilterValue();
	elements.filterHint.textContent = hintFor(column.type);
	scheduleDistinctFilterValues();
}

// updateSecondFilterValue shows the value inputs the chosen condition needs.
function updateSecondFilterValue() {
	const between = filterUsesRangeInput(elements.filterOperator.value);
	const valueRequired = filterNeedsValue(elements.filterOperator.value);
	elements.filterValueLabel.hidden = !valueRequired || tickingMonths();
	// Ticking replaces typing: the value box then searches the list.
	elements.filterValue.required = valueRequired && !picking();
	elements.filterPick.hidden = !picking();
	if (picking()) {
		elements.filterValue.type = "search";
		elements.filterValue.removeAttribute("list");
	} else elements.filterValue.setAttribute("list", "filterValueSuggestions");
	if (!valueRequired) elements.filterValue.value = "";
	elements.filterValueToLabel.hidden = !between;
	elements.filterValueTo.required = between;
	if (!between) elements.filterValueTo.value = "";
	elements.filterValueLabel.firstChild.textContent = picking() ? "Search values" : valueLabelFor(elements.filterOperator.value);
	scheduleDistinctFilterValues();
}

// renderSortChips shows each sort key as a chip: clicking it reverses that key,
// and its × removes it from the sort.
function renderSortChips() {
	const chips = sortChips(state, (key) => knownColumns().find((column) => column.key === key)?.label || key);
	if (!chips.length) return;
	const wrapper = document.createElement("span");
	wrapper.className = "filter-group-chip sort-chips";
	const label = document.createElement("strong");
	label.textContent = "Sort";
	wrapper.append(label);
	for (const chip of chips) {
		const ordered = hasCustomOrder(state.columnLayout, chip.column) ? " · custom order" : "";
		const element = document.createElement("span");
		element.className = "filter-chip sort-chip";
		const flip = document.createElement("button");
		flip.type = "button";
		flip.className = "filter-edit";
		flip.textContent = `${chip.text}${ordered}`;
		flip.title = chip.title;
		flip.setAttribute("aria-label", `${chip.spoken}${ordered.replace(" ·", ",")}. Reverse the sort`);
		flip.addEventListener("click", () => {
			Object.assign(state, sortWith(state, chip.column, chip.direction === "asc" ? "desc" : "asc"));
			actions.resetPaging("Reversing the sort…");
		});
		const remove = document.createElement("button");
		remove.type = "button";
		remove.textContent = "×";
		remove.title = "Remove from the sort";
		remove.setAttribute("aria-label", `Remove ${chip.spoken.replace(/^\d+\. /, "").replace(/, (ascending|descending)$/, "")} from the sort`);
		remove.addEventListener("click", () => {
			Object.assign(state, sortWithout(state, chip.column));
			actions.resetPaging("Updating the sort…");
		});
		element.append(flip, remove);
		wrapper.append(element);
	}
	elements.filterChips.append(wrapper);
}

// filterGroupName says over a group's chips how its filters combine: nothing
// for one filter alone, "All of" or "Any of" for several, and with several
// groups which one it is ("Group 2 · Any of").
export function filterGroupName(groups, index) {
	const { entries, logic } = groups[index];
	const combined = entries.length > 1 ? (logic === "or" ? "Any of" : "All of") : "";
	return [groups.length > 1 ? `Group ${index + 1}` : "", combined].filter(Boolean).join(" · ");
}

function renderFilterChips() {
	elements.filterChips.replaceChildren();
	// A pivot orders its own rows: the rows' sort does nothing there, so its
	// chip is not shown; the filters still apply to the pivot's rows.
	const pivotShown = Boolean(state.pivotResult) || isPivotActive(state.pivot) || Boolean(activeConnectedTable()?.pivotSheet);
	elements.filterChips.hidden = state.filters.length === 0 && (!state.sort || pivotShown);
	if (!pivotShown) renderSortChips();
	const groups = groupedFilters(state.filters);
	groups.forEach((group, groupIndex) => {
		const wrapper = document.createElement("span");
		wrapper.className = "filter-group-chip";
		const name = filterGroupName(groups, groupIndex);
		if (name) {
			const groupLabel = document.createElement("strong");
			groupLabel.textContent = name;
			wrapper.append(groupLabel);
		}
		group.entries.forEach(({ filter, index }) => {
			const column = knownColumns().find((item) => item.key === filter.column);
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
		elements.filterChips.append(wrapper);
		// One filter alone is cleared by its own ×.
		if (group.entries.length < 2) return;
		const clearGroup = document.createElement("button");
		clearGroup.type = "button";
		clearGroup.className = "filter-group-clear";
		clearGroup.textContent = "×";
		clearGroup.title = groups.length > 1 ? `Clear group ${groupIndex + 1}` : "Clear these filters";
		clearGroup.setAttribute("aria-label", groups.length > 1 ? `Clear filter group ${groupIndex + 1}` : "Clear these filters");
		clearGroup.addEventListener("click", () => {
			state.filters = state.filters.filter((filter) => normalizedFilter(filter).group !== group.group);
			actions.resetPaging("Clearing filter group…");
		});
		wrapper.append(clearGroup);
	});
}

// setStatus writes the panel's status line, which a screen reader reads out:
// how many values were found, how to list them, or what is wrong. A problem
// also marks the box it is about (WCAG 3.3.1), until another line replaces it.
function setStatus(text, problemIn = null) {
	for (const box of [elements.filterValue, elements.filterValueTo]) box.setAttribute?.("aria-invalid", String(box === problemIn));
	elements.filterValueStatus.classList?.toggle("problem", Boolean(problemIn));
	setLiveText(elements.filterValueStatus, text);
}

// refuseValue says what is wrong with a box and puts the keyboard in it.
// Suggestions still on their way would write over it, so they are given up;
// a list to tick still comes. Refused again for the same reason, it is said again.
function refuseValue(text, box = elements.filterValue) {
	if (!picking()) {
		clearTimeout(state.distinctValueTimer);
		state.distinctValueController?.abort();
	}
	elements.filterValueStatus.textContent = "";
	setStatus(text, box);
	box.focus();
}

// The line starts afresh once a box that was refused is typed in.
function clearProblem(event) {
	if (event.target.getAttribute?.("aria-invalid") === "true") setStatus("");
}

const valuesText = (count) => `${number.format(count)} ${count === 1 ? "value" : "values"}`;

// deferValueList clears the list shown for another column and says how to
// get this one's values.
function deferValueList() {
	state.distinctValueController?.abort();
	state.distinctValueController = null;
	elements.filterValueSuggestions.replaceChildren();
	if (picking()) renderValueList([], chosenColumn()?.type, "");
	offerValueList(tickingMonths());
	if (tickingMonths()) {
		setStatus("");
		return;
	}
	const listed = filterNeedsValue(elements.filterOperator.value) && suggestsValues(elements.filterOperator.value);
	setStatus(!listed ? "" : !picking() && valuesQuestion() ? askForValues : elements.filterValue.type === "date" ? "Type a date, or pick one from the calendar" : "Type in the box, click it or press ↓ to see values");
}

// Listing a column's values reads every row the other filters leave, however
// short the list, so on a very large table it asks first, and only when the
// list itself is wanted: List values, or the Down arrow. Until then the panel
// sorts and takes typed conditions with nothing in the way.
const otherFilters = () => state.filters.filter((_, index) => !replaced().includes(index));
const valuesQuestion = () => largeScanQuestion(valuesRead, { filters: otherFilters() });
const askForValues = "Type a value, or press ↓ in the box to list them";
const askToTick = "To type a value instead, choose another condition";

// offerValueList shows the button that lists the values while they are not
// read yet, in place of an empty list.
function offerValueList(due) {
	if (elements.filterListValues) elements.filterListValues.hidden = !due;
	elements.filterPick.classList?.toggle("unlisted", due);
}

// agreedToValues says whether the list may be read, asking where it should.
async function agreedToValues(requested) {
	const question = valuesQuestion();
	if (!question) return true;
	const waitForList = () => {
		if (picking()) renderValueList([], chosenColumn()?.type, "");
		else elements.filterValueSuggestions.replaceChildren();
		offerValueList(picking());
		setStatus(picking() ? askToTick : askForValues);
	};
	if (requested !== "list") {
		waitForList();
		return false;
	}
	const agreed = await askLargeScan(question);
	if (elements.filterPanel.hidden) return false;
	if (!agreed) waitForList();
	focusValues();
	return agreed;
}

// The rows each value in the list has, as last shown for one column under
// the other filters and the search, so a filter ticking them knows how many
// rows it keeps without counting them again.
let listedCounts = { context: "", counts: new Map() };
const countContext = (column, filters) => JSON.stringify([state.source, column, filters, state.search || "", state.search ? state.searchColumns || [] : [], activeConnectedTable()?.asOf || ""]);

function rememberListedCounts(context, values) {
	if (listedCounts.context !== context) listedCounts = { context, counts: new Map() };
	for (const item of values) listedCounts.counts.set(item.value === null || item.value === undefined ? "" : String(item.value), item.count);
}

// noteListedCount gives the matching-rows tile the count of a filter just
// ticked from the list, when the list showed every ticked value's count and
// the filter narrows the others (in a group of its own or one that keeps rows
// matching all its conditions): the tile then shows it, not Not counted.
function noteListedCount(filter, otherFilters, group) {
	if (filter.operator !== "in_list" || listedCounts.context !== countContext(filter.column, otherFilters)) return;
	const together = state.filters.filter((existing) => normalizedFilter(existing).group === group);
	if (together.length > 1 && (normalizedFilter(filter).groupLogic !== "and" || groupLogic(otherFilters, group) !== "and")) return;
	const rows = listedRowCount(listedCounts.counts, filter.values);
	if (rows !== null) noteKnownMatching(currentMatchingKey(), rows, "from the counts in the filter's list of values");
}

function scheduleDistinctFilterValues() {
	clearTimeout(state.distinctValueTimer);
	state.distinctValueTimer = setTimeout(loadDistinctFilterValues, 180);
}

// loadDistinctFilterValues suggests values for the chosen column from the full
// dataset, narrowed by the text typed so far and by the other active filters.
// For a typed condition (Equals, Contains) the list is only a suggestion, so
// it is read once the person asks for it (`requested`: a click in the value
// box, or "list" for List values or the Down arrow) or types; Is one of reads
// it at once, being the list to tick, unless the table is very large.
async function loadDistinctFilterValues(requested = false) {
	if (elements.filterPanel.hidden || !elements.filterColumn.value) return;
	if (!filterNeedsValue(elements.filterOperator.value)) {
		// Last month has no value box: a hint about typing in it goes.
		state.distinctValueController?.abort();
		state.distinctValueController = null;
		elements.filterValueStatus.textContent = "";
		return;
	}
	// A comparison's bound is typed: no list of values is read for it.
	if (!suggestsValues(elements.filterOperator.value)) {
		state.distinctValueController?.abort();
		state.distinctValueController = null;
		elements.filterValueSuggestions.replaceChildren();
		setStatus("");
		return;
	}
	// The count of a unique-rows view has no stored values to suggest.
	if (elements.filterColumn.value === uniqueRowsColumn) {
		setStatus("Type a number of rows");
		return;
	}
	const typed = elements.filterValue.value.trim();
	if (!picking() && !requested && !typed) {
		deferValueList();
		return;
	}
	const context = JSON.stringify([elements.filterColumn.value, picking() && elements.filterOperator.value, state.filters, state.editingFilterIndex, state.search, activeConnectedTable()?.asOf || ""]);
	const asked = JSON.stringify([context, typed]);
	// The same values already on their way are not asked for again.
	if (state.distinctValueController && state.distinctValueAsked === asked) return;
	// Typing while the column's values are still on their way waits for them:
	// a complete list is then narrowed here, with no second, slower search.
	const inFlight = state.distinctValueController && state.distinctValueWanted;
	if (inFlight && inFlight.context === context && typed.toLowerCase().includes(inFlight.search.toLowerCase())) {
		inFlight.again = true;
		return;
	}
	state.distinctValueController?.abort();
	const controller = new AbortController();
	state.distinctValueController = controller;
	state.distinctValueAsked = asked;
	const wanted = { context, search: typed, again: false };
	state.distinctValueWanted = wanted;
	try {
		const filters = otherFilters();
		const columnKey = elements.filterColumn.value;
		const months = tickingMonths();
		const search = months ? "" : elements.filterValue.value.trim();
		const request = {
			source: state.source, column: columnKey, search, filters, limit: months ? maximumMonths : picking() ? 100 : 50, ...(months ? { byMonth: true } : {}),
			// The rows the grid shows: its search narrows the values offered too.
			rowSearch: state.search || undefined, rowSearchColumns: state.search && state.searchColumns?.length ? state.searchColumns : undefined,
			calculatedColumns: calculatedColumnSpecs(state.calculatedColumns, state.worksheets),
		};
		// The values read before serve again: a sort, a menu opened again or a
		// longer search within a complete list runs no query.
		// The connection and pinned time travel beside the request, and the
		// values depend on them as well.
		const table = activeConnectedTable();
		const key = valueListKey({ ...request, connection: table?.connection || "", asOf: table?.asOf || "" });
		let result = valueListCache.find(key, search, request.limit);
		if (!result && !(await agreedToValues(requested))) return;
		if (controller.signal.aborted) return;
		if (!result) {
			setStatus("Loading values from Snowflake…");
			result = await api("/api/v1/distinct-values", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(request),
				signal: controller.signal,
				fallbackMessage: "Could not load values",
			});
			if (!controller.signal.aborted) valueListCache.remember(key, search, request.limit, result);
			if (!months && !filters.length && !state.search) noteListedValues(request.source, columnKey, result, { search, rows: state.exactCount ?? state.page?.approximateRows });
		}
		// Something was typed meanwhile: that is shown, just below.
		if (controller.signal.aborted || wanted.again) return;
		offerValueList(false);
		if (months) {
			renderMonthList(result.values || []);
			// Select all could not hold the keyboard until there was something to tick.
			if (!elements.filterPanel.contains?.(document.activeElement)) focusValues();
			const count = (result.values || []).filter((item) => item.value).length;
			setStatus(result.truncated ? `The latest ${number.format(count)} months · for earlier dates choose another condition` : `${number.format(count)} ${count === 1 ? "month has" : "months have"} rows`);
			return;
		}
		if (picking()) {
			rememberListedCounts(countContext(columnKey, filters), result.values || []);
			renderValueList(result.values || [], chosenColumn()?.type, search);
			setStatus(result.truncated ? `${number.format(result.values.length)} most common values · search for others` : valuesText(result.values?.length || 0));
			return;
		}
		elements.filterValueSuggestions.replaceChildren();
		for (const item of result.values || []) {
			const option = document.createElement("option");
			option.value = item.value ?? "";
			option.label = `${number.format(item.count)} rows`;
			elements.filterValueSuggestions.append(option);
		}
		setStatus(`${valuesText(result.values?.length || 0)}${result.truncated ? " · refine your search" : ""}`);
	} catch (error) {
		if (error.name !== "AbortError") setStatus(error.message);
	} finally {
		if (state.distinctValueController === controller) {
			state.distinctValueController = null;
			state.distinctValueWanted = null;
			// What was typed meanwhile: served from the list just read when it was
			// complete, or asked for now.
			if (wanted.again && !controller.signal.aborted) loadDistinctFilterValues();
		}
	}
}

export function registerFilterEvents() {
	registerPanel("filters", closeFilterPanel);
	elements.filterButton.addEventListener("click", () => {
		if (elements.filterPanel.hidden) openFilterPanel();
		else closeFilterPanel();
	});
	elements.closeFilter.addEventListener("click", closeFilterPanel);
	registerValueListEvents();
	registerReadNotes();
	// Refresh reads the table again, so its values are read again too.
	elements.refresh?.addEventListener("click", () => valueListCache.clear());
	for (const [button, direction] of [[elements.sortAscending, "asc"], [elements.sortDescending, "desc"]]) {
		button.addEventListener("click", (event) => sortChosenColumn(direction, event.shiftKey));
	}
	elements.filterColumn.addEventListener("change", () => {
		renderFilterSort();
		resetPickedValues();
		elements.filterValue.value = "";
		updateFilterOperators();
	});
	elements.filterOperator.addEventListener("change", () => {
		updateFilterOperators();
	});
	for (const box of [elements.filterValue, elements.filterValueTo]) box.addEventListener("input", clearProblem);
	elements.filterValue.addEventListener("input", () => {
		scheduleDistinctFilterValues();
		// The dates a rolling condition covers follow its count.
		if (isRollingDate(elements.filterOperator.value)) elements.filterHint.textContent = hintFor(chosenColumn()?.type);
	});
	// Asking for the list of the column the panel opened on reads its values.
	elements.filterValue.addEventListener("pointerdown", () => loadDistinctFilterValues(true));
	elements.filterValue.addEventListener("keydown", (event) => {
		if (event.key !== "ArrowDown" || event.altKey || event.ctrlKey || event.metaKey) return;
		// Down goes into the list of values to tick; the first asks for it, if
		// it is not there yet.
		if (picking() && enterValueList()) event.preventDefault();
		else loadDistinctFilterValues("list");
	});
	elements.filterListValues?.addEventListener("click", () => loadDistinctFilterValues("list"));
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
		const columnType = chosenColumn()?.type;
		if (["number", "currency", "percent"].includes(columnType) && filter.operator !== "in_list" && filterNeedsValue(filter.operator)) {
			for (const field of filterUsesRangeInput(filter.operator) ? ["value", "valueTo"] : ["value"]) {
				const parsed = parseFilterNumber(filter[field], columnType);
				if (parsed === null) {
					refuseValue(`"${filter[field]}" is not a number. Type a number such as 1250, 1,250 or 30%.`, field === "value" ? elements.filterValue : elements.filterValueTo);
					return;
				}
				filter[field] = parsed;
			}
		}
		const rolling = rollingProblem(filter.operator, filter.value);
		if (rolling) {
			refuseValue(rolling);
			return;
		}
		// The other filters, as the list of values was read under them.
		const others = otherFilters();
		let added = [filter];
		if (tickingMonths()) {
			const ticked = pickedValues();
			if (!ticked.length) {
				refuseValue(elements.filterListValues?.hidden === false ? "Choose List values to tick some, or another condition to type a date." : "Tick at least one month.", focusableValues());
				return;
			}
			added = monthFilters({ column: filter.column, months: ticked, group, groupLogic: filter.groupLogic, others });
			if (others.length + added.length > maximumFilters) {
				refuseValue(`That is ${added.length} separate runs of months, and at most ${maximumFilters} filters apply at once. Tick fewer, or choose Month of year is.`, focusableValues());
				return;
			}
		}
		if (filter.operator === "in_list") {
			pickSearchMatches(elements.filterValue.value);
			filter.value = "";
			filter.values = pickedValues();
			if (!filter.values.length || filter.values.length > maximumListValues) {
				refuseValue(elements.filterListValues?.hidden === false ? "Choose List values to tick some, or another condition to type one." : "Tick at least one value.");
				return;
			}
		}
		const replacedNow = replaced();
		if (!replacedNow.length && added.length === 1 && hasSameFilter(state.filters, added[0])) {
			elements.filterForm.reset();
			closeFilterPanel();
			showToast("That filter is already applied.");
			return;
		}
		const [{ group: into, groupLogic: logic }] = added;
		const wasEditing = replacedNow.length > 0;
		state.filters = others.map((existing) => normalizedFilter(existing).group === into ? { ...existing, group: into, groupLogic: logic } : existing);
		state.filters.splice(wasEditing ? replacedNow[0] : others.length, 0, ...added);
		noteListedCount(filter, others, group);
		elements.filterForm.reset();
		closeFilterPanel();
		actions.resetPaging(wasEditing ? "Updating filter in Snowflake…" : "Applying filter in Snowflake…");
	});
}
