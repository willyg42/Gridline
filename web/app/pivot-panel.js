// The Pivot panel (choose row and column fields, values, and a ranking rule),
// and loading, applying and clearing a pivot. The rules are in pivot-draft.js
// and the grid that shows the result is in pivot-grid.js; this file reads and
// writes the live state and the DOM.
import { api } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { closeOtherPanels, registerPanel } from "./panels.js";
import { isPivotActive } from "./worksheet-state.js";
import { aggregateFunctions, dateBuckets, dimensionLabel, numericColumns, reconcileMeasure, splitDimension } from "./field-keys.js";
import {
	decimalsFromInput, draftFromPivot, draftProblem, maximumPivotMeasures, measureFormat, measureLabel, normalizeMeasure, pivotFields, pivotHint,
	pivotMeasureFormats, placeField, rowRuleForControls, rowRuleFromControls, withoutMeasure,
} from "./pivot-draft.js";

export const pivotActive = () => isPivotActive(state.pivot);

// The bucket chosen for each date column in the field list, used when it is added.
const fieldBuckets = new Map();
const keyWithBucket = (column, bucket) => (bucket ? `${column}@${bucket}` : column);

// bucketSelect is the "group dates by" picker for a date field.
function bucketSelect(label, value, onChange) {
	const select = document.createElement("select");
	select.className = "pivot-bucket";
	select.setAttribute("aria-label", `Group ${label} by`);
	select.append(new Option("Exact date", ""), ...dateBuckets.map(([bucket, text]) => new Option(text, bucket)));
	select.value = value;
	select.addEventListener("change", () => onChange(select.value));
	select.addEventListener("mousedown", (event) => event.stopPropagation());
	return select;
}

// pivotMeasureLabel names a value of the applied (or drafted) pivot, such as "Sum of Net sales".
export const pivotMeasureLabel = (measure) => measureLabel(measure, state.availableColumns);

// pivotMeasureFormat is the cell format a value asks for, or null for automatic.
const pivotMeasureFormat = measureFormat;

function openPivotPanel() {
	if (!state.page) return;
	closeOtherPanels("pivot");
	state.pivotDraft = draftFromPivot(state.pivot, pivotActive());
	elements.pivotPanel.hidden = false;
	elements.pivotButton.classList.add("active");
	renderPivotPanel();
	elements.pivotFieldSearch.focus();
}

function closePivotPanel() {
	elements.pivotPanel.hidden = true;
	elements.pivotButton.classList.toggle("active", pivotActive());
}

function addPivotField(axis, key, targetIndex = null) {
	const draft = state.pivotDraft;
	const placed = placeField(draft, axis, key, targetIndex);
	if (!placed) return;
	if (placed.refused) {
		elements.pivotHint.textContent = placed.refused;
		return;
	}
	draft.rows = placed.rows;
	draft.columns = placed.columns;
	renderPivotPanel();
}

