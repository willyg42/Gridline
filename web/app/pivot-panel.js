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
	decimalsFromInput, draftFromPivot, draftProblem, fieldUsage, maximumPivotMeasures, measureFormat, measureLabel, normalizeMeasure, pivotFields, pivotHint,
	appliedShape, draftIsApplied, largeSourceRows, liveUpdateDelayMs, liveUpdateOn, pivotLayout, pivotMeasureFormats, placeField, showAsOptions, rowRuleForControls, rowRuleFromControls, tickField, untickField, withoutMeasure,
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

// Live update. The choice is remembered on this computer; until it is made, a
// source of 100 million rows or more stays manual.
const livePreferenceKey = "gridline:pivot-live";
let liveTimer = 0;

function liveUpdateEnabled() {
	let preference = "";
	try { preference = localStorage.getItem(livePreferenceKey) || ""; } catch { /* storage unavailable: use the default */ }
	return liveUpdateOn(preference, state.exactCount ?? state.page?.approximateRows);
}

// draftChanged redraws the panel and, with live update on, applies the draft
// shortly after the last change.
function draftChanged() {
	renderPivotPanel();
	clearTimeout(liveTimer);
	if (!liveUpdateEnabled()) return;
	liveTimer = setTimeout(() => {
		const draft = state.pivotDraft;
		if (!draft || draftProblem(draft) || draftIsApplied(draft, state.pivot)) return;
		applyPivot({ keepOpen: true });
	}, liveUpdateDelayMs);
}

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
	draftChanged();
}

// toggleFieldUse is the field list's checkbox: a number becomes a Sum in Values,
// anything else a row; unticking removes the field wherever it is used.
function toggleFieldUse(column, key, checked) {
	const draft = state.pivotDraft;
	if (!draft) return;
	const next = checked ? tickField(draft, column.key, key, numericColumns([column]).length > 0) : untickField(draft, column.key);
	if (next.refused) {
		renderPivotPanel();
		elements.pivotHint.textContent = next.refused;
		return;
	}
	Object.assign(draft, next);
	draftChanged();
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
		const tick = document.createElement("input");
		tick.type = "checkbox";
		tick.checked = Boolean(fieldUsage(draft, column.key));
		tick.setAttribute("aria-label", `Use ${column.label}`);
		tick.addEventListener("change", () => toggleFieldUse(column, pickedKey(), tick.checked));
		field.append(tick, name);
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
				draftChanged();
			});
			const { column: baseKey, bucket } = splitDimension(key);
			const baseColumn = state.availableColumns.find((column) => column.key === baseKey);
			if (baseColumn?.type === "date") {
				label.textContent = baseColumn.label;
				item.append(label, bucketSelect(baseColumn.label, bucket, (next) => { draft[axis][index] = keyWithBucket(baseKey, next); draftChanged(); }), remove);
			} else item.append(label, remove);
			container.append(item);
		});
	}
	elements.pivotMeasures.replaceChildren();
	draft.measures.forEach((measure, index) => elements.pivotMeasures.append(buildPivotMeasureControl(measure, index)));
	renderPivotRowRule(draft);
	const layout = pivotLayout(draft);
	elements.pivotGrandTotalRow.checked = layout.grandTotalRow;
	elements.pivotGrandTotalColumn.checked = layout.grandTotalColumn;
	elements.pivotSubtotals.checked = layout.subtotals;
	elements.addPivotMeasure.disabled = draft.measures.length >= maximumPivotMeasures;
	elements.pivotHint.textContent = pivotHint(draft);
	elements.pivotLive.checked = liveUpdateEnabled();
	elements.applyPivot.textContent = liveUpdateEnabled() ? "Apply" : "Update";
	if (!liveUpdateEnabled() && !localStorage.getItem(livePreferenceKey) && Number(state.exactCount ?? state.page?.approximateRows) >= largeSourceRows) elements.pivotHint.textContent = "Large source: automatic updates are off. Change fields, then click Update.";
}

