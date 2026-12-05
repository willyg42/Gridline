// The Group panel (choose group columns and summaries), and loading, applying
// and clearing a grouping. The rules are in group-draft.js and the grid that
// shows the result is in grouped-grid.js; this file reads and writes the live
// state and the DOM.
import { api } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { closeOtherPanels, registerPanel } from "./panels.js";
import { isGroupingActive } from "./worksheet-state.js";
import {
	aggregateFunctions, dateBuckets, dimensionDisabled, dimensionFor, splitDimension, withBucket, draftFromGrouping, draftProblem, groupHint, groupableColumns, maximumGroupMeasures, numericColumns,
	reconcileMeasure, withDimension,
} from "./group-draft.js";

export const groupingActive = () => isGroupingActive(state.grouping);

function openGroupPanel() {
	if (!state.page) return;
	closeOtherPanels("group");
	state.groupDraft = draftFromGrouping(state.grouping, groupingActive());
	elements.groupPanel.hidden = false;
	elements.groupButton.classList.add("active");
	renderGroupPanel();
}

export function closeGroupPanel() {
	elements.groupPanel.hidden = true;
	elements.groupButton.classList.toggle("active", groupingActive());
}

function renderGroupPanel() {
	const draft = state.groupDraft || { dimensions: [], measures: [] };
	elements.groupDimensions.replaceChildren();
	groupableColumns(state.availableColumns).forEach((column) => {
		const label = document.createElement("label");
		label.className = "group-dimension";
		const checkbox = document.createElement("input");
		checkbox.type = "checkbox";
		const chosen = dimensionFor(draft.dimensions, column.key);
		checkbox.checked = Boolean(chosen);
		checkbox.disabled = dimensionDisabled(draft, column.key);
		checkbox.addEventListener("change", () => {
			draft.dimensions = withDimension(draft.dimensions, column.key, checkbox.checked);
			renderGroupPanel();
		});
		label.append(checkbox, document.createTextNode(column.label));
		if (column.type === "date" && chosen) {
			const bucket = document.createElement("select");
			bucket.className = "group-bucket";
			bucket.setAttribute("aria-label", `Group ${column.label} by`);
			bucket.append(new Option("Exact date", ""), ...dateBuckets.map(([value, text]) => new Option(text, value)));
			bucket.value = splitDimension(chosen).bucket;
			bucket.addEventListener("change", () => {
				draft.dimensions = withBucket(draft.dimensions, column.key, bucket.value);
				renderGroupPanel();
			});
			label.append(bucket);
		}
		elements.groupDimensions.append(label);
	});
	elements.groupMeasures.replaceChildren();
	draft.measures.forEach((measure, index) => elements.groupMeasures.append(buildGroupMeasureControl(measure, index)));
	elements.addGroupMeasure.disabled = draft.measures.length >= maximumGroupMeasures;
	elements.groupHint.textContent = groupHint(draft);
}

// buildGroupMeasureControl is one summary row: function, column, remove. The
// Pivot panel builds on it, so it is exported.
export function buildGroupMeasureControl(measure, index) {
	const row = document.createElement("div");
	row.className = "group-measure";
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
	remove.title = "Remove summary";
	remove.addEventListener("click", () => {
		state.groupDraft.measures.splice(index, 1);
		renderGroupPanel();
	});
	row.append(functionSelect, columnSelect, remove);
	return row;
}

// loadGrouping asks Snowflake for the grouped result of the applied grouping.
export async function loadGrouping() {
	if (!groupingActive() || !state.source) {
		state.groupResult = null;
		if (state.page) actions.render();
		return;
	}
	state.groupController?.abort();
	const controller = new AbortController();
	state.groupController = controller;
	const epoch = state.requestEpoch;
	actions.setLoading(true, "Grouping rows in Snowflake…");
	try {
		const result = await api("/api/v1/aggregate", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				source: state.source, search: state.search, filters: state.filters,
				calculatedColumns: state.calculatedColumns.map(({ key, name, expression, type }) => ({ key, name, expression, type })),
				dimensions: state.grouping.dimensions, measures: state.grouping.measures, limit: 500,
			}),
			signal: controller.signal,
			fallbackMessage: "Grouping failed",
		});
		if (controller.signal.aborted || epoch !== state.requestEpoch) return;
		state.groupResult = result;
		state.groupCollapsed = new Set();
		actions.render();
	} catch (error) {
		if (error.name !== "AbortError") actions.showToast(error.message);
	} finally {
		if (state.groupController === controller) {
			state.groupController = null;
			actions.setLoading(false);
		}
	}
}

function applyGrouping() {
	const draft = state.groupDraft;
	const problem = draftProblem(draft);
	if (problem) {
		elements.groupHint.textContent = problem;
		return;
	}
	state.grouping = structuredClone(draft);
	state.groupResult = null;
	state.pivotController?.abort();
	state.pivot = { rows: [], columns: [], measures: [] };
	state.pivotResult = null;
	elements.pivotButton.classList.remove("active");
	actions.persistWorkbook();
	closeGroupPanel();
	loadGrouping();
}

function clearGrouping() {
	state.groupController?.abort();
	state.grouping = { dimensions: [], measures: [] };
	state.groupResult = null;
	elements.groupButton.classList.remove("active");
	state.groupDraft = null;
	state.groupCollapsed = new Set();
	actions.persistWorkbook();
	closeGroupPanel();
	actions.render();
}

export function registerGroupingEvents() {
	registerPanel("group", closeGroupPanel);
	elements.groupButton.addEventListener("click", () => {
		if (elements.groupPanel.hidden) openGroupPanel();
		else closeGroupPanel();
	});
	elements.closeGroup.addEventListener("click", closeGroupPanel);
	elements.addGroupMeasure.addEventListener("click", () => {
		if (!state.groupDraft || state.groupDraft.measures.length >= maximumGroupMeasures) return;
		state.groupDraft.measures.push({ function: "count", column: "" });
		renderGroupPanel();
	});
	elements.applyGrouping.addEventListener("click", applyGrouping);
	elements.clearGrouping.addEventListener("click", clearGrouping);
	elements.exitGrouping.addEventListener("click", clearGrouping);
}