function renderPivotPanel() {
	const draft = state.pivotDraft || { rows: [], columns: [], measures: [] };
	elements.pivotFields.replaceChildren();
	for (const column of pivotFields(state.availableColumns, elements.pivotFieldSearch.value)) {
		const field = document.createElement("div");
		field.className = "pivot-field";
		field.draggable = true;
		const pickedKey = () => keyWithBucket(column.key, fieldBuckets.get(column.key) || "");
		field.addEventListener("dragstart", () => { state.pivotDraggedField = pickedKey(); });
		const name = document.createElement("span");
		name.textContent = column.label;
		const rowButton = document.createElement("button");
		rowButton.type = "button";
		rowButton.textContent = "Row";
		rowButton.title = `Add ${column.label} to rows`;
		rowButton.addEventListener("click", () => addPivotField("rows", pickedKey()));
		const columnButton = document.createElement("button");
		columnButton.type = "button";
		columnButton.textContent = "Column";
		columnButton.title = `Add ${column.label} to columns`;
		columnButton.addEventListener("click", () => addPivotField("columns", pickedKey()));
		field.append(name);
		if (column.type === "date") field.append(bucketSelect(column.label, fieldBuckets.get(column.key) || "", (bucket) => fieldBuckets.set(column.key, bucket)));
		field.append(rowButton, columnButton);
		elements.pivotFields.append(field);
	}
	for (const [axis, container] of [["rows", elements.pivotRows], ["columns", elements.pivotColumns]]) {
		container.replaceChildren();
		draft[axis].forEach((key, index) => {
			const item = document.createElement("div");
			item.className = "pivot-axis-field";
			item.draggable = true;
			item.addEventListener("dragstart", () => { state.pivotDraggedField = key; });
			item.addEventListener("dragover", (event) => event.preventDefault());
			item.addEventListener("drop", (event) => {
				event.preventDefault();
				event.stopPropagation(); // the axis zone's own drop would move the field to the end
				addPivotField(axis, state.pivotDraggedField, index);
			});
			const label = document.createElement("span");
			label.textContent = dimensionLabel(state.availableColumns, key);
			const remove = document.createElement("button");
			remove.type = "button";
			remove.textContent = "×";
			remove.title = `Remove ${label.textContent}`;
			remove.addEventListener("click", () => {
				draft[axis].splice(index, 1);
				renderPivotPanel();
			});
			const { column: baseKey, bucket } = splitDimension(key);
			const baseColumn = state.availableColumns.find((column) => column.key === baseKey);
			if (baseColumn?.type === "date") {
				label.textContent = baseColumn.label;
				item.append(label, bucketSelect(baseColumn.label, bucket, (next) => { draft[axis][index] = keyWithBucket(baseKey, next); renderPivotPanel(); }), remove);
			} else item.append(label, remove);
			container.append(item);
		});
	}
	elements.pivotMeasures.replaceChildren();
	draft.measures.forEach((measure, index) => elements.pivotMeasures.append(buildPivotMeasureControl(measure, index)));
	renderPivotRowRule(draft);
	elements.addPivotMeasure.disabled = draft.measures.length >= maximumPivotMeasures;
	elements.pivotHint.textContent = pivotHint(draft);
}

// buildPivotMeasureControl is a value row: function, column, number format,
// decimals and remove.
function buildPivotMeasureControl(measure, index) {
	normalizeMeasure(measure);
	const row = document.createElement("div");
	row.className = "pivot-measure";
	const functionSelect = document.createElement("select");
	aggregateFunctions.forEach(([value, label]) => functionSelect.append(new Option(label, value)));
	functionSelect.value = measure.function;
	const columnSelect = document.createElement("select");
	const numeric = numericColumns(state.availableColumns);
	columnSelect.append(new Option("Rows", ""));
	numeric.forEach((column) => columnSelect.append(new Option(column.label, column.key)));
	columnSelect.value = measure.column || "";
	const sync = () => {
		const reconciled = reconcileMeasure({ function: functionSelect.value, column: columnSelect.value }, numeric.map((column) => column.key));
		measure.function = reconciled.function;
		columnSelect.options[0].disabled = reconciled.rowsDisabled;
		columnSelect.value = reconciled.column;
		measure.column = reconciled.column;
	};
	functionSelect.addEventListener("change", sync);
	columnSelect.addEventListener("change", sync);
	sync();
	const remove = document.createElement("button");
	remove.type = "button";
	remove.textContent = "×";
	remove.title = "Remove value";
	row.append(functionSelect, columnSelect, remove);
	const format = document.createElement("select");
	for (const [value, label] of pivotMeasureFormats) format.append(new Option(label, value));
	format.value = measure.format;
	format.addEventListener("change", () => { measure.format = format.value; });
	const decimals = document.createElement("input");
	decimals.type = "number";
	decimals.min = "0";
	decimals.max = "6";
	decimals.placeholder = "Decimals";
	decimals.value = measure.decimals ?? "";
	decimals.addEventListener("change", () => { measure.decimals = decimalsFromInput(decimals.value); });
	row.insertBefore(format, remove);
	row.insertBefore(decimals, remove);
	remove.addEventListener("click", () => {
		Object.assign(state.pivotDraft, withoutMeasure(state.pivotDraft, index));
		renderPivotPanel();
	});
	return row;
}

function renderPivotRowRule(draft) {
	const rule = rowRuleForControls(draft);
	elements.pivotSortMeasure.replaceChildren(new Option("Default row order", "-1"));
	draft.measures.forEach((measure, index) => elements.pivotSortMeasure.append(new Option(pivotMeasureLabel(measure), String(index))));
	elements.pivotSortMeasure.value = rule ? String(rule.measureIndex) : "-1";
	elements.pivotSortDirection.value = rule?.direction || "desc";
	elements.pivotRankLimit.value = String(rule?.limit || 0);
	elements.pivotValueOperator.value = rule?.operator || "";
	elements.pivotValueThreshold.value = String(rule?.value || 0);
	elements.pivotSortMeasure.disabled = !draft.rows.length;
	for (const control of [elements.pivotSortDirection, elements.pivotRankLimit, elements.pivotValueOperator, elements.pivotValueThreshold]) control.disabled = !rule;
}