// buildPivotMeasureControl is a value row: its name, a settings button and remove.
function buildPivotMeasureControl(measure, index) {
	normalizeMeasure(measure);
	const row = document.createElement("div");
	row.className = "pivot-measure";
	const name = document.createElement("span");
	name.textContent = pivotMeasureLabel(measure);
	name.title = name.textContent;
	const settings = document.createElement("button");
	settings.type = "button";
	settings.className = "pivot-measure-settings";
	settings.textContent = "⚙";
	settings.title = "Value settings";
	settings.setAttribute("aria-label", `Settings for ${name.textContent}`);
	settings.addEventListener("click", () => openValueSettings(measure));
	const remove = document.createElement("button");
	remove.type = "button";
	remove.textContent = "×";
	remove.title = "Remove value";
	remove.addEventListener("click", () => {
		Object.assign(state.pivotDraft, withoutMeasure(state.pivotDraft, index));
		draftChanged();
	});
	row.append(name, settings, remove);
	return row;
}

// openValueSettings edits one value live: each change is written to the draft
// value, and the panel is redrawn when the dialog closes.
function openValueSettings(measure) {
	const numeric = numericColumns(state.availableColumns);
	const dialog = elements.pivotValueDialog;
	elements.pivotValueFunction.replaceChildren(...aggregateFunctions.map(([value, label]) => new Option(label, value)));
	elements.pivotValueColumn.replaceChildren(new Option("Rows", ""), ...numeric.map((column) => new Option(column.label, column.key)));
	elements.pivotValueShowAs.replaceChildren(...showAsOptions.map(([value, label]) => new Option(label, value)));
	elements.pivotValueShowAs.value = measure.showAs;
	elements.pivotValueFormat.replaceChildren(...pivotMeasureFormats.map(([value, label]) => new Option(label, value)));
	elements.pivotValueFunction.value = measure.function;
	elements.pivotValueColumn.value = measure.column || "";
	elements.pivotValueFormat.value = measure.format;
	elements.pivotValueDecimals.value = measure.decimals ?? "";
	const sync = () => {
		const reconciled = reconcileMeasure({ function: elements.pivotValueFunction.value, column: elements.pivotValueColumn.value }, numeric.map((column) => column.key));
		measure.function = reconciled.function;
		measure.column = reconciled.column;
		elements.pivotValueColumn.options[0].disabled = reconciled.rowsDisabled;
		elements.pivotValueColumn.value = reconciled.column;
		measure.format = elements.pivotValueFormat.value;
		measure.showAs = elements.pivotValueShowAs.value;
		measure.decimals = decimalsFromInput(elements.pivotValueDecimals.value);
	};
	for (const control of [elements.pivotValueFunction, elements.pivotValueColumn, elements.pivotValueFormat, elements.pivotValueShowAs, elements.pivotValueDecimals]) control.onchange = sync;
	sync();
	dialog.onclose = () => draftChanged();
	dialog.showModal();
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
	draftChanged();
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

function applyPivot({ keepOpen = false } = {}) {
	clearTimeout(liveTimer);
	const draft = state.pivotDraft;
	const problem = draftProblem(draft);
	if (problem) {
		elements.pivotHint.textContent = problem;
		return;
	}
	state.pivot = appliedShape(draft);
	state.pivotResult = null;
	actions.persistWorkbook();
	if (!keepOpen) closePivotPanel();
	loadPivot();
}

function clearPivot() {
	clearTimeout(liveTimer);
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
		draftChanged();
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
	for (const [control, field] of [[elements.pivotGrandTotalRow, "grandTotalRow"], [elements.pivotGrandTotalColumn, "grandTotalColumn"], [elements.pivotSubtotals, "subtotals"]]) {
		control.addEventListener("change", () => {
			if (!state.pivotDraft) return;
			if (control.checked) delete state.pivotDraft[field];
			else state.pivotDraft[field] = false;
		});
	}
	elements.pivotLive.addEventListener("change", () => {
		try { localStorage.setItem(livePreferenceKey, elements.pivotLive.checked ? "on" : "off"); } catch { /* not remembered */ }
		draftChanged();
	});
	elements.applyPivot.addEventListener("click", () => applyPivot());
	elements.clearPivot.addEventListener("click", clearPivot);
	elements.exitPivot.addEventListener("click", clearPivot);
}