function updatePivotRowRule() {
	const draft = state.pivotDraft;
	if (!draft) return;
	draft.rowRule = rowRuleFromControls({
		measure: elements.pivotSortMeasure.value,
		direction: elements.pivotSortDirection.value,
		limit: elements.pivotRankLimit.value,
		operator: elements.pivotValueOperator.value,
		value: elements.pivotValueThreshold.value,
	}, draft.measures.length);
	renderPivotPanel();
}

// loadPivot asks Snowflake for the applied pivot.
export async function loadPivot() {
	if (!pivotActive() || !state.source) {
		state.pivotResult = null;
		if (state.page) actions.render();
		return;
	}
	state.pivotController?.abort();
	const controller = new AbortController();
	state.pivotController = controller;
	const epoch = state.requestEpoch;
	actions.setLoading(true, "Building pivot table in Snowflake…");
	try {
		const result = await api("/api/v1/pivot", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				source: state.source, search: state.search, filters: state.filters,
				calculatedColumns: state.calculatedColumns.map(({ key, name, expression, type }) => ({ key, name, expression, type })),
				rows: state.pivot.rows, columns: state.pivot.columns, measures: state.pivot.measures, rowRule: state.pivot.rowRule || undefined, limit: 500,
			}),
			signal: controller.signal,
			fallbackMessage: "Pivot table failed",
		});
		if (controller.signal.aborted || epoch !== state.requestEpoch) return;
		state.pivotResult = result;
		state.pivotCollapsed = new Set();
		actions.render();
	} catch (error) {
		if (error.name !== "AbortError") actions.showToast(error.message);
	} finally {
		if (state.pivotController === controller) {
			state.pivotController = null;
			actions.setLoading(false);
		}
	}
}

function applyPivot() {
	const draft = state.pivotDraft;
	const problem = draftProblem(draft);
	if (problem) {
		elements.pivotHint.textContent = problem;
		return;
	}
	state.pivot = structuredClone(draft);
	// A ranking orders row groups, so it means nothing without row fields.
	if (!state.pivot.rows.length) state.pivot.rowRule = null;
	state.pivotResult = null;
	actions.persistWorkbook();
	closePivotPanel();
	loadPivot();
}

function clearPivot() {
	state.pivotController?.abort();
	state.pivot = { rows: [], columns: [], measures: [] };
	state.pivotResult = null;
	state.pivotDraft = null;
	state.pivotCollapsed = new Set();
	actions.persistWorkbook();
	closePivotPanel();
	actions.render();
}

export function registerPivotEvents() {
	registerPanel("pivot", closePivotPanel);
	elements.pivotButton.addEventListener("click", () => {
		if (elements.pivotPanel.hidden) openPivotPanel();
		else closePivotPanel();
	});
	elements.closePivot.addEventListener("click", closePivotPanel);
	elements.pivotFieldSearch.addEventListener("input", renderPivotPanel);
	for (const control of [elements.pivotSortMeasure, elements.pivotSortDirection, elements.pivotRankLimit, elements.pivotValueOperator, elements.pivotValueThreshold]) {
		control.addEventListener("change", updatePivotRowRule);
	}
	elements.addPivotMeasure.addEventListener("click", () => {
		if (!state.pivotDraft || state.pivotDraft.measures.length >= maximumPivotMeasures) return;
		state.pivotDraft.measures.push({ function: "count", column: "" });
		renderPivotPanel();
	});
	for (const zone of [elements.pivotRows, elements.pivotColumns]) {
		zone.addEventListener("dragover", (event) => {
			event.preventDefault();
			zone.classList.add("drag-over");
		});
		zone.addEventListener("dragleave", () => zone.classList.remove("drag-over"));
		zone.addEventListener("drop", (event) => {
			event.preventDefault();
			zone.classList.remove("drag-over");
			addPivotField(zone.dataset.axis, state.pivotDraggedField);
		});
	}
	elements.applyPivot.addEventListener("click", applyPivot);
	elements.clearPivot.addEventListener("click", clearPivot);
	elements.exitPivot.addEventListener("click", clearPivot);
}
