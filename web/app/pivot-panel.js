// The Pivot panel (choose row and column fields, values, and a ranking rule),
// and loading, applying and clearing a pivot. The rules are in pivot-draft.js
// and the grid that shows the result is in pivot-grid.js; this file reads and
// writes the live state and the DOM.
import { sortOrdersEntry } from "./sort-order.js";
import { ruledKeys } from "./table-rules.js";
import { setLiveText } from "./live-text.js";
import { hideSmallGroups, keepLargestRows, leaveOutPartialPeriods, pivotPendingText } from "./pivot-grid.js";
import { api, measureIdentity, measureKeysFor, resolveMeasures } from "./globals.js";
import { setUnavailable } from "./availability.js";
import { elements } from "./elements.js";
import { dockPanel, footerChanged, openDocked, undockPanel } from "./docked-panels.js";
import { announce } from "./announce.js";
import { dismissToast } from "./toast.js";
import { recordFailure, recordQuestion, recordRun } from "./run-history.js";
import { drawnPivotCells, renderPivotTime } from "./page-render.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { editHistoryLimit, pushAction } from "./edit-history.js";
import { rowsInWords, valuesRead } from "./scan-rules.js";
import { blendPivot, comparedSource, otherTableColumns, otherTableName } from "./pivot-blend.js";
import { matchFields, requestRowRule } from "./pivot-blend-model.js";
import { agreedScanNoted, askLargeScan, largeScanQuestion } from "./scan-guard.js";
import { prepareMatrix } from "./pivot-matrix.js";
import { heldFromBefore, noteWait, pivotTiming, readBeforeAsked, stampReads } from "./pivot-timing.js";
import { leftOutOfPivotText, plainColumnName, restrictedLiftedText, restrictedPivotFields, restrictedPivotText, takenOutText } from "./pivot-restricted.js";
import { fieldName as restrictedFieldName, leaveOut, leftOutNow, pivotTables, setPivot } from "./pivot-put-back.js";
import { restrictedKeys, sharedRestrictions, searchScopeWithout } from "./restricted-columns.js";
import { automaticSearchColumnLimit, textTypes } from "./search-scope.js";
import { heldAnswer, rowsKeyOf, scopeOf } from "./pivot-scope.js";
import { heldPivot, holdPivot, keepResult, keptResult, noteRestored, pivotSnapshot, putBackHeld, recordPivotStep } from "./pivot-steps.js";
import { applyQueryDefinition, definitionOf, rememberLoadedQuery, showQueryDefinition, stopFollowingIfChanged } from "./query-history.js";
import { closeOtherPanels, registerPanel } from "./panels.js";
import { renderPivotCost } from "./freshness.js";
import { activeConnectedTable, activeWorksheet } from "./workbook-access.js";
import { firstBadNumber, numberBoxProblem } from "./number-boxes.js";
import { isPivotActive } from "./worksheet-state.js";
import { nextWorksheetNumber, uniqueWorksheetName } from "./worksheet-names.js";
import { describeFilter, filterHint, filterNeedsValue, filterUsesRangeInput, hasSameFilter, inputTypeFor, isRollingDate, operatorsFor, relativeDatesNote, rollingMost, typedFilter, valueLabelFor } from "./filter-model.js";
import { aggregateKey as measureKeyOf } from "./globals.js";
import { openNumberBands, registerNumberBands } from "./number-bands.js";
import { registerNumberLabels } from "./number-labels.js";
import { aggregateFunctions, timeRules, dateBuckets, fiscalBuckets, groupingWords, isFiscalBucket, months, withFiscalStart, dimensionLabel, numericColumns, pivotFieldUsable, reconcileMeasure, splitDimension, usesAnyField } from "./field-keys.js";

// warehouseFormulas says whether Snowflake works out calculated columns here,
// so a pivot can group by and summarize them.
const warehouseFormulas = () => state.page?.supportsWarehouseFormulas === true;
import {
	pivotCellCount, decimalsFromInput, defaultMeasureLabel, draftFromPivot, draftProblem, fieldUsage, maximumPivotMeasures, measureFormat, measureForField, addValueChoices, measureLabel, withAddedMeasure, measureName, normalizeMeasure, valueLimitMessage, withMeasureName, isStartingCount, pivotFields, pivotHint,
	appliedShape, draftIsApplied, restyledPivot, keepsRows, rankedField, toggleTopRows, topRowsActive, leafCap, largestLeafLimit, widerLimit, maximumPivotFilters, pivotFiltersForRequest, pivotValueRequest, withPivotFilter, largeSourceRows, liveUpdateDelayMs, liveUpdateOn, pivotLayout, pivotMeasureFormats, placeField, shareTolerance, siblingTolerance, showAsOptions, shownMeasureLabel, withoutCarriedSort, varianceChoice, rowRuleForControls, rowRuleFromControls, shownAsPercentage, thresholdText, tickField, draftOfColumns, untickField, withoutMeasure,
	addedKey, fieldGrouping, regroupField, regroupPlace, summaryForNewField, summaryType,
	ratioFields, timeShowAsNote, asFlatList, exactDateToGroup, fieldsNote, flatProblem, flatRows, sortBasisText,
} from "./pivot-draft.js";
import { keepShownRows, rankedHere } from "./pivot-shown-rule.js";
import { gaveWay, keptValues, noteBuilt, noteCountChosen } from "./pivot-starting-count.js";
import { changesParents, parentRequests } from "./pivot-parents.js";
import { otherProblem } from "./pivot-other.js";
import { closePivotFieldMenu, openPivotFieldMenu } from "./pivot-field-menu.js";
import { comparesSameDays, sameDaysRequest } from "./same-days.js";
import { fieldListMove, samePart } from "./pivot-field-keys.js";
import { addChange, addDifference, chartMeasuresAfter, comparePeriods, comparisonLabel, withoutDates, keptPeriodOf, moveMeasure, periodComparison, pivotFieldMenu, keepLatestPeriods, staleChangeName } from "./pivot-field-menu-model.js";
import { clearPivotSelection } from "./pivot-selection.js";
import { breakSheetReferences, restoreSheetReferences } from "./sheet-rename.js";
import { keptCollapsed } from "./pivot-rows.js";
import { manyValuesWarning, noteDistinct, notePivotGroups, uncheckedField, uncheckedWarning } from "./unique-fields.js";
import { statisticsDefinition } from "./column-stats-model.js";
import { calculatedColumnSpecs } from "./calculated-specs.js";
import { registerHideSmall, syncHideSmall } from "./small-groups.js";
import { cleanLatestPeriods, latestPeriodFilters, registerLatestPeriods } from "./latest-periods.js";
import { coveredSpans } from "./partial-periods.js";
import { onSettledChange } from "./typed-select.js";
import { number } from "./format.js";
import { knownSpans } from "./data-end.js";
import { suggestedDateBucket } from "./pivot-date-grouping.js";
import { periodsMark } from "./pivot-picked.js";

export const pivotActive = () => isPivotActive(state.pivot);

// The bucket chosen for each date column in the field list, used when it is added.
const fieldBuckets = new Map();
// The worksheet whose pivot the panel was last opened on.
let panelSheet = "";
const keyWithBucket = (column, bucket) => (bucket ? `${column}@${bucket}` : column);

// listBucket is the grouping the field list shows for a date: the one it was
// given here, else one that suits its dates (suggestedDateBucket).
function listBucket(column) {
	if (column.type !== "date") return fieldBuckets.get(column.key) ?? "";
	return fieldBuckets.get(column.key) ?? suggestedDateBucket(column.key, { spans: knownSpans(), filters: [...(state.filters || []), ...(state.pivotDraft?.filters || [])], rows: state.page?.rows });
}

// saySuggestedGrouping tells the person that a date just added from the list
// was grouped for them, and offers its exact dates in one step.
function saySuggestedGrouping(key) {
	const { column, bucket } = splitDimension(key);
	if (!bucket || fieldBuckets.has(column) || fieldGrouping(state.pivotDraft, column) !== bucket) return;
	// Settled from here: a later span does not change what the list shows.
	fieldBuckets.set(column, bucket);
	const label = state.availableColumns.find((item) => item.key === column)?.label || column;
	actions.showToast(`${label} is grouped by ${groupingWords(bucket)}, as its dates cover a long time`, { label: "Use exact dates", run: () => {
		if (!state.pivotDraft || !regroupField(state.pivotDraft, column, "")) return;
		fieldBuckets.set(column, "");
		draftChanged();
		announce(`${label} grouped by exact date`);
	} });
}

// bucketSelect is the "group dates by" picker for a date field.
function bucketSelect(label, value, onChange) {
	const select = document.createElement("select");
	select.className = "pivot-bucket";
	select.setAttribute("aria-label", `Group ${label} by`);
	const fiscalStart = state.pivotDraft?.fiscalStart || 1;
	select.append(new Option("Exact date", ""), ...dateBuckets.map(([bucket, text]) => new Option(text, bucket)), ...fiscalBuckets(fiscalStart).map(([bucket, text]) => new Option(text, bucket)));
	select.value = value;
	select.title = `Group ${label} by ${select.selectedOptions?.[0]?.text.toLowerCase() || "exact date"}`;
	// Typing a grouping's name must not redraw the panel at its first letter.
	onSettledChange(select, onChange);
	select.addEventListener("mousedown", (event) => event.stopPropagation());
	return select;
}

// pivotMeasureLabel names a value of the applied (or drafted) pivot, such as
// "Sum of Net sales" or "Sum of Net sales (Running total)", with how it is shown.
export const pivotMeasureLabel = (measure, measures = state.pivotDraft?.measures?.includes(measure) ? state.pivotDraft.measures : state.pivot?.measures) => shownMeasureLabel(measure, measures, state.availableColumns);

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
// focusAfterRemoving keeps the keyboard where a field was taken away: on the
// Remove button of the field that took its place (or the one before it), or,
// once the zone is empty, on the field's own button in the field list (Row,
// Column or its tick), to put it back, else on the field search; and it says
// what went.
function focusAfterRemoving(zone, index, message, { field = "", axis = "", fallback = null } = {}) {
	announce(message);
	const buttons = [...(zone.querySelectorAll?.("button[aria-label^='Remove ']") || [])];
	const next = buttons[Math.min(index, buttons.length - 1)];
	if (next) {
		next.focus?.();
		return;
	}
	const column = field ? splitDimension(field).column : "";
	const listed = column ? [...(elements.pivotFields?.querySelectorAll?.("[data-field-key]") || [])].find((item) => item.dataset?.fieldKey === column) : null;
	const part = axis === "rows" ? "button[data-part='rows']" : axis === "columns" ? "button[data-part='columns']" : "input[type='checkbox']";
	const target = listed?.querySelector?.(part) || listed?.querySelector?.("button, input") || fallback || elements.pivotFieldSearch;
	target?.focus?.();
}

// drawnShape is the rows and columns the panel last drew, to tell a date taken out.
let drawnShape = null;

function draftChanged() {
	const undated = withoutDates(drawnShape, state.pivotDraft, isDateColumn);
	if (undated) {
		state.pivotDraft = undated.draft;
		if (undated.changes) actions.showToast("The % change is removed: it compared one date period with the one before, and no date is left");
	}
	// A format, decimals or name shows at once: the numbers are already here.
	const restyled = restyledPivot(state.pivotDraft, state.pivot);
	// A share of a parent whose totals were not read is an update like any other.
	if (restyled && !(state.pivotResult && changesParents(restyled, state.pivot, state.pivotResult))) {
		// Undone with Ctrl+Z, as a format chosen from the toolbar is.
		pushAction(state.editUndo, { label: "Format pivot value", domain: "pivotStyle", previous: structuredClone(state.pivot.measures), next: structuredClone(restyled.measures) }, editHistoryLimit);
		state.editRedo = [];
		state.pivot = restyled;
		actions.persistWorkbook();
		actions.render();
	}
	renderPivotPanel();
	showPicked();
	clearTimeout(liveTimer);
	if (!liveUpdateEnabled()) return;
	liveTimer = setTimeout(() => {
		const draft = state.pivotDraft;
		if (!draft || draftProblem(draft) || draftIsApplied(draft, state.pivot)) return;
		applyPivot({ keepOpen: true, byItself: true });
	}, liveUpdateDelayMs);
}

// showPicked puts the fields chosen so far on a pivot sheet that has no pivot
// yet, where the pivot will be.
function showPicked() {
	if (state.page && !state.pivotResult && !pivotActive() && activeConnectedTable()?.pivotSheet) actions.render();
}

// insertPivotSheet puts a new pivot on a worksheet of its own beside the data,
// and opens the panel there once the new worksheet has its columns.
// A worksheet made for a pivot, or with charts, is already a pivot worksheet
// (its pivot may not be built yet, or removed); the panel edits it in place
// instead of inserting another.
export const isPivotSheet = () => Boolean(activeConnectedTable()?.pivotSheet) || (activeWorksheet()?.objects || []).some((object) => object.type === "chart" && !object.config?.cells);

async function insertPivotSheet() {
	closeOtherPanels("pivot");
	actions.insertPivotWorksheet();
	const sheetId = state.activeWorksheetId;
	for (let waited = 0; !state.page && waited < 15000; waited += 100) await new Promise((resolve) => setTimeout(resolve, 100));
	if (state.page && state.activeWorksheetId === sheetId) openPivotPanel();
}

// openPivotWith puts a new pivot of these columns of the table beside it, for a
// chart of them: numbers added up in Values, and text and dates in Rows. It
// builds as any change to the panel does, so a very large table waits for
// Update. The answer is the names placed and whether it waits, or null when
// the panel did not open. `everyRow` says the rows on screen are all there are.
export async function openPivotWith(keys, { everyRow = false } = {}) {
	await insertPivotSheet();
	const draft = state.pivotDraft;
	if (elements.pivotPanel.hidden || !draft || pivotActive()) return null;
	const { draft: next, placed } = draftOfColumns(draft, keys.map((key) => offered().find((column) => column.key === key)).filter((column) => column && pivotFieldUsable(column, warehouseFormulas())), {
		isNumber: (column) => numericColumns([column], warehouseFormulas()).length > 0,
		// Rows of one day at the top of a large table say nothing of its span.
		bucketOf: (column) => listBucket(column) || (everyRow || column.type !== "date" || knownSpans().some((span) => span?.column === column.key) || (state.filters || []).some((filter) => filter.column === column.key) ? "" : "month"),
	});
	Object.assign(draft, next);
	if (placed.length) draftChanged();
	return {
		rows: draft.rows.map((key) => dimensionLabel(state.availableColumns, key)),
		values: placed.some((column) => numericColumns([column], warehouseFormulas()).length) || draft.rows.length ? draft.measures.map((measure) => pivotMeasureLabel(measure)) : [],
		waits: !liveUpdateEnabled(),
	};
}

// buildPivotNow builds what the open panel holds, as Update does, the question
// before a very large read included. The answer says whether it was begun; the
// figures come after.
export async function buildPivotNow() {
	if (!state.pivotDraft || draftProblem(state.pivotDraft)) return false;
	return new Promise((resolve) => {
		applyPivot({ keepOpen: true, begun: () => resolve(true) }).then(() => resolve(false));
	});
}

// openPivotSettings opens the Pivot panel on the pivot shown, as the Pivot
// button does there.
export function openPivotSettings() {
	if (elements.pivotPanel.hidden) openPivotPanel();
}

// startFilterOn fills the panel's filter form in for one field, ready for a value.
function startFilterOn(key) {
	elements.pivotFilterColumn.value = splitDimension(key).column;
	refreshFilterForm();
	suggestFilterValues();
	(elements.pivotFilterValue.hidden ? elements.pivotFilterOperator : elements.pivotFilterValue).focus();
}

// openPivotFieldFilter is Alt+Down on the pivot: the Pivot panel, at a filter
// on the field the cell belongs to, as it opens a column's filter on a table.
export function openPivotFieldFilter(key) {
	openPivotSettings();
	if (!key || elements.pivotPanel.hidden) return false;
	startFilterOn(key);
	announce(`Filter the pivot on ${filterColumns().find((item) => item.key === splitDimension(key).column)?.label || splitDimension(key).column}, in the Pivot panel`);
	return true;
}

// openPivotValueSettings opens the settings of one of the pivot's values.
// Opened from the grid (right-click › Number format…), it goes back there
// when done, closing the panel it opened for it, as a spreadsheet's value
// settings do.
export function openPivotValueSettings(index) {
	const panelWasOpen = !elements.pivotPanel.hidden;
	openPivotSettings();
	const measure = state.pivotDraft?.measures?.[index];
	if (!measure) return;
	openValueSettings(measure);
	elements.pivotValueDialog?.addEventListener?.("close", () => {
		if (!panelWasOpen) closePivotPanel();
		elements.grid.focus({ preventScroll: true });
	}, { once: true });
}

function openPivotPanel() {
	if (!state.page) return;
	closeOtherPanels("pivot");
	// Changes left without Update on this worksheet are still waiting.
	const kept = state.pivotPendingDraft?.sheetId === state.activeWorksheetId && state.pivotPendingDraft.pivot === JSON.stringify(state.pivot) ? state.pivotPendingDraft.draft : null;
	const hadPending = Boolean(state.pivotPendingDraft);
	state.pivotPendingDraft = null;
	// The banner's "changes waiting" goes: the panel now shows them.
	if (hadPending) queueMicrotask(() => actions.render());
	state.pivotDraft = kept || draftFromPivot(state.pivot, pivotActive());
	// The other table compared with is this pivot's own, not the last one's.
	elements.pivotOtherSource.dataset.chosen = comparedSource(state.pivotDraft) || "";
	elements.pivotPanel.hidden = false;
	dockPanel(elements.pivotPanel);
	elements.pivotButton.classList.add("active");
	elements.pivotButton.setAttribute("aria-expanded", "true");
	// What a layout choice changed was said when it was made.
	flatChanged = "";
	latestChanged = false;
	// Each opening starts with every field listed, not the last search.
	elements.pivotFieldSearch.value = "";
	if (panelSheet !== state.activeWorksheetId) {
		// Another pivot: the groupings and filter field picked for the last one
		// are not its own.
		panelSheet = state.activeWorksheetId;
		fieldBuckets.clear();
		filterColumnSignature = "";
		elements.pivotFilterColumn.replaceChildren();
	}
	clearFilterForm();
	renderPivotPanel();
	elements.pivotFieldSearch.focus();
}

// unappliedDraft says whether a draft holds changes Update would apply: one
// that can be applied and differs from the pivot shown, or any that can be
// applied when no pivot is built yet.
function unappliedDraft(draft) {
	if (!draft || !state.pivot || draftProblem(draft)) return false;
	const unbuilt = !state.pivot.rows?.length && !state.pivot.columns?.length;
	return unbuilt || !draftIsApplied(draft, state.pivot);
}

// state.pivotPendingDraft is a draft the panel was closed on before Update: changes are
// kept for its worksheet, as a field list with updates deferred keeps them,
// and opening the panel there again shows them still waiting.

function closePivotPanel() {
	if (elements.pivotValueDialog?.open) elements.pivotValueDialog.close();
	const draft = state.pivotDraft;
	const wasOpen = !elements.pivotPanel.hidden;
	state.pivotPendingDraft = null;
	if (wasOpen && unappliedDraft(draft)) {
		const sheetId = state.activeWorksheetId;
		// Kept against the pivot as it is: a change made meanwhile (a sort from the
		// grid, an undo) means the kept changes no longer apply to it.
		state.pivotPendingDraft = { sheetId, draft, pivot: JSON.stringify(state.pivot) };
		queueMicrotask(() => actions.render());
		actions.showToast("Pivot changes not applied yet: they are kept in the Pivot panel", {
			label: "Update",
			run: () => {
				if (state.activeWorksheetId !== sheetId || state.pivotPendingDraft?.draft !== draft || state.pivotPendingDraft.pivot !== JSON.stringify(state.pivot)) return;
				state.pivotDraft = draft;
				state.pivotPendingDraft = null;
				applyPivot();
			},
		});
	}
	elements.pivotPanel.hidden = true;
	if (wasOpen) queueMicrotask(showPicked);
	undockPanel(elements.pivotPanel);
	elements.pivotButton.classList.toggle("active", pivotActive());
	elements.pivotButton.setAttribute("aria-expanded", "false");
}

// addFromList adds a field of the list to an axis. A date there by month of
// year on the other axis stays, with its years beside it, and the message
// offers to move it instead.
function addFromList(axis, key, targetIndex = null) {
	const added = addedKey(state.pivotDraft, axis, key);
	addPivotField(axis, added, targetIndex);
	saySuggestedGrouping(added);
	if (added === key || !state.pivotDraft[axis].includes(added)) return;
	const label = dimensionLabel(state.availableColumns, key);
	actions.showToast(`${dimensionLabel(state.availableColumns, added)} added to ${axis === "rows" ? "Rows" : "Columns"}, beside ${label}`, { label: "Move it instead", run: () => {
		if (!state.pivotDraft) return;
		state.pivotDraft[axis] = state.pivotDraft[axis].filter((item) => item !== added);
		addPivotField(axis, key);
	} });
}

// dropPivotField puts the dragged field on an axis: added when it came from
// the field list, moved when it came from the other box.
function dropPivotField(axis, targetIndex = null) {
	(state.pivotDraggedFromList ? addFromList : addPivotField)(axis, state.pivotDraggedField, targetIndex);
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
	announce(`${dimensionLabel(state.availableColumns, key)} added to ${axis}`);
	// A number in Rows is kept, as asked, but is often meant as a value: the
	// message offers to move it there.
	const { column: columnKey, bucket } = splitDimension(key);
	const column = state.availableColumns.find((candidate) => candidate.key === columnKey);
	if (axis === "rows" && !bucket && column && numericColumns([column], warehouseFormulas()).length && pivotFieldUsable(column, warehouseFormulas()) && draft.rows.includes(key)) {
		actions.showToast(`${column.label} is a number field, added to Rows: each of its values is a row. Its ⋯ menu groups it into bands`, { label: "Use as a value instead", run: () => addValueFromField(key) });
	}
}

// builtMeasures are the values of the pivot on screen that adding one leaves,
// if there is one: a count nobody asked for gives way.
const builtMeasures = () => (state.pivotResult ? keptValues(state.activeWorksheetId, state.pivot?.measures) : []);

// afterAddedValue follows a value added to `before`: a count of rows chosen is
// the person's own, and one that was on screen and gave way is named, with a
// way to have it back.
function afterAddedValue(before) {
	const { measures } = state.pivotDraft;
	const sheet = state.activeWorksheetId;
	if (measures.length === 1 && isStartingCount(measures[0]) && measures[0] !== before[0]) noteCountChosen(sheet);
	if (!gaveWay(before, measures, state.pivotResult ? state.pivot?.measures : [])) return;
	const [count] = before;
	actions.showToast(`${pivotMeasureLabel(measures[0], measures)} took the place of Count of Rows, which the pivot started with`, { label: "Keep the count", run: () => {
		const draft = state.pivotDraft;
		if (!draft || state.activeWorksheetId !== sheet || draft.measures.some(isStartingCount) || draft.measures.length >= maximumPivotMeasures) return;
		noteCountChosen(sheet);
		draft.measures = [{ ...count }, ...draft.measures];
		// A Top N or sort by a value goes on being by the same one.
		if (Number.isInteger(draft.rowRule?.measureIndex)) draft.rowRule = { ...draft.rowRule, measureIndex: draft.rowRule.measureIndex + 1 };
		draftChanged();
		announce("Count of Rows added to values");
	} });
}

// addValueFromField is a field dropped on Values: the sum of a number field or
// a count of anything else. A field dragged out of Rows or Columns moves.
function addValueFromField(key) {
	const draft = state.pivotDraft;
	if (!draft || !key) return;
	const { column: columnKey } = splitDimension(key);
	const column = state.availableColumns.find((candidate) => candidate.key === columnKey);
	if (!column || !pivotFieldUsable(column, warehouseFormulas())) {
		elements.pivotHint.textContent = "A calculated column is worked out in the browser here, so it cannot be summarized as a value.";
		return;
	}
	if (draft.measures.length >= maximumPivotMeasures) {
		elements.pivotHint.textContent = valueLimitMessage;
		return;
	}
	// The same field may be a value more than once, as Sum and as its % change.
	const measure = measureForField(columnKey, numericColumns([column], warehouseFormulas()).length > 0, summaryType(column));
	draft.rows = draft.rows.filter((item) => item !== key);
	draft.columns = draft.columns.filter((item) => item !== key);
	const before = draft.measures;
	draft.measures = withAddedMeasure(before, measure, builtMeasures());
	draftChanged();
	announce(`${column.label} added to values`);
	afterAddedValue(before);
}

const isDateColumn = (key) => state.availableColumns.find((column) => column.key === key)?.type === "date";

// fieldMenuButton is the ⋯ button that offers every move dragging can make.
// index is the field's position in rows, columns or values.
function fieldMenuButton(place, keyOf, label, index = 0, { dateField = false } = {}) {
	const button = document.createElement("button");
	button.type = "button";
	button.className = "pivot-field-menu";
	button.textContent = "⋯";
	button.title = place === "values" ? "Compare with another value, show its % change, move or remove" : "Move or remove";
	button.setAttribute("aria-label", `Move ${label}`);
	button.setAttribute("aria-haspopup", "menu");
	button.dataset.place = place;
	button.dataset.index = String(index);
	button.addEventListener("click", () => openPivotFieldMenu(button, label, pivotFieldMenu(state.pivotDraft, place, keyOf(), index, { dateField, isDate: isDateColumn, isNumber: (column) => numericColumns(state.availableColumns.filter((item) => item.key === column), true).length > 0, hasDates: offered().some((column) => column.type === "date"), fieldLabel: (column) => dimensionLabel(state.availableColumns, column), labelOf: (measure) => pivotMeasureLabel(measure) }), (id) => runFieldMove(id, place, keyOf(), index)));
	return button;
}

// openMenuOnRightClick gives a field the same menu under the right mouse button.
function openMenuOnRightClick(item, button) {
	item.addEventListener("contextmenu", (event) => {
		event.preventDefault();
		button.click();
	});
}

function runFieldMove(id, place, key, index) {
	const draft = state.pivotDraft;
	if (!draft) return;
	// The field's new home, so the keyboard stays on it after the panel redraws.
	let home = [place, index];
	// A date added by month in one step: the field list shows that grouping too.
	if (id === "rows@month" || id === "columns@month") {
		const axis = id.split("@")[0];
		const { column } = splitDimension(key);
		const monthly = keyWithBucket(column, "month");
		fieldBuckets.set(column, "month");
		addPivotField(axis, monthly);
		home = [axis, draft[axis].indexOf(monthly)];
	} else if (/^(rows|columns)@(year|monthofyear)$/.test(id)) {
		const [axis, bucket] = id.split("@");
		const yearly = keyWithBucket(splitDimension(key).column, bucket);
		addPivotField(axis, yearly);
		home = [axis, draft[axis].indexOf(yearly)];
	} else if (id === "rows" || id === "columns") {
		addPivotField(id, key);
		if (place === "list") saySuggestedGrouping(key);
		home = [id, draft[id].indexOf(key)];
	} else if (id === "values") {
		addValueFromField(key);
		home = ["values", draft.measures.length - 1];
	} else if (id === "filters") {
		startFilterOn(key);
		return;
	} else if (id === "compare") {
		compareInDraft(key);
	} else if (id === "bands" && place === "list") {
		// Where it is placed already, or into Rows once the bands are chosen.
		const { column } = splitDimension(key);
		const axis = ["rows", "columns"].find((each) => draft[each].some((item) => splitDimension(item).column === column));
		const at = axis ? draft[axis].findIndex((item) => splitDimension(item).column === column) : -1;
		openNumberBands(axis ? draft[axis][at] : column, (bucket) => {
			if (axis) groupNumber(axis, at, bucket);
			else if (bucket) addPivotField("rows", keyWithBucket(column, bucket));
		});
		return;
	} else if (id === "bands") {
		openNumberBands(key, (bucket) => groupNumber(place, index, bucket));
		return;
	} else if (id === "unband") {
		groupNumber(place, index, "");
	} else if (id === "latest" || id === "everyPeriod") {
		state.pivotDraft = keepLatestPeriods(draft, id);
		draftChanged();
		announce(id === "latest" ? "Only the latest two whole periods are kept" : "Every period is kept");
	} else if (id === "change") {
		Object.assign(draft, addChange(draft, index, isDateColumn));
		draftChanged();
		announce(`${pivotMeasureLabel(draft.measures[index + 1])} added to values`);
		home = ["values", index + 1];
	} else if (/^(percentDiff|diff)FromValue:/.test(id)) {
		const { at, ...changed } = addDifference(draft, index, id, (measure) => pivotMeasureLabel(measure)) || { at: index };
		Object.assign(draft, changed);
		draftChanged();
		announce(`${pivotMeasureLabel(draft.measures[at])} added to values`);
		home = ["values", at];
	} else if (id === "settings") {
		openValueSettings(draft.measures[index]);
		return;
	} else if (id === "up" || id === "down") {
		const offset = id === "up" ? -1 : 1;
		if (place === "values") {
			Object.assign(draft, moveMeasure(draft, index, offset));
			draftChanged();
		} else addPivotField(place, key, index + offset);
		home = [place, index + offset];
	} else if (id === "remove") {
		if (place === "values") Object.assign(draft, withoutMeasure(draft, index));
		else removeAxisField(place, index);
		draftChanged();
		home = [place, Math.max(0, index - 1)];
	}
	(elements.pivotPanel.querySelector(`.pivot-field-menu[data-place="${home[0]}"][data-index="${home[1]}"]`) || elements.pivotFieldSearch).focus();
}

// groupNumber groups the number at one place into bands, or ungroups it ("").
function groupNumber(axis, index, bucket) {
	const draft = state.pivotDraft;
	if (!draft || !regroupPlace(draft, axis, index, bucket)) return;
	draftChanged();
	announce(`${axis === "rows" ? "Rows" : "Columns"} now by ${dimensionLabel(state.availableColumns, draft[axis][index])}`);
	elements.pivotPanel.querySelector(`.pivot-field-menu[data-place="${axis}"][data-index="${index}"]`)?.focus();
}

function removeAxisField(axis, index) {
	const draft = state.pivotDraft;
	const [key] = draft[axis].splice(index, 1);
	if (axis === "rows" && draft.rowRule?.field === key) draft.rowRule = null;
}

// layoutNote writes the line under a layout choice: why it cannot be made, or
// what making it changed.
function layoutNote(note, text) {
	if (!note) return;
	note.textContent = text;
	note.hidden = !text;
}

// What choosing "Sort as one list" or "Keep only the latest" turned on, said
// under it while that still holds.
let flatChanged = "";
let latestChanged = false;

// syncFlatRows says when "Sort as one list" applies, or why it cannot. What it
// needs of the layout, ticking it sets.
function syncFlatRows(draft) {
	if (!elements.pivotFlatRows) return;
	const flat = flatRows(draft);
	elements.pivotFlatRows.checked = flat;
	const why = flatProblem(draft);
	setUnavailable(elements.pivotFlatRows, why && `Sort as one list ${why}`);
	if (!flat) flatChanged = "";
	const unsorted = flat && !rowRuleForControls(draft) ? "Click a value's heading in the grid to sort the list by it." : "";
	layoutNote(elements.pivotFlatRowsNote, why ? `Sort as one list ${why}.` : [flatChanged && `Sort as one list ${flatChanged}.`, unsorted].filter(Boolean).join(" "));
}

// syncLatestPeriods is the same for the latest whole periods.
function syncLatestPeriods(draft) {
	if (!elements.pivotLatestPeriods) return;
	const grouped = [...draft.rows, ...draft.columns].some((key) => keptPeriodOf(draft, splitDimension(key).column));
	const latest = draft.wholePeriods ? cleanLatestPeriods(draft.latestPeriods) : 0;
	const why = grouped ? "" : "Group a date field by week, month, quarter or year first";
	// With no date to keep whole periods of, neither control shows a setting.
	if (why) elements.pivotWholePeriods.checked = false;
	elements.pivotLatestPeriods.value = (!why && latest) || "";
	setUnavailable(elements.pivotWholePeriods, why);
	setUnavailable(elements.pivotLatestPeriods, why);
	if (!latest) latestChanged = false;
	layoutNote(elements.pivotLatestPeriodsNote, why ? `To keep whole periods only: ${why[0].toLowerCase()}${why.slice(1)}.` : latestChanged ? "Leave out partial periods was turned on, as this needs it." : "");
}

// setLayoutOption changes how the pivot is drawn. The numbers are already here,
// so a pivot in force changes at once, without another query.
function setLayoutOption(field, value) {
	setLayoutOptions({ [field]: value });
}

function setLayoutOptions(options) {
	if (!state.pivotDraft) return;
	const previous = pivotSnapshot();
	// The numbers are the same, so undoing it reads nothing.
	keepResult();
	if (pivotActive()) state.pivot = { ...state.pivot };
	for (const pivot of [state.pivotDraft, ...(pivotActive() ? [state.pivot] : [])]) {
		for (const [field, value] of Object.entries(options)) {
			if (value === undefined) delete pivot[field];
			else pivot[field] = value;
		}
	}
	const layout = pivotLayout(state.pivotDraft);
	elements.pivotLayoutForm.value = layout.layout;
	elements.pivotSubtotals.checked = layout.subtotals;
	setUnavailable(elements.pivotSubtotalsAt, layout.subtotals ? "" : "Turn on Subtotals first");
	syncFlatRows(state.pivotDraft);
	if (!pivotActive()) return;
	recordPivotStep("Pivot layout", previous);
	actions.persistWorkbook();
	if (state.pivotResult) actions.render();
}

// setFlatRows is "Sort as one list": ticking it also sets the layout it needs
// and says what that changed; unticking it leaves the layout as it is.
function setFlatRows(on) {
	if (!on || !state.pivotDraft) {
		setLayoutOptions({ flat: undefined });
		return;
	}
	const { layout, changed } = asFlatList(state.pivotDraft);
	flatChanged = changed;
	setLayoutOptions(layout);
}

// toggleFieldUse is the field list's checkbox: a number becomes a Sum in Values,
// anything else a row; unticking removes the field wherever it is used.
function toggleFieldUse(column, key, checked) {
	const draft = state.pivotDraft;
	if (!draft) return;
	const next = checked ? tickField(draft, column.key, key, numericColumns([column], warehouseFormulas()).length > 0, summaryType(column), builtMeasures()) : untickField(draft, column.key);
	if (next.refused) {
		renderPivotPanel();
		elements.pivotHint.textContent = next.refused;
		return;
	}
	const before = { rows: draft.rows.length, columns: draft.columns.length, measures: draft.measures.length };
	const values = draft.measures;
	Object.assign(draft, next);
	draftChanged();
	if (checked) saySuggestedGrouping(key);
	if (checked) afterAddedValue(values);
	// The tick says where the field went, as the drop zones show it.
	const went = draft.measures.length > before.measures ? "values" : draft.rows.length > before.rows ? "rows" : draft.columns.length > before.columns ? "columns" : "";
	announce(checked ? `${column.label} added${went ? ` to ${went}` : ""}` : `${column.label} removed from the pivot`);
}

// The Filters well: chips for the pivot's filters, and a small form to add one.
// Suggestions for the value come from the warehouse (the most common values).
let suggestionController = null;
let filterColumnSignature = "";

// offered are the columns the panel's lists offer: all but restricted ones,
// apart from any in `keep` (a value already built on one keeps its column).
const offered = (keep = []) => state.availableColumns.filter((column) => !state.columnLayout.restricted?.includes(column.key) || keep.includes(column.key));

function filterColumns() {
	return offered().filter((column) => pivotFieldUsable(column, warehouseFormulas()));
}

function renderPivotFilters(draft) {
	const columns = filterColumns();
	elements.pivotFilterList.replaceChildren();
	(draft.filters || []).forEach((filter, index) => {
		const chip = document.createElement("span");
		chip.className = "pivot-filter-chip";
		const text = document.createElement("span");
		text.textContent = describeFilter(filter, columns.find((column) => column.key === filter.column));
		const remove = document.createElement("button");
		remove.type = "button";
		remove.textContent = "×";
		remove.setAttribute("aria-label", `Remove filter ${text.textContent}`);
		remove.addEventListener("click", () => {
			const removed = text.textContent;
			draft.filters.splice(index, 1);
			if (!draft.filters.length) delete draft.filters;
			draftChanged();
			focusAfterRemoving(elements.pivotFilterList, index, `Filter ${removed} removed`, { fallback: elements.addPivotFilter });
		});
		chip.append(text, remove);
		elements.pivotFilterList.append(chip);
	});
	const selected = elements.pivotFilterColumn.value;
	const signature = columns.map((column) => column.key).join("");
	if (signature !== filterColumnSignature) {
		filterColumnSignature = signature;
		elements.pivotFilterColumn.replaceChildren(...columns.map((column) => new Option(column.label, column.key)));
		if (columns.some((column) => column.key === selected)) elements.pivotFilterColumn.value = selected;
		refreshFilterForm();
	}
	setUnavailable(elements.addPivotFilter, (draft.filters || []).length >= maximumPivotFilters ? `A pivot takes at most ${maximumPivotFilters} filters` : "");
}

// refreshFilterForm matches the condition list and inputs to the chosen field.
function refreshFilterForm() {
	const column = filterColumns().find((item) => item.key === elements.pivotFilterColumn.value);
	const operator = elements.pivotFilterOperator.value;
	const operators = operatorsFor(column?.type);
	elements.pivotFilterOperator.replaceChildren(...operators.map(([value, label]) => new Option(label, value)));
	elements.pivotFilterOperator.value = operators.some(([value]) => value === operator) ? operator : operators[0][0];
	const current = elements.pivotFilterOperator.value;
	elements.pivotFilterValue.hidden = !filterNeedsValue(current);
	elements.pivotFilterValue.type = inputTypeFor(column?.type, current) === "text" ? "text" : inputTypeFor(column?.type, current);
	// "Is one of" takes a list, and nothing else on the form says so.
	elements.pivotFilterValue.placeholder = current === "in_list" ? "Value, value, …" : isRollingDate(current) ? `How many ${valueLabelFor(current).toLowerCase()}` : "Value";
	elements.pivotFilterValue.title = filterHint(column?.type, current);
	elements.pivotFilterValueTo.hidden = !filterUsesRangeInput(current);
	elements.pivotFilterValueTo.type = elements.pivotFilterValue.type;
	elements.pivotFilterValue.min = isRollingDate(current) ? "1" : "";
	elements.pivotFilterValue.max = isRollingDate(current) ? String(rollingMost(current)) : "";
	showFilterNote();
}

// showFilterNote writes the line under the filter form: what is missing from
// it, or which dates a relative condition covers.
function showFilterNote(problem = "", box = "") {
	const operator = elements.pivotFilterOperator.value;
	const note = problem || [isRollingDate(operator) ? filterHint("date", operator) : "", relativeDatesNote(operator, elements.pivotFilterValue.value)].filter(Boolean).join(" ");
	elements.pivotFilterNote.textContent = note;
	elements.pivotFilterNote.hidden = !note;
	elements.pivotFilterNote.classList.toggle("problem", Boolean(problem));
	elements.pivotFilterValue.setAttribute("aria-invalid", String(box === "value"));
	elements.pivotFilterValueTo.setAttribute("aria-invalid", String(box === "valueTo"));
}

// clearFilterForm puts the form back to its first condition with nothing typed.
function clearFilterForm() {
	elements.pivotFilterValue.value = "";
	elements.pivotFilterValueTo.value = "";
	elements.pivotFilterOperator.value = "";
	refreshFilterForm();
}

// filterFormFilled says whether a condition was picked or a value typed in the
// form and not added; choosing only the field is not a filter yet.
function filterFormFilled() {
	const type = filterColumns().find((item) => item.key === elements.pivotFilterColumn.value)?.type;
	const { value, hidden } = elements.pivotFilterValue;
	return elements.pivotFilterOperator.value !== operatorsFor(type)[0][0] || Boolean(!hidden && value.trim());
}

// Suggesting values reads the table, so on a very large one it waits until
// that was agreed to: the Down arrow in the value box asks (`ask`), and typing
// a value is not interrupted.
async function suggestFilterValues({ ask = false } = {}) {
	suggestionController?.abort();
	elements.pivotFilterSuggestions.replaceChildren();
	const column = filterColumns().find((item) => item.key === elements.pivotFilterColumn.value);
	// Text and status columns hold categories worth listing; numbers and dates are typed.
	if (!column || !["text", "status"].includes(column.type) || !state.source) return;
	const question = largeScanQuestion(valuesRead);
	if (question) {
		elements.pivotFilterValue.title = `${filterHint(column.type, elements.pivotFilterOperator.value)} Press ↓ to list the values.`.trim();
		if (!ask || !(await askLargeScan(question)) || !state.pivotDraft) return;
		elements.pivotFilterValue.focus();
	}
	const controller = new AbortController();
	suggestionController = controller;
	try {
		const response = await api("/api/v1/distinct-values", {
			method: "POST",
			signal: controller.signal,
			headers: { "Content-Type": "application/json" },
			fallbackMessage: "Could not load values",
			body: JSON.stringify(pivotValueRequest({ ...state, calculatedColumns: calculatedColumnSpecs(state.calculatedColumns, state.worksheets), pivotFilters: state.pivotDraft?.filters }, column.key, elements.pivotFilterValue.value)),
		});
		if (controller.signal.aborted) return;
		elements.pivotFilterSuggestions.replaceChildren(...(response.values || []).map((item) => new Option(String(item.value))));
	} catch { /* suggestions are optional */ }
}

// takeTypedFilter adds the form's filter to the draft and returns what to say
// of it; "" when it is not complete, which is said under the form.
function takeTypedFilter() {
	const draft = state.pivotDraft;
	if (!draft) return "";
	const column = elements.pivotFilterColumn.value;
	const typed = typedFilter({ column, operator: elements.pivotFilterOperator.value, value: elements.pivotFilterValue.value, valueTo: elements.pivotFilterValueTo.value }, filterColumns().find((item) => item.key === column)?.type);
	const next = typed.problem ? null : hasSameFilter(draft.filters || [], typed.filter) ? { filters: draft.filters } : withPivotFilter(draft.filters, typed.filter);
	if (typed.problem || next.refused) {
		showFilterNote(typed.problem || next.refused, typed.field);
		const box = typed.field === "valueTo" ? elements.pivotFilterValueTo : elements.pivotFilterValue;
		if (typed.problem) box.focus?.();
		elements.pivotFilterNote.scrollIntoView?.({ block: "nearest" });
		return "";
	}
	const already = next.filters === draft.filters;
	draft.filters = next.filters;
	clearFilterForm();
	return `Filter ${describeFilter(typed.filter, filterColumns().find((item) => item.key === column))} ${already ? "is already there" : "added"}`;
}

function addPivotFilterFromForm() {
	const said = takeTypedFilter();
	if (!said) return;
	draftChanged();
	// Said, as removing one is: its chip appears above the form.
	announce(said);
}

// updateFromPanel is Update: a filter filled in but not added is part of what
// was asked for, so it is added first; one not complete stops the update.
function updateFromPanel() {
	if (state.pivotDraft && filterFormFilled()) {
		if (!takeTypedFilter()) return;
		renderPivotPanel();
	}
	applyPivot({ keepOpen: true });
}

// rowsReadInWords is what building a pivot reads: the whole table, or the rows
// its search and filters leave, found among all of them.
const narrowed = (pivot) => Boolean(state.search || state.filters?.length || pivot?.filters?.length);
function rowsReadInWords(pivot = state.pivot) {
	if (!narrowed(pivot)) return "the whole table";
	const rows = Number(state.exactCount ?? state.page?.approximateRows);
	const filtered = Boolean(state.filters?.length || pivot?.filters?.length);
	return `the rows matching ${[state.search ? "the search" : "", filtered ? `${state.search ? "" : "the "}filters` : ""].filter(Boolean).join(" and ")}${rows > 0 ? `, found among up to ${rowsInWords(rows)} rows` : ""}`;
}

// waitingDraft is the panel's changes not applied yet on this worksheet: those
// in the open panel, or those kept when it was closed. Null when there are none.
function waitingDraft() {
	if (!elements.pivotPanel.hidden) return state.pivotDraft && !draftIsApplied(state.pivotDraft, state.pivot) ? state.pivotDraft : null;
	const kept = state.pivotPendingDraft;
	return kept?.sheetId === state.activeWorksheetId && kept.pivot === JSON.stringify(state.pivot) ? kept.draft : null;
}

// updateFromBanner is Update above the grid: with changes waiting it does what
// the panel's Update does, so one build serves both; else it reads the rows again.
function updateFromBanner() {
	const open = !elements.pivotPanel.hidden;
	const draft = waitingDraft();
	// Asked for again as it is, it is read again; over changed rows it is an update.
	if (!draft && !(open && filterFormFilled())) return loadPivot({ fresh: !state.pivotStale });
	const problem = draft ? draftProblem(draft) : "";
	if (problem) actions.showToast(problem);
	if (open) return updateFromPanel();
	state.pivotDraft = draft;
	state.pivotPendingDraft = null;
	return applyPivot({ keepOpen: true });
}

// raiseCellLimit takes the banner's offer to read more of a pivot that was cut
// short, with any changes waiting in the panel, as Update does.
function raiseCellLimit() {
	const limit = widerLimit(state.pivot, state.pivotResult);
	if (!limit) return;
	// The button goes with the offer: the grid keeps the keyboard.
	elements.grid.focus({ preventScroll: true });
	state.pivotDraft = waitingDraft() || draftFromPivot(state.pivot, true);
	state.pivotDraft.leafLimit = limit;
	state.pivotPendingDraft = null;
	applyPivot({ keepOpen: true });
}

// updatePivotNow is Update from anywhere (Alt+F5, the palette, a menu): the
// banner's, which takes changes waiting in the panel, or the panel's own for a
// pivot not built yet. False on a sheet with none.
export function updatePivotNow() {
	if (pivotActive()) updateFromBanner();
	else if (!elements.pivotPanel.hidden && state.pivotDraft) updateFromPanel();
	else return false;
	return true;
}

// topRowsButton is the Top 10 action on a row field.
function topRowsButton(draft, field) {
	const button = document.createElement("button");
	button.type = "button";
	const active = topRowsActive(draft, field);
	const level = draft.rows.indexOf(field);
	const label = dimensionLabel(state.availableColumns, field);
	button.className = active ? "pivot-top active" : "pivot-top";
	// Not yet applied, it reads as an action ("+ Top 10"), not as a setting.
	button.textContent = active ? `${draft.rowRule.direction === "asc" ? "Bottom" : "Top"} ${draft.rowRule.limit}` : "+ Top 10";
	button.title = active ? "Show all rows again" : `Keep the ten ${label} values with the largest first value${level > 0 ? ` in each ${dimensionLabel(state.availableColumns, draft.rows[level - 1])}` : ""}`;
	// Named with its field, as a screen reader hears it apart from the chip.
	button.setAttribute("aria-label", active ? `${button.textContent} ${label}: show all rows again` : `Top 10 ${label}`);
	button.addEventListener("click", () => {
		const next = toggleTopRows(draft, field);
		if (next.refused) {
			elements.pivotHint.textContent = next.refused;
			return;
		}
		draft.rowRule = next.rowRule;
		draftChanged();
		// Its settings open beside it, so the count or the order can be changed.
		if (next.rowRule) elements.pivotRankingDetails.open = true;
		announce(next.rowRule ? `Top ${next.rowRule.limit} ${label} kept. Change it under Sort and filter rows.` : `All ${label} rows shown again`);
	});
	return button;
}

// compareInDraft turns the comparison of a placed date's latest whole period
// with the one before on or off in the panel, and says which.
function compareInDraft(key) {
	const { column } = splitDimension(key);
	state.pivotDraft = comparePeriods(state.pivotDraft, column, isDateColumn);
	draftChanged();
	announce(comparisonText(periodComparison(state.pivotDraft, column, isDateColumn)));
}

const comparisonText = ({ period, on }) => (on ? `Comparing the latest two whole ${period}s, with the % change` : `Every ${period} is shown again, without the % change`);

// compareButton is the same on the date's own chip, as Top 10 is on a row
// field's: one click, and highlighted while it is on. Null where it cannot be
// done as the fields stand; the field's menu says why.
function compareButton(draft, key) {
	const comparison = periodComparison(draft, splitDimension(key).column, isDateColumn);
	if (!comparison || (comparison.reason && !comparison.on)) return null;
	const button = document.createElement("button");
	button.type = "button";
	button.className = comparison.on ? "pivot-compare active" : "pivot-compare";
	button.textContent = comparison.on ? `Compared with the previous ${comparison.period}` : `+ ${comparisonLabel(comparison)}`;
	button.setAttribute("aria-pressed", String(comparison.on));
	button.title = comparison.on ? `Stop comparing: show every ${comparison.period} again, without the % change` : `Show the latest 2 whole ${comparison.period}s and the % change between them${comparison.showAs.endsWith("Column") ? ", without the Total column that adds them up (Layout › Grand total column shows it)" : ""}`;
	button.addEventListener("click", () => {
		const place = [...elements.pivotPanel.querySelectorAll(".pivot-compare")].indexOf(button);
		compareInDraft(key);
		// The redraw replaced the button: the keyboard stays on it.
		elements.pivotPanel.querySelectorAll(".pivot-compare")[place]?.focus({ preventScroll: true });
	});
	return button;
}

// headingComparison is the comparison a pivot's heading offers, for the date
// across the columns ("columns") or down the rows ("rows"), or null.
export function headingComparison(axis) {
	const key = state.pivot?.[axis]?.at(-1);
	const comparison = key ? periodComparison(state.pivot, splitDimension(key).column, isDateColumn) : null;
	return comparison && (comparison.on || !comparison.reason) ? { label: comparisonLabel(comparison), column: splitDimension(key).column } : null;
}

// compareFromHeading turns it on or off in the pivot itself, as one step for
// Ctrl+Z, and in the panel when it is open.
export function compareFromHeading(column) {
	const next = comparePeriods(state.pivot, column, isDateColumn);
	if (next === state.pivot) return;
	const { on, period } = periodComparison(next, column, isDateColumn);
	const before = pivotSnapshot();
	holdPivot();
	adoptPivot(next);
	recordPivotStep(on ? `Compare with the previous ${period}` : `Stop comparing with the previous ${period}`, before);
	if (state.pivotDraft && Boolean(periodComparison(state.pivotDraft, column, isDateColumn)?.on) !== on) state.pivotDraft = comparePeriods(state.pivotDraft, column, isDateColumn);
	refreshPivotPanel();
	actions.persistWorkbook();
	announce(comparisonText({ on, period }));
	loadPivot();
}

// The tables a pivot can be compared with: the others in its database.
let otherSources = { database: "", list: [] };
async function loadOtherSources() {
	const database = String(state.source || "").split(".")[0];
	if (!database || otherSources.database === database) return;
	otherSources = { database, list: [] };
	try {
		const { sources = [] } = await api(`/api/v1/sources?${new URLSearchParams({ database })}`, { fallbackMessage: "Could not load tables" });
		otherSources = { database, list: sources.map((source) => source.identifier).filter((identifier) => identifier && identifier !== state.source) };
	} catch {
		otherSources = { database: "", list: [] };
	}
	renderPivotPanel();
}

// otherMeasure is a total of another table's column, named for it, as a
// spreadsheet names a value from a second table.
const otherMeasure = (source, column) => ({ function: "sum", column: column.key, from: source, name: `Sum of ${column.label}`, format: "automatic", showAs: "normal", decimals: null });

// renderOtherTable shows the table the pivot is compared with, its number
// fields to tick as values, and which pivot fields it matches.
function renderOtherTable(draft) {
	loadOtherSources();
	const chosen = comparedSource(draft) || elements.pivotOtherSource.dataset.chosen || "";
	const names = [...new Set([...otherSources.list, ...(chosen ? [chosen] : [])])];
	elements.pivotOtherSource.replaceChildren(new Option("No other table", ""), ...names.map((source) => new Option(otherTableName(source), source)));
	elements.pivotOtherSource.value = chosen;
	// Folded away until a table is compared; then what is taken from it shows.
	if (chosen && elements.pivotOtherTable) elements.pivotOtherTable.open = true;
	elements.pivotOtherFields.replaceChildren();
	setLiveText(elements.pivotOtherHint, chosen ? "" : names.length ? "Bring in values from another table, such as targets or a budget, matched by the fields both tables have." : "");
	if (!chosen) return;
	const shownFor = chosen;
	otherTableColumns(chosen).then((columns) => {
		if ((comparedSource(state.pivotDraft) || elements.pivotOtherSource.dataset.chosen || "") !== shownFor) return;
		const name = otherTableName(chosen);
		// Drawn again since it was asked for: each field is listed once, and a
		// restricted one is not offered, as in the pivot's own list.
		elements.pivotOtherFields.replaceChildren();
		const restricted = restrictedOf(chosen);
		const offered = numericColumns(columns, false);
		const held = offered.filter((column) => restricted.has(column.key)).map((column) => column.label);
		const leftOut = held.length ? ` Not offered, as restricted: ${held.join(", ")}.` : "";
		for (const column of offered.filter((each) => !restricted.has(each.key))) {
			const field = document.createElement("div");
			field.className = "pivot-field";
			const tick = document.createElement("input");
			tick.type = "checkbox";
			tick.checked = draft.measures.some((measure) => measure.from === chosen && measure.column === column.key);
			tick.setAttribute("aria-label", `Show the total of ${column.label} from ${name}`);
			tick.addEventListener("change", () => {
				if (tick.checked) draft.measures.push(otherMeasure(chosen, column));
				else draft.measures = draft.measures.filter((measure) => !(measure.from === chosen && measure.column === column.key));
				draftChanged();
			});
			const label = document.createElement("span");
			label.textContent = column.label;
			field.append(tick, label);
			elements.pivotOtherFields.append(field);
		}
		const { matches, problem, missing, missingLabel } = matchFields(draft, state.availableColumns, columns, name);
		const matched = matches.map((match) => `${dimensionLabel(state.availableColumns, match.field)} with ${dimensionLabel(columns, splitDimension(match.other).column)}`);
		// A row field it has no match for, below ones it has, keeps its values on their subtotals.
		const below = missing ? ` ${name} ${missing}, so its values show on the subtotals above ${missingLabel}.` : "";
		elements.pivotOtherHint.textContent = `${problem
			? `${problem}, so its values stay blank. Remove that field, or compare by fields both tables have.`
			: matched.length ? `Matched: ${matched.join(", ")}.${below}` : `Add a field both tables have, such as ${columns.find((column) => column.type === "text")?.label || "a shared field"}, to compare by it.`}${leftOut}`;
	}).catch((error) => { elements.pivotOtherHint.textContent = error.message; });
}

// refreshPivotPanel redraws the panel when it is open (a value formatted from the toolbar).
export function refreshPivotPanel() {
	if (!elements.pivotPanel?.hidden) renderPivotPanel();
}

// fieldListFocus is the field and kind of control the keyboard is on in the
// field list, so a redraw after using it puts the keyboard back there.
function fieldListFocus() {
	const control = document.activeElement;
	const field = control?.closest?.(".pivot-field");
	if (!field || !elements.pivotFields.contains(field)) return null;
	return { key: field.dataset.fieldKey, part: control.dataset.part || "tick" };
}

// wellsFocus is the control the keyboard is on among the fields placed in
// Rows, Columns and Values: a redraw (Update, from a value's settings button)
// puts it back on the same one at once, rather than leaving it on the page.
function wellsFocus() {
	const control = document.activeElement;
	const zone = [elements.pivotRows, elements.pivotColumns, elements.pivotMeasures].find((each) => each?.contains?.(control) && each !== control);
	const item = zone && [...zone.children].findIndex((each) => each.contains(control));
	if (!zone || item < 0) return null;
	const at = [...zone.children[item].querySelectorAll("button, select")].indexOf(control);
	return { focus: () => zone.children[item]?.querySelectorAll("button, select")[at]?.focus({ preventScroll: true }) };
}

// fieldControls are one field's controls, in order: tick, grouping, Row, Column, menu.
const fieldControls = (field) => [...field.querySelectorAll("[data-part]")];

// rove makes one control of the list the one Tab reaches, and can focus it.
function rove(control, focus = false) {
	for (const each of elements.pivotFields.querySelectorAll("[data-part]")) each.tabIndex = -1;
	control.tabIndex = 0;
	if (focus) control.focus();
}

function moveInFieldList(event) {
	const control = event.target;
	const field = control?.closest?.(".pivot-field");
	if (!field || event.altKey || event.ctrlKey || event.metaKey) return;
	// A grouping list keeps Up and Down to choose its grouping.
	if (control.tagName === "SELECT" && (event.key === "ArrowUp" || event.key === "ArrowDown")) return;
	const fields = [...elements.pivotFields.querySelectorAll(".pivot-field")];
	const controls = fieldControls(field);
	const at = { field: fields.indexOf(field), part: Math.max(0, controls.indexOf(control)) };
	const next = fieldListMove(event.key, at, fields.map((each) => fieldControls(each).length));
	if (!next) return;
	event.preventDefault();
	let part = next.part;
	if (next.field !== at.field && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
		part = samePart(fieldControls(fields[next.field]).map((each) => each.dataset.part), control.dataset.part, next.part);
	}
	const target = fieldControls(fields[next.field])[part];
	if (target) rove(target, true);
}

// lastFieldKey is the field the keyboard was last on in the list.
let lastFieldKey = "";

function renderPivotPanel() {
	closePivotFieldMenu();
	const draft = state.pivotDraft || { rows: [], columns: [], measures: [] };
	drawnShape = { ...draft, rows: [...draft.rows], columns: [...draft.columns] };
	const focused = fieldListFocus();
	const placed = wellsFocus();
	elements.pivotFields.replaceChildren();
	if (elements.pivotFieldsNote) elements.pivotFieldsNote.textContent = fieldsNote(state.availableColumns, state.columnLayout.restricted, elements.pivotFieldSearch.value, warehouseFormulas());
	for (const column of pivotFields(offered(), elements.pivotFieldSearch.value, warehouseFormulas())) {
		const field = document.createElement("div");
		field.className = "pivot-field";
		field.draggable = true;
		field.dataset.fieldKey = column.key;
		// Grouped as its list shows, which is as it is placed.
		const pickedKey = () => keyWithBucket(column.key, fieldGrouping(state.pivotDraft || draft, column.key) ?? listBucket(column));
		const placedOn = (axis) => draft[axis].some((key) => splitDimension(key).column === column.key);
		field.addEventListener("dragstart", () => Object.assign(state, { pivotDraggedField: pickedKey(), pivotDraggedFromList: true }));
		const name = document.createElement("span");
		name.textContent = column.label;
		name.title = column.label;
		// Row and Column are toggles, named the same whether pressed or not, as
		// a screen reader expects: pressed while the field is there, and
		// pressing again takes it away.
		const axisToggle = (axis, text) => {
			const button = document.createElement("button");
			button.type = "button";
			button.textContent = text;
			const placed = placedOn(axis);
			button.title = placed ? `Remove ${column.label} from ${axis}` : `Add ${column.label} to ${axis}`;
			button.setAttribute("aria-label", `${column.label} in ${axis}`);
			button.setAttribute("aria-pressed", String(placed));
			button.dataset.part = axis;
			button.addEventListener("click", () => {
				const current = state.pivotDraft?.[axis] || [];
				const index = current.findIndex((key) => splitDimension(key).column === column.key);
				if (index < 0) {
					addFromList(axis, pickedKey());
					return;
				}
				const removed = dimensionLabel(state.availableColumns, current[index]);
				removeAxisField(axis, index);
				draftChanged();
				announce(`${removed} removed from ${axis}`);
			});
			return button;
		};
		const rowButton = axisToggle("rows", "Row");
		const columnButton = axisToggle("columns", "Column");
		const tick = document.createElement("input");
		tick.type = "checkbox";
		tick.dataset.part = "tick";
		tick.checked = Boolean(fieldUsage(draft, column.key));
		tick.setAttribute("aria-label", `Use ${column.label}`);
		tick.title = numericColumns([column], warehouseFormulas()).length > 0 ? `Show the total of ${column.label}` : `Group rows by ${column.label}`;
		tick.addEventListener("change", () => toggleFieldUse(column, pickedKey(), tick.checked));
		field.append(tick, name);
		// One grouping for the field: the list shows the grouping it has where it
		// is placed, and changing it here regroups it there too.
		if (column.type === "date") {
			const placed = fieldGrouping(draft, column.key);
			const grouping = bucketSelect(column.label, placed ?? listBucket(column), (bucket) => {
				fieldBuckets.set(column.key, bucket);
				if (state.pivotDraft && regroupField(state.pivotDraft, column.key, bucket)) draftChanged();
			});
			grouping.dataset.part = "bucket";
			field.append(grouping);
		}
		const menuButton = fieldMenuButton("list", pickedKey, column.label, 0, { dateField: column.type === "date" });
		menuButton.dataset.part = "menu";
		openMenuOnRightClick(field, menuButton);
		field.append(rowButton, columnButton, menuButton);
		elements.pivotFields.append(field);
	}
	// The list is one Tab stop: the field used last, else the first field's tick.
	const fieldRows = [...elements.pivotFields.querySelectorAll(".pivot-field")];
	const home = fieldRows.find((each) => each.dataset.fieldKey === (focused?.key ?? lastFieldKey)) || fieldRows[0];
	if (home) {
		const controls = fieldControls(home);
		const control = controls.find((each) => each.dataset.part === focused?.part) || controls[0];
		rove(control, Boolean(focused));
	}
	for (const [axis, container] of [["rows", elements.pivotRows], ["columns", elements.pivotColumns]]) {
		container.replaceChildren();
		draft[axis].forEach((key, index) => {
			const item = document.createElement("div");
			item.className = "pivot-axis-field";
			item.draggable = true;
			item.addEventListener("dragstart", () => Object.assign(state, { pivotDraggedField: key, pivotDraggedFromList: false }));
			item.addEventListener("dragover", (event) => event.preventDefault());
			item.addEventListener("drop", (event) => {
				event.preventDefault();
				event.stopPropagation(); // the axis zone's own drop would move the field to the end
				dropPivotField(axis, index);
			});
			const label = document.createElement("span");
			label.textContent = dimensionLabel(state.availableColumns, key);
			const remove = document.createElement("button");
			remove.type = "button";
			remove.textContent = "×";
			remove.title = `Remove ${label.textContent}`;
			remove.setAttribute("aria-label", `Remove ${label.textContent}`);
			remove.addEventListener("click", () => {
				const removed = label.textContent;
				removeAxisField(axis, index);
				draftChanged();
				focusAfterRemoving(container, index, `${removed} removed from ${axis}`, { field: key, axis });
			});
			const menuButton = fieldMenuButton(axis, () => key, dimensionLabel(state.availableColumns, key), index);
			openMenuOnRightClick(item, menuButton);
			const { column: baseKey, bucket } = splitDimension(key);
			const baseColumn = state.availableColumns.find((column) => column.key === baseKey);
			if (baseColumn?.type === "date") {
				label.textContent = baseColumn.label;
				item.append(label, bucketSelect(baseColumn.label, bucket, (next) => {
					// The field list follows (it shows the grouping of a field placed once).
					fieldBuckets.set(baseKey, next);
					regroupPlace(draft, axis, index, next);
					// The redraw replaces the list: the keyboard goes back to it.
					const kept = item.contains(document.activeElement);
					draftChanged();
					if (kept) container.children[index]?.querySelector(".pivot-bucket")?.focus();
				}), menuButton, remove);
				const kept = periodsMark(draft, key);
				if (kept) {
					const mark = document.createElement("small");
					mark.className = "pivot-periods-mark";
					mark.textContent = kept;
					item.append(mark);
				}
				const compare = compareButton(draft, key);
				if (compare) item.append(compare);
			} else item.append(label, menuButton, remove);
			// A Top 10 of months or weeks cuts a trend, so a date row does not
			// offer one (one already set can still be taken off).
			if (axis === "rows" && (baseColumn?.type !== "date" || topRowsActive(draft, key))) item.append(topRowsButton(draft, key));
			container.append(item);
		});
	}
	renderOtherTable(draft);
	elements.pivotMeasures.replaceChildren();
	draft.measures.forEach((measure, index) => elements.pivotMeasures.append(buildPivotMeasureControl(measure, index)));
	placed?.focus();
	renderPivotRowRule(draft);
	renderPivotFilters(draft);
	const layout = pivotLayout(draft);
	elements.pivotGrandTotalRow.checked = layout.grandTotalRow;
	elements.pivotGrandTotalColumn.checked = layout.grandTotalColumn;
	elements.pivotSubtotals.checked = layout.subtotals;
	elements.pivotLayoutForm.value = layout.layout;
	elements.pivotSubtotalsAt.value = layout.subtotalsAt;
	elements.pivotSparkline.value = layout.sparkline;
	setUnavailable(elements.pivotSparkline, draft.columns.length === 1 ? "" : draft.columns.length ? "A trend runs across one column field; keep just one in Columns" : "Add a column field first, such as a date by month; the trend runs across its columns");
	setUnavailable(elements.pivotSubtotalsAt, layout.subtotals ? "" : "Turn on Subtotals first");
	syncFlatRows(draft);
	elements.pivotFiscalStart.value = String(draft.fiscalStart || 1);
	elements.pivotWholePeriods.checked = draft.wholePeriods === true;
	syncLatestPeriods(draft);
	syncHideSmall(elements.pivotHideSmall, elements.pivotHideBelow, draft, elements.pivotHideOf, offered(draft.hideOf ? [draft.hideOf] : []));
	setUnavailable(elements.addPivotMeasure, draft.measures.length >= maximumPivotMeasures ? `A pivot takes at most ${maximumPivotMeasures} values` : "");
	elements.pivotHint.textContent = pivotHint(draft);
	elements.pivotLive.checked = liveUpdateEnabled();
	// 100,000 cells take up to four values (see largestLeafLimit).
	for (const option of elements.pivotLeafLimit.options || []) {
		option.disabled = Number(option.value) > largestLeafLimit(draft);
		option.textContent = `${Number(option.value).toLocaleString("en-US")}${option.disabled ? " (one or two values)" : ""}`;
	}
	elements.pivotLeafLimit.value = String(leafCap(draft));
	renderPivotCost();
	elements.applyPivot.textContent = liveUpdateEnabled() ? "Apply" : "Update";
	// Changes not applied yet can be thrown away, back to the pivot shown.
	if (elements.discardPivot) elements.discardPivot.hidden = !unappliedDraft(draft);
	footerChanged(elements.pivotPanel);
	// Said at the top too, where it stays in view when the buttons scroll away.
	if (elements.pivotPanelNote) {
		const waiting = unappliedDraft(draft);
		elements.pivotPanelNote.textContent = waiting ? "Changes not applied yet: choose Update" : "Summarized in Snowflake";
		elements.pivotPanelNote.classList.toggle("pending", waiting);
	}
	const sourceRows = Number(state.exactCount ?? state.page?.approximateRows);
	// A pivot over a large table states what Update reads, unless Update is
	// about to ask that itself: the same warning is not given twice.
	if (!liveUpdateEnabled() && !localStorage.getItem(livePreferenceKey) && sourceRows >= largeSourceRows) elements.pivotHint.textContent = largeScanQuestion("Building a pivot") ? "Large source: changes wait until you choose Update." : `Large source: changes wait for Update, which reads ${narrowed(draft) ? rowsReadInWords(draft) : `about ${rowsInWords(sourceRows)} rows`} in Snowflake.`;
	const about = { columns: state.availableColumns, filters: [...(draft.filters || []), ...(state.filters || [])] };
	const counted = manyValuesWarning(state.source, draft, { ...about, cells: leafCap(draft).toLocaleString("en-US") });
	uncheckedNow = counted ? null : uncheckedField(state.source, draft, { ...about, rows: state.page?.rows || [], tableRows: sourceRows });
	const many = counted || uncheckedWarning(uncheckedNow);
	elements.pivotHint.classList?.toggle("warning", Boolean(many));
	if (many) elements.pivotHint.textContent = many;
	if (elements.pivotCountValues) {
		elements.pivotCountValues.hidden = !uncheckedNow;
		if (uncheckedNow) {
			const { label } = uncheckedNow;
			const busy = countingValues === uncheckedNow.column;
			elements.pivotCountValues.textContent = busy ? "Counting…" : `Count ${label} values`;
			elements.pivotCountValues.title = `Ask Snowflake how many different values ${label} has, reading that column of the whole table`;
			setUnavailable(elements.pivotCountValues, busy ? "Counting in Snowflake" : "");
		}
	}
}

// The field that looks nearly unique, and the column being counted.
let uncheckedNow = null;
let countingValues = "";

// countFieldValues asks how many different values that field has over the whole
// table, once the person agrees to the read, as Column statistics does.
async function countFieldValues() {
	const field = uncheckedNow;
	if (!field || countingValues) return;
	const { source } = state;
	const question = largeScanQuestion("Column statistics", { wholeTable: true });
	if (question && !(await askLargeScan(question))) return;
	if (state.source !== source) return;
	countingValues = field.column;
	if (state.pivotDraft) renderPivotPanel();
	try {
		const result = await api("/api/v1/column-statistics", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(statisticsDefinition({ source, calculatedColumns: calculatedColumnSpecs(state.calculatedColumns, state.worksheets) }, { key: field.column })),
			fallbackMessage: `Could not count the values of ${field.label}`,
		});
		noteDistinct(source, field.column, { distinct: result.distinct, rows: result.rows });
		announce(`${field.label} has ${number.format(result.distinct)} different values`);
	} catch (error) {
		actions.showToast(error.message);
	} finally {
		countingValues = "";
		if (state.pivotDraft && !elements.pivotPanel.hidden) renderPivotPanel();
	}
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
	remove.setAttribute("aria-label", `Remove ${name.textContent}`);
	remove.addEventListener("click", () => {
		const removed = name.textContent;
		Object.assign(state.pivotDraft, withoutMeasure(state.pivotDraft, index));
		draftChanged();
		focusAfterRemoving(elements.pivotMeasures, index, `${removed} removed from values`, { fallback: elements.addPivotMeasure });
	});
	const menuButton = fieldMenuButton("values", () => measure.column, name.textContent, index);
	openMenuOnRightClick(row, menuButton);
	row.append(name, settings, menuButton, remove);
	appendPeriodNote(row, measure);
	return row;
}

// appendPeriodNote says under a value worked out along a period (the same
// period last year) that shows only dashes what it needs, where its settings
// said it, and offers to group the exact date in the way.
function appendPeriodNote(row, measure) {
	const draft = state.pivotDraft;
	const text = timeShowAsNote(measure.showAs, draft);
	if (!text.startsWith("Needs ")) return;
	const note = document.createElement("p");
	note.className = "pivot-measure-note";
	const place = exactDateToGroup(measure.showAs, draft, isDateColumn);
	const label = place ? dimensionLabel(state.availableColumns, place.column) : "";
	note.textContent = place ? `Shows only dashes: ${label} is by exact date, which has no periods to compare.` : `Shows only dashes. ${text.replace(/: until then.*$/, ".")}`;
	row.append(note);
	if (!place) return;
	const group = document.createElement("button");
	group.type = "button";
	group.className = "button ghost pivot-measure-fix";
	group.textContent = `Group ${label} by month`;
	group.addEventListener("click", () => {
		if (!regroupPlace(draft, place.axis, place.index, "month")) return;
		fieldBuckets.set(place.column, "month");
		draftChanged();
		announce(`${label} grouped by month`);
		// The note goes with its button: the keyboard goes to the grouping.
		(place.axis === "rows" ? elements.pivotRows : elements.pivotColumns).children[place.index]?.querySelector(".pivot-bucket")?.focus();
	});
	row.append(group);
}

// openValueSettings edits one value live: each change is written to the draft
// value, and the panel is redrawn when the dialog closes.
function openValueSettings(measure) {
	const own = [measure.column, measure.denominator, measure.timeColumn, measure.when?.column].filter(Boolean);
	const numeric = numericColumns(offered(own), warehouseFormulas());
	// A count can count any field's non-blank values; other summaries need numbers.
	const countable = offered(own).filter((column) => pivotFieldUsable(column, warehouseFormulas()));
	const dialog = elements.pivotValueDialog;
	const fillColumns = (fn) => elements.pivotValueColumn.replaceChildren(new Option("Rows", ""), ...(usesAnyField(fn) ? countable : numeric).map((column) => new Option(column.label, column.key)));
	elements.pivotValueFunction.replaceChildren(...aggregateFunctions.map(([value, label]) => new Option(label, value)));
	fillColumns(measure.function);
	// A ratio's denominator, and a sum's rule across dates with its date field.
	const dateColumns = offered(own).filter((column) => column.type === "date" && pivotFieldUsable(column, warehouseFormulas()));
	elements.pivotValueDenominator.replaceChildren(...numeric.map((column) => new Option(column.label, column.key)));
	elements.pivotValueDenominator.value = measure.denominator && numeric.some((column) => column.key === measure.denominator) ? measure.denominator : numeric.find((column) => column.key !== measure.column)?.key || numeric[0]?.key || "";
	elements.pivotValueTimeRule.replaceChildren(...timeRules.map(([value, label]) => new Option(label, value)));
	elements.pivotValueTimeRule.value = measure.timeRule || "";
	elements.pivotValueTimeColumn.replaceChildren(...dateColumns.map((column) => new Option(column.label, column.key)));
	elements.pivotValueTimeColumn.value = measure.timeColumn && dateColumns.some((column) => column.key === measure.timeColumn) ? measure.timeColumn : dateColumns[0]?.key || "";
	elements.pivotValueShowAs.replaceChildren(...showAsOptions.map(([value, label]) => new Option(label, value)));
	elements.pivotValueShowAs.value = measure.showAs;
	// A value compared with another lists the other values of this pivot, by
	// name, but not one with the same summary as this value as it now is
	// (it would read 100% everywhere). Refilled as the value changes here.
	const others = () => (state.pivotDraft?.measures || []).filter((other) => other !== measure && measureKeyOf(other) !== measureKeyOf(measure));
	const fillCompare = (chosen = elements.pivotValueCompare.value) => {
		elements.pivotValueCompare.replaceChildren(new Option("Choose a value…", ""), ...others().map((other) => new Option(pivotMeasureLabel(other), measureKeyOf(other))));
		elements.pivotValueCompare.value = chosen && others().some((other) => measureKeyOf(other) === chosen) ? chosen : "";
	};
	fillCompare(measure.compareTo || "");
	// "Only rows where": a condition limiting this value to some rows. Lists of values are not offered.
	const conditionColumns = offered(own).filter((column) => pivotFieldUsable(column, warehouseFormulas()));
	elements.pivotValueWhenColumn.replaceChildren(new Option("All rows", ""), ...conditionColumns.map((column) => new Option(column.label, column.key)));
	const fillWhenOperators = () => {
		const field = conditionColumns.find((column) => column.key === elements.pivotValueWhenColumn.value);
		const previous = elements.pivotValueWhenOperator.value;
		elements.pivotValueWhenOperator.replaceChildren(...(field ? operatorsFor(field.type).filter(([value]) => value !== "in_list") : []).map(([value, label]) => new Option(label, value)));
		if ([...elements.pivotValueWhenOperator.options].some((option) => option.value === previous)) elements.pivotValueWhenOperator.value = previous;
	};
	elements.pivotValueWhenColumn.value = measure.when && conditionColumns.some((column) => column.key === measure.when.column) ? measure.when.column : "";
	fillWhenOperators();
	if (measure.when && elements.pivotValueWhenColumn.value) {
		elements.pivotValueWhenOperator.value = measure.when.operator;
		elements.pivotValueWhenValue.value = measure.when.value || "";
		elements.pivotValueWhenValueTo.value = measure.when.valueTo || "";
	} else {
		elements.pivotValueWhenValue.value = "";
		elements.pivotValueWhenValueTo.value = "";
	}
	elements.pivotValueSameDays.checked = measure.sameDays === true;
	elements.pivotValueDirection.value = varianceChoice(measure).direction;
	elements.pivotValueLetters.checked = measure.letters !== false;
	elements.pivotValueFlag.value = varianceChoice(measure).flagAbove ?? "";
	elements.pivotValueTolerance.value = varianceChoice(measure).tolerance ?? "";
	elements.pivotValueFormat.replaceChildren(...pivotMeasureFormats.map(([value, label]) => new Option(label, value)));
	elements.pivotValueFunction.value = measure.function;
	elements.pivotValueColumn.value = measure.column || "";
	elements.pivotValueFormat.value = measure.format;
	elements.pivotValueDecimals.value = measure.decimals ?? "";
	elements.pivotValueName.value = measureName(measure.name);
	// A value from another table keeps its summary and column: they are that table's.
	const fromOther = Boolean(measure.from);
	// Its name is the one it was given: this table cannot name the other's column.
	const otherName = measure.name;
	if (fromOther) {
		elements.pivotValueColumn.replaceChildren(new Option(measure.column, measure.column));
		otherTableColumns(measure.from).then((columns) => {
			const column = columns.find((candidate) => candidate.key === measure.column);
			if (column && elements.pivotValueColumn.options[0]?.value === measure.column) elements.pivotValueColumn.options[0].text = `${column.label} (${otherTableName(measure.from)})`;
		}).catch(() => {});
	}
	for (const control of [elements.pivotValueFunction, elements.pivotValueColumn, elements.pivotValueWhenColumn]) {
		control.disabled = fromOther;
		control.title = fromOther ? `This value comes from ${otherTableName(measure.from)}; untick it there and tick another to change it` : "";
	}
	// The function the dialog last showed: choosing Ratio fills in its fields once.
	let shownFunction = measure.function;
	const sync = () => {
		if (fromOther) {
			for (const label of [elements.pivotValueDenominatorLabel, elements.pivotValueTimeRuleLabel, elements.pivotValueTimeColumnLabel]) label.hidden = true;
			syncShared();
			return;
		}
		const reconciled = reconcileMeasure({ function: elements.pivotValueFunction.value, column: elements.pivotValueColumn.value }, numeric.map((column) => column.key), countable.map((column) => column.key));
		if (reconciled.function === "ratio" && shownFunction !== "ratio") {
			const fields = ratioFields(reconciled.column, numeric);
			reconciled.column = fields.column;
			if (fields.denominator) elements.pivotValueDenominator.value = fields.denominator;
		}
		shownFunction = reconciled.function;
		measure.function = reconciled.function;
		measure.column = reconciled.column;
		fillColumns(reconciled.function);
		elements.pivotValueColumn.options[0].disabled = reconciled.rowsDisabled;
		elements.pivotValueColumn.value = reconciled.column;
		const ratio = reconciled.function === "ratio";
		elements.pivotValueDenominatorLabel.hidden = !ratio;
		if (ratio) measure.denominator = elements.pivotValueDenominator.value;
		else delete measure.denominator;
		// Only a sum can be combined across dates, and only when the table has a date field.
		const timed = reconciled.function === "sum" && dateColumns.length > 0;
		elements.pivotValueTimeRuleLabel.hidden = !timed;
		elements.pivotValueTimeColumnLabel.hidden = !timed || !elements.pivotValueTimeRule.value;
		if (timed && elements.pivotValueTimeRule.value) {
			measure.timeRule = elements.pivotValueTimeRule.value;
			measure.timeColumn = elements.pivotValueTimeColumn.value;
		} else {
			delete measure.timeRule;
			delete measure.timeColumn;
		}
		syncShared();
	};
	// syncShared reads the settings every value has: format, show as, the
	// condition, decimals and name.
	const syncShared = () => {
		measure.format = elements.pivotValueFormat.value;
		measure.showAs = elements.pivotValueShowAs.value;
		if (elements.pivotValueShowAsNote) {
			const note = timeShowAsNote(measure.showAs, state.pivotDraft);
			elements.pivotValueShowAsNote.textContent = note;
			elements.pivotValueShowAsNote.hidden = !note;
		}
		const sameDays = !fromOther && comparesSameDays(measure.showAs, state.pivotDraft);
		elements.pivotValueSameDaysLabel.hidden = !sameDays;
		if (sameDays && elements.pivotValueSameDays.checked) measure.sameDays = true;
		else delete measure.sameDays;
		const variance = varianceChoice(measure);
		elements.pivotValueCompareLabel.hidden = !variance.needsValue;
		elements.pivotValueDirectionLabel.hidden = !variance.variance;
		// A comparison just chosen starts at what suits the value.
		if (variance.variance && measure.direction === undefined) elements.pivotValueDirection.value = variance.direction;
		elements.pivotValueLettersLabel.hidden = !variance.variance || elements.pivotValueDirection.value === "neither";
		elements.pivotValueFlagLabel.hidden = !variance.variance;
		elements.pivotValueToleranceLabel.hidden = !variance.variance;
		if (variance.variance) {
			measure.direction = elements.pivotValueDirection.value;
			if (elements.pivotValueLetters.checked) delete measure.letters;
			else measure.letters = false;
			const flag = elements.pivotValueFlag.value.trim();
			if (flag !== "" && Number.isFinite(Number(flag)) && Number(flag) >= 0) measure.flagAbove = Number(flag);
			else delete measure.flagAbove;
			const tolerance = elements.pivotValueTolerance.value.trim();
			if (tolerance !== "" && Number.isFinite(Number(tolerance)) && Number(tolerance) > 0) measure.tolerance = Number(tolerance);
			else delete measure.tolerance;
		} else {
			delete measure.direction;
			delete measure.letters;
			delete measure.flagAbove;
			delete measure.tolerance;
		}
		if (variance.needsValue) fillCompare();
		if (variance.needsValue && elements.pivotValueCompare.value) measure.compareTo = elements.pivotValueCompare.value;
		else delete measure.compareTo;
		// A value newly compared with one that has an on-plan band takes it.
		if (variance.variance && measure.tolerance === undefined && elements.pivotValueTolerance.value.trim() === "") {
			const shared = siblingTolerance(state.pivotDraft?.measures, measure);
			if (shared !== null) {
				measure.tolerance = shared;
				elements.pivotValueTolerance.value = String(shared);
			}
		}
		// The condition: shown only once a column is chosen; a value is needed unless the operator takes none.
		const whenColumn = conditionColumns.find((column) => column.key === elements.pivotValueWhenColumn.value);
		if (whenColumn && !elements.pivotValueWhenOperator.options.length) fillWhenOperators();
		const operator = elements.pivotValueWhenOperator.value;
		elements.pivotValueWhenFields.hidden = !whenColumn;
		elements.pivotValueWhenValue.hidden = !whenColumn || !filterNeedsValue(operator);
		elements.pivotValueWhenValueTo.hidden = !whenColumn || !filterUsesRangeInput(operator);
		if (whenColumn && operator) {
			elements.pivotValueWhenValue.type = inputTypeFor(whenColumn.type, operator);
			elements.pivotValueWhenValue.placeholder = isRollingDate(operator) ? `How many ${valueLabelFor(operator).toLowerCase()}` : "Value";
			elements.pivotValueWhenValue.title = isRollingDate(operator) ? filterHint(whenColumn.type, operator) : "";
			elements.pivotValueWhenValueTo.type = inputTypeFor(whenColumn.type, operator);
			measure.when = { column: whenColumn.key, operator, value: filterNeedsValue(operator) ? elements.pivotValueWhenValue.value : "" };
			if (filterUsesRangeInput(operator)) measure.when.valueTo = elements.pivotValueWhenValueTo.value;
		} else delete measure.when;
		measure.decimals = decimalsFromInput(elements.pivotValueDecimals.value);
		if (staleChangeName(elements.pivotValueName.value, measure.showAs)) elements.pivotValueName.value = "";
		const named = withMeasureName(measure, elements.pivotValueName.value, state.availableColumns);
		if (named.name) measure.name = named.name;
		else if (fromOther) measure.name = otherName;
		else delete measure.name;
		// The box shows the default name until one is typed.
		elements.pivotValueName.placeholder = fromOther ? otherName : defaultMeasureLabel(measure, state.availableColumns);
	};
	elements.pivotValueWhenColumn.onchange = () => {
		fillWhenOperators();
		sync();
		draftChanged();
	};
	// A new field brings its own summary, unless one was chosen for the old.
	let shownColumn = measure.column || "";
	const typeOf = (key) => summaryType(state.availableColumns.find((column) => column.key === key));
	for (const control of [elements.pivotValueSameDays, elements.pivotValueWhenOperator, elements.pivotValueWhenValue, elements.pivotValueWhenValueTo, elements.pivotValueFunction, elements.pivotValueDenominator, elements.pivotValueTimeRule, elements.pivotValueTimeColumn, elements.pivotValueFormat, elements.pivotValueShowAs, elements.pivotValueDecimals, elements.pivotValueCompare, elements.pivotValueDirection, elements.pivotValueLetters, elements.pivotValueFlag, elements.pivotValueTolerance]) control.onchange = () => { sync(); draftChanged(); };
	// The on-plan band is one setting for every value compared with the same one.
	elements.pivotValueTolerance.onchange = () => {
		sync();
		shareTolerance(state.pivotDraft?.measures, measure);
		draftChanged();
	};
	elements.pivotValueColumn.onchange = () => {
		const chosen = elements.pivotValueColumn.value;
		elements.pivotValueFunction.value = summaryForNewField(elements.pivotValueFunction.value, shownColumn, chosen, typeOf);
		shownColumn = chosen;
		sync();
		draftChanged();
	};
	elements.pivotValueName.oninput = sync;
	sync();
	// The pivot panel is redrawn as values change, so find the button again.
	const settingsButton = () => elements.pivotMeasures.children[state.pivotDraft?.measures.indexOf(measure) ?? -1]?.querySelector(".pivot-measure-settings");
	dialog.onclose = () => {
		if (dialog.open || !state.pivotDraft || elements.pivotPanel.hidden) return;
		draftChanged();
	};
	openDocked(dialog, "pivot-value", { keep: "pivot", returnTo: settingsButton });
	elements.pivotValueName.focus();
}

function renderPivotRowRule(draft) {
	const rule = rowRuleForControls(draft);
	elements.pivotSortMeasure.replaceChildren(new Option("Default row order", "-1"));
	draft.measures.forEach((measure, index) => elements.pivotSortMeasure.append(new Option(pivotMeasureLabel(measure), String(index))));
	elements.pivotSortMeasure.value = rule ? String(rule.measureIndex) : "-1";
	if (elements.pivotSortBasis) elements.pivotSortBasis.textContent = sortBasisText(draft);
	// Within: whole rows, or one row field within the field above it.
	elements.pivotRankField.replaceChildren(new Option(draft.rows.length > 1 ? "Whole rows" : "All rows", ""));
	if (draft.rows.length > 1) draft.rows.forEach((key, index) => elements.pivotRankField.append(new Option(index ? `${dimensionLabel(state.availableColumns, key)} in each ${dimensionLabel(state.availableColumns, draft.rows[index - 1])}` : dimensionLabel(state.availableColumns, key), key)));
	elements.pivotRankField.value = draft.rows.length > 1 ? rankedField(rule, draft.rows) : "";
	setUnavailable(elements.pivotRankField, !rule ? "Choose a value to sort by first" : draft.rows.length < 2 ? "Sorting within a field needs two row fields" : "");
	elements.pivotSortDirection.value = rule?.direction || "desc";
	// Something typed that is not a number of rows stays, with its message, to be put right.
	if (!rule || !numberBoxProblem(elements.pivotRankLimit)) elements.pivotRankLimit.value = String(rule?.limit || "");
	elements.pivotValueOperator.value = rule?.operator || "";
	const ranked = rule ? draft.measures[rule.measureIndex] : null;
	if (!rule || !numberBoxProblem(elements.pivotValueThreshold)) elements.pivotValueThreshold.value = thresholdText(rule, ranked);
	elements.pivotValueThresholdLabel.textContent = shownAsPercentage(ranked) ? "This amount (%)" : "This amount";
	setUnavailable(elements.pivotSortMeasure, draft.rows.length ? "" : "Add a row field to sort its rows");
	if (rule) elements.pivotRankingDetails.open = true;
	for (const control of [elements.pivotSortDirection, elements.pivotRankLimit, elements.pivotValueOperator, elements.pivotValueThreshold]) setUnavailable(control, rule ? "" : "Choose a value to sort by first");
	elements.pivotRankOther.checked = Boolean(rule?.other);
	const problem = otherProblem({ ...draft, rowRule: rule });
	setUnavailable(elements.pivotRankOther, problem);
	// Said beside the box too, once there is a rule for Other to go with.
	layoutNote(elements.pivotRankOtherNote, rule && keepsRows(rule) ? problem : "");
}

function updatePivotRowRule() {
	const draft = state.pivotDraft;
	if (!draft) return;
	draft.rowRule = rowRuleFromControls({
		measure: elements.pivotSortMeasure.value,
		direction: elements.pivotSortDirection.value,
		limit: numberBoxProblem(elements.pivotRankLimit) ? draft.rowRule?.limit : elements.pivotRankLimit.value,
		operator: elements.pivotValueOperator.value,
		value: elements.pivotValueThreshold.value,
		field: draft.rows.length > 1 ? elements.pivotRankField.value : draft.rowRule?.field || "",
		other: elements.pivotRankOther.checked,
	}, draft.measures.length, draft.measures);
	// The panel ranks by the rows' totals, so a sort by one column ends here.
	delete draft.columnSort;
	draftChanged();
}

// adoptPivot makes a pivot definition the applied one. Charts on the worksheet
// follow its values, so a chart of a value that was renamed keeps working.
export function adoptPivot(next) {
	const before = state.pivot.measures || [];
	// Groups collapsed stay so while the fields they are of do.
	state.pivotCollapsed = keptCollapsed(state.pivotCollapsed || [], state.pivot.rows || [], next.rows || []);
	state.pivot = structuredClone(next);
	for (const object of activeWorksheet()?.objects || []) {
		if (object.type !== "chart") continue;
		const config = chartMeasuresAfter(resolveMeasures(object.config, before), before, state.pivot.measures, measureKeyOf, measureIdentity);
		object.config = { ...config, measureKeys: measureKeysFor(config, state.pivot.measures) };
	}
	state.pivotResult = null;
	state.pivotStale = false;
}

// loadPivot asks Snowflake for the applied pivot.
// pivotRequest is the structured definition of the applied pivot, as the server
// takes it for the grid and for "Export full pivot".
// `scope` is the search and filters of the rows it reads: the sheet's, unless
// the pivot shown is out of date and what it was built over is asked for.
export function pivotRequest(scope = state, of = state) {
	// Values from a table the pivot is compared with come from that table's own request.
	const measures = distinctAggregates(of.pivot.measures.filter((measure) => !measure.from));
	return {
		source: of.source, search: scope.search, searchColumns: scope.searchColumns.length ? scope.searchColumns : undefined, filters: scope.filters,
		calculatedColumns: calculatedColumnSpecs(of.calculatedColumns, of.worksheets),
		pivotFilters: of.pivot.filters?.length ? pivotFiltersForRequest(of.pivot.filters) : undefined,
		rows: of.pivot.rows, columns: of.pivot.columns, measures, rowRule: requestRowRule(of.pivot, measures, measureKeyOf), limit: leafCap(of.pivot),
		...sortOrdersEntry(of.columnLayout, [...of.pivot.rows, ...of.pivot.columns], { plain: true }),
		// The whole pivot's fields go with it, so that a read of only some of its
		// totals hides the same groups.
		...(of.pivot.hideBelow ? { hideSmall: { below: of.pivot.hideBelow, ...(of.pivot.hideOf ? { of: of.pivot.hideOf } : {}), rows: of.pivot.rows, columns: of.pivot.columns } } : {}),
	};
}

// distinctAggregates is each different summary the values need, once. A value
// shown twice, such as Sum of Net sales and the same sum as a % difference,
// reads one result column; how each copy is named, formatted and shown is
// worked out in the browser.
export function distinctAggregates(measures) {
	const seen = new Set();
	return (measures || []).filter((measure) => {
		const key = measureKeyOf(measure);
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

// `fresh` reads again though the server holds an answer from the last few
// minutes: a refresh asks for that, an update does not.
async function fetchPivot(request, signal, fresh = false) {
	return stampReads(heldAnswer(await api("/api/v1/pivot", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(fresh ? { ...request, fresh } : request),
		signal,
		fallbackMessage: "Pivot table failed",
	})));
}

// The whole-period date range of each query a pivot that leaves partial
// periods out has run, so changing its values asks once, not twice. Runtime
// only, as other query results are.
const wholeRanges = new Map();
const maximumWholeRanges = 50;

// pivotLeavingOutPartials runs a pivot. When it leaves partial periods out,
// the first run finds the dates the data covers; if a week, month, quarter or
// year at either end is partial, the pivot runs again filtered to the whole
// periods. result.wholePeriods says what it covers, for the banner. It returns
// the result and the request that built it, so a compared table is matched on
// the same periods.
async function pivotLeavingOutPartials(request, signal, fresh) {
	if (!state.pivot.wholePeriods) return { result: await fetchPivot(request, signal, fresh), request };
	const fields = [...(request.rows || []), ...(request.columns || [])];
	const latest = cleanLatestPeriods(state.pivot.latestPeriods);
	const key = JSON.stringify({ source: request.source, search: request.search, searchColumns: request.searchColumns, filters: request.filters, pivotFilters: request.pivotFilters, calculatedColumns: request.calculatedColumns, fields, latest });
	const narrowed = (whole) => ({ ...request, pivotFilters: [...(request.pivotFilters || []), ...whole.filters] });
	const build = async (whole) => {
		const narrowedRequest = narrowed(whole);
		return { result: { ...(await fetchPivot(narrowedRequest, signal, fresh)), wholePeriods: whole }, request: narrowedRequest };
	};
	// Read again, the data may end on a later day.
	const known = fresh ? null : wholeRanges.get(key);
	if (known) return build(known);
	// A pivot that hides small groups asks for the dates alone: its figures over
	// every day less those over whole periods would be a partial period's.
	const first = await fetchPivot(request.hideSmall ? { ...request, spansOnly: true } : request, signal, fresh);
	// The dates the whole data covers stay with it, so the header's "Latest
	// data" is where the data ends, not where the last whole period does.
	const whole = { ...latestPeriodFilters(fields, coveredSpans(first), latest), dataSpans: coveredSpans(first) };
	if (whole.none && request.hideSmall) return { result: { ...(await fetchPivot(request, signal, fresh)), wholePeriods: whole }, request };
	if (whole.none) return { result: { ...first, wholePeriods: whole }, request };
	wholeRanges.set(key, whole);
	while (wholeRanges.size > maximumWholeRanges) wholeRanges.delete(wholeRanges.keys().next().value);
	const spans = coveredSpans(first);
	const alreadyWhole = whole.kept.every((range) => spans.some((span) => span.column === range.column && span.first?.slice(0, 10) === range.first && span.last?.slice(0, 10) === range.last));
	if (alreadyWhole && !request.hideSmall) return { result: { ...first, wholePeriods: whole }, request: narrowed(whole) };
	return build(whole);
}

// withParents adds the totals a share of a parent divides by, where the pivot
// does not have them (pivot-parents.js), a compared table's values included.
async function withParents(result, request, signal, fresh) {
	const spread = result.blendSpreadField || "";
	const ownRows = Boolean(result.ownRows);
	const parents = {};
	await Promise.all(Object.entries(parentRequests(request, state.pivot, { spread, ownRows })).map(async ([axis, asked]) => {
		const read = await fetchPivot(asked, signal, fresh);
		// Months shared out over the innermost columns add up from the cells
		// instead, as do those of a table kept to the pivot's own rows.
		const joins = axis === "rows" || (!ownRows && spread !== request.columns.at(-1));
		parents[axis] = joins ? await blendPivot(read, asked, signal, fresh, { ...state.pivot, rows: asked.rows, columns: asked.columns }) : read;
	}));
	return Object.keys(parents).length ? { ...result, parents } : result;
}

// It says whether the person cancelled it.
// readRows remembers, by worksheet, which rows (search and filters) its pivot
// was last built over, so a build over changed rows says why it runs.
const readRows = new Map();

// waitingRows remembers, by worksheet, the rows a pivot that came back out of
// date was not built over: it waits for Update, whether or not updates are
// automatic, until the rows change again.
const waitingRows = new Map();

// builtBefore is what the worksheet's pivot was built over before the page was
// reloaded or the workbook opened, or null: when it was built since, or is
// waiting for no other rows than its view keeps. A column restricted since is
// searched no more.
function builtBefore(sheet, rowsKey) {
	const scope = activeConnectedTable()?.pivotBuiltOver;
	if (!scope || (readRows.has(sheet) && waitingRows.get(sheet) !== rowsKey)) return null;
	const restricted = restrictedKeys(state.columnLayout);
	const searched = scope.searchColumns.filter((key) => !restricted.has(key));
	const searchColumns = restricted.size && !searched.length ? searchScopeWithout([], state.availableColumns, "", { textTypes, limit: automaticSearchColumnLimit, restricted }) : searched;
	const built = { ...scopeOf(scope), searchColumns };
	return rowsKeyOf(built) === rowsKey ? null : built;
}

// largeSource says a table is very large, or of a size not known.
const largeSource = () => !(Number(state.exactCount ?? state.page?.approximateRows ?? NaN) < largeSourceRows);

// noteBuiltOver keeps with the worksheet what its pivot was built over, for a
// reload to bring it back rather than build it over rows changed since.
function noteBuiltOver(table, scope) {
	if (!table) return;
	const changed = !table.pivotBuiltOver || rowsKeyOf(table.pivotBuiltOver) !== rowsKeyOf(scope);
	table.pivotBuiltOver = scopeOf(scope);
	if (changed) actions.persistWorkbook();
}

// restrictedOf is the Set of the columns restricted in a table: this
// worksheet's ("") or one the pivot is compared with.
const restrictedOf = (source) => (source
	? new Set([...ruledKeys(source), ...sharedRestrictions(state.worksheets, source)])
	: new Set([...ruledKeys(state.source), ...restrictedKeys(state.columnLayout), ...sharedRestrictions(state.worksheets, state.source)]));

// restrictedNames name restricted fields as the grid does; another table's by
// its key in words, with the table.
const restrictedNames = (fields) => fields.map(({ key, from }) => (from ? `${plainColumnName(key)} (${otherTableName(from)})` : dimensionLabel(state.availableColumns, key)));

// hideRestrictedPivot takes a pivot that shows a restricted column off the
// screen, results kept for undo or a cancelled Update included. It is read
// again without the column (leaveOutRestricted). It says whether it did.
export function hideRestrictedPivot() {
	if (!pivotActive() || !restrictedPivotFields(state.pivot, restrictedOf).length) return false;
	state.pivotController?.abort();
	state.pivotResult = null;
	state.pivotStale = false;
	state.pivotHeld = null;
	return true;
}

// restrictedOutNow is what the bar says of the restricted columns the pivot is
// without: their names, and the count that stands in for their values.
function restrictedOutNow() {
	const table = activeConnectedTable();
	const { fields, taken } = leftOutNow(table, state.pivot, restrictedOf);
	return { names: restrictedNames(fields), instead: taken?.instead ? takenOutText({ ...taken, columns: [], order: "" }) : "", text: takenOutText(taken, (key) => restrictedFieldName(table, key), { future: true }) };
}

// leaveOutRestricted takes columns restricted since out of the pivot before
// it is read, and gives their names. A pivot that would have no field left,
// or whose updates wait for the person, is not read: null, and the worksheet
// says why. One changed by a restriction, or by lifting it, waits on a large
// table until Update asks for it, under the usual agreement: the names then
// come once that is given.
function leaveOutRestricted(automatic) {
	const table = activeConnectedTable();
	const each = { table, active: true, pivot: state.pivot, charts: pivotTables().find((candidate) => candidate.active)?.charts || [] };
	const next = leaveOut(table, state.pivot, each.charts, restrictedOf);
	const names = next ? restrictedNames(next.left) : [];
	const wait = (pending) => {
		state.pivotStatus = "restricted";
		state.pivotRestricted = pending;
		if (state.page) actions.render();
		announce(pending.text);
		return null;
	};
	if (next) hideRestrictedPivot();
	if (next?.stuck) return wait(restrictedPivotText(names, true));
	if (next) {
		if (table) table.pivotWaits = { lifted: false, columns: names };
		setPivot({ ...each, table: table || {} }, next);
		actions.persistWorkbook();
		refreshPivotPanel();
	}
	const waits = table?.pivotWaits;
	if (!waits && !(next && automatic && !liveUpdateEnabled())) return names;
	const question = largeScanQuestion("Building a pivot");
	if (automatic && (!liveUpdateEnabled() || question)) {
		return wait(waits?.lifted ? restrictedLiftedText(waits.columns) : restrictedPivotText(waits?.columns || names, false, restrictedOutNow().text));
	}
	const agreed = () => {
		delete table.pivotWaits;
		return names;
	};
	if (!question) return agreed();
	const sheet = state.activeWorksheetId;
	return askLargeScan(question).then((yes) => (yes && state.activeWorksheetId === sheet ? agreed() : null));
}

// `automatic` is a build nobody asked for here: a page read again, or a sheet
// shown again. With automatic updates off (a large table), a change to the rows
// it reads waits for Update, as a pivot in other spreadsheets waits for Refresh.
// `fresh` is a refresh: the pivot is read again, not answered from the cache.
export async function loadPivot({ automatic = false, fresh = false } = {}) {
	let cancelled = false;
	if (!pivotActive() || !state.source) {
		state.pivotResult = null;
		state.pivotStale = false;
		if (state.page) actions.render();
		return cancelled;
	}
	// Only a pivot a restriction changed waits here: any other is read at once.
	const checked = leaveOutRestricted(automatic);
	const leftOut = checked instanceof Promise ? await checked : checked;
	if (!leftOut) return cancelled;
	// Once this sheet's search or filters change, the pivot is built again over
	// the rows it now reads. On a large table that was agreed to for this tab,
	// but it is said, as an Update says it.
	const sheet = state.activeWorksheetId;
	const table = activeConnectedTable();
	const rowsNow = rowsKeyOf(pivotRequest());
	// A pivot that was out of date when the page was reloaded is out of date
	// still: it comes back over the rows it was built on. On a very large table
	// only from what the server holds, as a read there waits for Update.
	const before = automatic ? builtBefore(sheet, rowsNow) : null;
	if (before && state.pivotResult) {
		state.pivotStale = true;
		state.pivotStatus = "outdated";
		if (state.page) actions.render();
		return cancelled;
	}
	if (before) waitingRows.set(sheet, rowsNow);
	else waitingRows.delete(sheet);
	const scope = before || scopeOf(state);
	const rowsKey = rowsKeyOf(scope);
	if (!before && automatic && readRows.has(sheet) && readRows.get(sheet) !== rowsKey && !liveUpdateEnabled()) {
		// The pivot built over the old rows stays in view, marked out of date.
		state.pivotStale = Boolean(state.pivotResult);
		state.pivotStatus = "outdated";
		if (state.page) actions.render();
		announce(pivotPendingText("outdated").text);
		return cancelled;
	}
	if (leftOut.length) actions.showToast(leftOutOfPivotText(leftOut));
	else if (!before && readRows.has(sheet) && readRows.get(sheet) !== rowsKey && agreedScanNoted("Building a pivot")) {
		sayBuilding(`The rows changed (search or filters): updating the pivot over ${rowsReadInWords()} in Snowflake, as agreed for this tab`);
	}
	readRows.set(sheet, rowsKey);
	// A pivot kept from before a change of the rows is no longer what Cancel goes back to.
	if (!heldPivot()) state.pivotHeld = null;
	// The search and filters the pivot is built over are where the next change
	// to them starts from: a pivot sheet that never read rows has no other, and
	// without one, clearing its filters would be no step to undo.
	if (!state.queryBaseline) rememberLoadedQuery(state);
	for (const kept of [readRows, waitingRows]) while (kept.size > 100) kept.delete(kept.keys().next().value);
	state.pivotController?.abort();
	const controller = new AbortController();
	state.pivotController = controller;
	const epoch = state.requestEpoch;
	state.pivotStatus = "building";
	// A pivot kept from before is redrawn as updating.
	if (state.page && (!state.pivotResult || state.pivotStale)) actions.render();
	// Cancel or Esc: listed in Query history, unlike a build replaced by a newer one.
	let stoppedByPerson = false;
	actions.setLoading(true, "Building pivot table in Snowflake…", () => {
		stoppedByPerson = true;
		controller.abort();
	}, "Building pivot…");
	try {
		const askedAt = performance.now();
		const updateAsked = Date.now();
		const asked = { ...pivotRequest(scope), ...(before && largeSource() ? { heldOnly: true } : {}) };
		const own = await pivotLeavingOutPartials(asked, controller.signal, fresh);
		// The same days last year as a partial latest period, when a value asks.
		const sameDays = sameDaysRequest(own.request, state.pivot, coveredSpans(own.result));
		if (sameDays) own.result = { ...own.result, sameDays: { ...sameDays, request: undefined, result: sameDays.request && await fetchPivot(sameDays.request, controller.signal, fresh) } };
		// Values from a table the pivot is compared with join its cells by field
		// values, over the same periods.
		const blended = await blendPivot(own.result, own.request, controller.signal, fresh);
		// A Top N or value filter on a value as it is shown (a % difference from
		// the target) keeps its rows here, once the other table's values are in.
		const ranked = rankedHere(state.pivot, own.request.rowRule);
		const whole = await withParents(blended, own.request, controller.signal, fresh);
		const result = ranked ? keepShownRows(whole, state.pivot) : whole;
		if (!controller.signal.aborted && epoch === state.requestEpoch) await prepareMatrix(result, state.pivot);
		if (controller.signal.aborted || epoch !== state.requestEpoch) return;
		state.pivotStatus = before ? "outdated" : "";
		// Whether a search or filter narrowed the rows it was built over, for
		// the banner, which still says so while the pivot is out of date.
		result.filtered = Boolean(asked.search || asked.filters?.length || asked.pivotFilters?.length);
		// Their search and filters, to name the view it was built from.
		result.builtOver = { search: asked.search, searchColumns: asked.searchColumns, filters: asked.filters };
		// And those conditions, for what the dates cover.
		result.conditions = [...(asked.filters || []), ...(asked.pivotFilters || [])];
		result.rowsKey = rowsKey;
		result.restrictedOut = restrictedOutNow();
		// When its figures were read: a while ago for an answer the server held.
		const readEarlier = readBeforeAsked(result, updateAsked);
		result.readAt = new Date(readEarlier ?? Date.now()).toISOString();
		result.readBefore = heldFromBefore(readEarlier, updateAsked) ? (pivotTiming(result).ms === null ? "all" : "some") : "";
		// The definition it answers, for a figure shown from it (screen-figure.js).
		const { heldOnly, ...definition } = asked;
		result.askedAs = { request: JSON.stringify(definition), whole: JSON.stringify(own.request) === JSON.stringify(asked), asOf: table?.asOf || "" };
		state.pivotResult = result;
		state.pivotStale = Boolean(before);
		state.pivotHeld = null;
		noteBuiltOver(table, before ? table?.pivotBuiltOver : scope);
		notePivotRead();
		actions.render();
		// Read once laid out, so the time covers the drawing too.
		void elements.grid?.offsetHeight;
		noteWait(result, performance.now() - askedAt);
		renderPivotTime();
		// The pivot's time is its queries that ran: cells, row, column and grand
		// totals. Its size is the cells drawn, as the footer counts them.
		// One reused whole from the cache ran no query: it has no time or credits.
		recordRun("pivot", result.leaf, { cached: pivotTiming(result).ms === null, ...pivotCellCount(state.pivot, result, drawnPivotCells(elements.body)), elapsedMs: pivotTiming(result).ms ?? undefined });
		notePivotGroups(state.source, state.pivot, result);
		// What was read with it was read over the same rows.
		const readOver = { search: asked.search || "", searchColumns: asked.searchColumns || [], filters: asked.filters || [] };
		if (result.sameDays?.result) recordQuestion({ asked: readOver, question: "Same days last year", elapsedMs: pivotTiming(result.sameDays.result).ms ?? undefined, queryId: result.sameDays.result.leaf?.queryId || "", cached: Boolean(result.sameDays.result.leaf?.cached) });
		for (const parent of Object.values(result.parents || {})) recordQuestion({ asked: readOver, question: "Totals of the groups a % of parent divides by", elapsedMs: pivotTiming(parent).ms ?? undefined, queryId: parent.leaf?.queryId || "", cached: Boolean(parent.leaf?.cached) });
		if (result.comparedRead) recordQuestion({ asked: readOver, question: `Compare with ${result.comparedRead.name}`, ...result.comparedRead });
		announce(before ? pivotPendingText("outdated").text : `Pivot ready: ${elements.visibleRows.textContent}`);
	} catch (error) {
		if (error.notHeld) {
			// Nothing ran and nothing failed: the sheet says it waits for Update.
			if (state.pivotController === controller) {
				state.pivotStatus = "unheld";
				state.pivotHeld = null;
				announce(pivotPendingText("unheld").text);
			}
			return cancelled;
		}
		// Only this request's own outcome: a newer request has its own status.
		if (state.pivotController === controller) state.pivotStatus = error.name === "AbortError" ? "cancelled" : error.message;
		if (error.name === "AbortError" && stoppedByPerson) {
			recordFailure("pivot", "", { cancelled: true });
			cancelled = true;
			// The pivot that was showing comes back, as the rows of a cancelled
			// query stay on screen, and the change is waiting again.
			if (state.pivotController === controller && putBackHeld()) {
				notePivotRead();
				actions.persistWorkbook();
				actions.render();
				refreshPivotPanel();
			}
		} else if (state.pivotController === controller) state.pivotHeld = null;
		if (error.name !== "AbortError") {
			actions.showToast(error.message);
			if (epoch === state.requestEpoch) recordFailure("pivot", error.message);
		}
	} finally {
		if (state.pivotController === controller) {
			state.pivotController = null;
			actions.setLoading(false);
			// What it said it was doing is done.
			dismissToast(buildingMessage);
			if ((!state.pivotResult || state.pivotStale) && state.page && epoch === state.requestEpoch) actions.render();
		}
	}
	return cancelled;
}

// sayBuilding shows what a build reads; the message goes when the build ends.
let buildingMessage = "";
function sayBuilding(message) {
	buildingMessage = message;
	actions.showToast(message);
}

async function applyPivot({ keepOpen = false, byItself = false, begun = () => {} } = {}) {
	clearTimeout(liveTimer);
	const draft = state.pivotDraft;
	const problem = draftProblem(draft);
	if (problem) {
		elements.pivotHint.textContent = problem;
		return;
	}
	// A pivot groups every row the filters leave, as a whole-column total does,
	// so on a very large table it asks first, by the same rule. Sorting,
	// collapsing or refreshing a pivot already agreed to does not ask again.
	const sheetId = state.activeWorksheetId;
	const question = largeScanQuestion("Building a pivot");
	if (question && !(await askLargeScan(question))) return;
	// Once agreed, the question is not asked again on this tab; saying so keeps
	// every Update telling the person (and a screen reader) what it does.
	if (!question && agreedScanNoted("Building a pivot")) sayBuilding(`Updating the pivot over ${rowsReadInWords(draft)} in Snowflake, as agreed for this tab`);
	// The question is modal, so the draft is still the one agreed to, even if
	// the panel was opened again (a fresh copy) meanwhile. Only a change of
	// worksheet drops it.
	if (state.activeWorksheetId !== sheetId) return;
	// A sort by a value that the new rows do not keep goes from the draft as
	// well as from the pivot, so the panel does not still say changes wait.
	const shape = withoutCarriedSort(appliedShape(draft), state.pivot);
	// A sort the new ranking replaced goes from the draft too.
	for (const key of ["labelSort", "columnSort"]) if (!(key in shape)) delete draft[key];
	state.pivotDraft = shape.rowRule || !draft.rowRule ? draft : { ...draft, rowRule: null };
	const before = pivotSnapshot();
	noteBuilt(sheetId, shape.measures, state.pivotResult ? state.pivot?.measures : [], byItself);
	holdPivot();
	adoptPivot(shape);
	recordPivotStep("Pivot update", before);
	actions.persistWorkbook();
	if (!keepOpen) closePivotPanel();
	// The panel, open beside the pivot, no longer has changes waiting.
	refreshPivotPanel();
	begun();
	await loadPivot();
}

// clearPivot removes the pivot (Clear pivot, Remove pivot). It goes on the
// undo stack with the edits, sorts and layout changes, so Ctrl+Z brings it
// back as it was.
function clearPivot() {
	const before = pivotSnapshot();
	const names = sheetNames();
	removePivot();
	if (!pivotHasFields(before.pivot)) return;
	// A sheet still named for its pivot shows rows now: it is named as one.
	if (before.pivotSheet && /^Pivot( \(\d+\))?$/.test(names.tab)) giveSheetNames({ tab: `Worksheet ${nextWorksheetNumber(state.worksheets)}`, heading: names.heading.replace(/\s+pivot$/i, "") });
	pushAction(state.editUndo, { label: "Remove pivot", domain: "pivot", previous: { ...before, names }, next: { ...pivotSnapshot(), names: sheetNames() } }, editHistoryLimit);
	state.editRedo = [];
	actions.showToast("Pivot removed · Ctrl+Z puts it back");
	// The button that removed it is gone with the pivot: the grid keeps the
	// keyboard, so Ctrl+Z works at once.
	elements.grid.focus({ preventScroll: true });
}

// sheetNames are the open worksheet's tab and the heading over it.
const sheetNames = () => ({ tab: state.worksheetName, heading: activeConnectedTable()?.name || "" });

function giveSheetNames({ tab, heading }) {
	const table = activeConnectedTable();
	if (tab !== state.worksheetName) actions.renameActiveWorksheet(uniqueWorksheetName(tab, state.worksheets.filter((sheet) => sheet.id !== state.activeWorksheetId).map((sheet) => sheet.name)));
	if (!table || !heading || table.name === heading) return;
	table.name = heading;
	elements.connectedTableName.value = heading;
	elements.connectedTableName.closest?.("h1")?.setAttribute("aria-label", heading);
	actions.persistWorkbook();
}

const pivotHasFields = (pivot) => Boolean(pivot?.rows?.length || pivot?.columns?.length || pivot?.measures?.length);

// restorePivot puts a remembered pivot back: undo and redo of removing it, of
// an update and of a sort. One whose result is still kept is drawn at once;
// another is read, with the one that was showing in view meanwhile.
export function restorePivot(snapshot) {
	if (snapshot.names) giveSheetNames(snapshot.names);
	if (!pivotHasFields(snapshot.pivot)) {
		removePivot({ keepSheet: snapshot.pivotSheet });
		return;
	}
	clearTimeout(liveTimer);
	const building = state.pivotController;
	state.pivotController = null;
	if (building) {
		building.abort();
		actions.setLoading(false);
	}
	const shown = pivotActive();
	holdPivot();
	if (shown) adoptPivot(snapshot.pivot);
	else state.pivot = structuredClone(snapshot.pivot);
	noteRestored(snapshot);
	state.pivotDraft = elements.pivotPanel?.hidden === false ? draftFromPivot(state.pivot, true) : null;
	state.pivotCollapsed = new Set(snapshot.collapsed || []);
	const table = activeConnectedTable();
	if (table) table.pivotSheet = snapshot.pivotSheet;
	restoreSheetReferences(state.activeWorksheetId, state.worksheetName);
	if (!shown) clearPivotSelection();
	actions.persistWorkbook();
	refreshPivotPanel();
	const kept = hideRestrictedPivot() ? null : keptResult();
	if (!kept) {
		actions.render();
		loadPivot();
		return;
	}
	state.pivotResult = kept;
	if (kept.builtOver) noteBuiltOver(table, kept.builtOver);
	state.pivotHeld = null;
	state.pivotStatus = "";
	notePivotRead();
	actions.render();
}

// notePivotRead has the table's refresh time, data freshness and query ID say
// when the pivot shown was read, which may be before now.
function notePivotRead() {
	const table = activeConnectedTable();
	const result = state.pivotResult;
	if (!table || !result?.readAt) return;
	table.lastRefreshedAt = result.readAt;
	if (result.leaf?.queryId) table.lastQueryId = result.leaf.queryId;
}

// viewSnapshot is a pivot worksheet's whole view: its pivot, and the search,
// filters and sort of the rows under it.
const viewSnapshot = () => ({ ...pivotSnapshot(), definition: definitionOf(state) });

// returnToPivotView goes back to a pivot run earlier, over the rows it was
// built on, as one step: Ctrl+Z puts back the pivot and the rows' search and
// filters that were showing.
export function returnToPivotView(pivot, definition) {
	const previous = viewSnapshot();
	const next = { pivot: structuredClone(pivot), pivotSheet: previous.pivotSheet, collapsed: [], definition: definitionOf(definition) };
	stopFollowingIfChanged(previous.definition, next.definition);
	pushAction(state.editUndo, { label: "Return to an earlier view", domain: "pivotView", previous, next }, editHistoryLimit);
	state.editRedo = [];
	return restorePivotView(next, "Returning to an earlier view…");
}

// buildOverFilters builds the pivot showing over other filters at once (its
// data sheet's, or the dates an offer adds), as one step.
export async function buildOverFilters(filters, label, message) {
	const sheet = state.activeWorksheetId;
	const question = largeScanQuestion("Building a pivot");
	if (question && !(await askLargeScan(question))) return;
	if (state.activeWorksheetId !== sheet || !pivotActive()) return;
	const previous = viewSnapshot();
	const next = { ...previous, definition: { ...previous.definition, filters: structuredClone(filters) } };
	stopFollowingIfChanged(previous.definition, next.definition);
	pushAction(state.editUndo, { label, domain: "pivotView", previous, next }, editHistoryLimit);
	state.editRedo = [];
	await restorePivotView(next, message);
}

// restorePivotView shows a remembered pivot view: returning to it, and undo
// and redo of that. The same pivot stays in view until it is read again.
export function restorePivotView(snapshot, message) {
	if (!pivotHasFields(snapshot.pivot)) removePivot();
	else {
		clearTimeout(liveTimer);
		state.pivotController?.abort();
		if (JSON.stringify(snapshot.pivot) !== JSON.stringify(state.pivot)) adoptPivot(snapshot.pivot);
		state.pivotDraft = elements.pivotPanel?.hidden === false ? draftFromPivot(state.pivot, pivotActive()) : null;
		const table = activeConnectedTable();
		if (table) table.pivotSheet = snapshot.pivotSheet;
		clearPivotSelection();
		// It was asked for, so it is built at once, not left to wait for Update.
		readRows.delete(state.activeWorksheetId);
		waitingRows.delete(state.activeWorksheetId);
		if (table) table.pivotBuiltOver = null;
		refreshPivotPanel();
	}
	return applyQueryDefinition(snapshot.definition, message);
}

// `keepSheet` leaves the empty pivot sheet it was built on: undoing its first
// Update, not removing it.
function removePivot({ keepSheet = false } = {}) {
	// The sheet goes back to its rows: what read the pivot's cells is #REF!.
	if (!keepSheet && pivotHasFields(state.pivot)) breakSheetReferences(state.activeWorksheetId, state.worksheetName);
	keepResult();
	// Chart settings describe the pivot that is going away.
	closeOtherPanels("pivot");
	clearTimeout(liveTimer);
	state.pivotController?.abort();
	state.pivot = { rows: [], columns: [], measures: [] };
	state.pivotResult = null;
	state.pivotHeld = null;
	state.pivotDraft = null;
	state.pivotCollapsed = new Set();
	// Removing the pivot goes back to the rows, even on a sheet made for one.
	const table = activeConnectedTable();
	if (table) Object.assign(table, { pivotSheet: keepSheet, pivotBuiltOver: null });
	readRows.delete(state.activeWorksheetId);
	waitingRows.delete(state.activeWorksheetId);
	clearPivotSelection();
	actions.persistWorkbook();
	if (keepSheet) {
		if (elements.pivotPanel?.hidden === false) state.pivotDraft = draftFromPivot(state.pivot, false);
		refreshPivotPanel();
		actions.render();
		return;
	}
	closePivotPanel();
	// The rows were read for the pivot, unsorted: read them in the sheet's order.
	if (state.page?.readForPivot) actions.resetPaging("Reading the rows…");
	else actions.render();
}

export function registerPivotEvents() {
	registerNumberLabels();
	registerNumberBands();
	elements.pivotOtherSource.addEventListener("change", () => {
		const draft = state.pivotDraft;
		const chosen = elements.pivotOtherSource.value;
		elements.pivotOtherSource.dataset.chosen = chosen;
		// One other table at a time: its values go when another is chosen, or none.
		if (draft) draft.measures = draft.measures.filter((measure) => !measure.from || measure.from === chosen);
		draftChanged();
	});
	registerPanel("pivot", closePivotPanel);
	elements.pivotButton.addEventListener("click", () => {
		if (!elements.pivotPanel.hidden) closePivotPanel();
		else if (state.page && !pivotActive() && !isPivotSheet()) insertPivotSheet();
		else openPivotPanel();
	});
	elements.closePivot.addEventListener("click", closePivotPanel);
	elements.pivotFieldSearch.addEventListener("input", renderPivotPanel);
	elements.pivotFields.addEventListener("keydown", moveInFieldList);
	elements.pivotFields.addEventListener("focusin", (event) => {
		const field = event.target?.closest?.(".pivot-field");
		if (field) lastFieldKey = field.dataset.fieldKey;
		if (event.target?.dataset?.part) rove(event.target);
	});
	// Ctrl+Enter anywhere in the panel applies it, as a dialog's default button does.
	elements.pivotPanel.addEventListener("keydown", (event) => {
		if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.altKey) return;
		if (elements.applyPivot.hidden || elements.applyPivot.disabled) return;
		event.preventDefault();
		elements.applyPivot.click();
	});
	for (const control of [elements.pivotSortMeasure, elements.pivotRankField, elements.pivotSortDirection, elements.pivotRankLimit, elements.pivotValueOperator, elements.pivotValueThreshold, elements.pivotRankOther]) {
		control.addEventListener("change", updatePivotRowRule);
	}
	// + Add value asks which field, as a spreadsheet's field list does: a menu
	// of the number fields (the one it would have added first) and a count.
	elements.addPivotMeasure.setAttribute("aria-haspopup", "menu");
	elements.addPivotMeasure.addEventListener("click", () => {
		if (!state.pivotDraft || state.pivotDraft.measures.length >= maximumPivotMeasures) return;
		const numbers = numericColumns(offered().filter((column) => pivotFieldUsable(column, warehouseFormulas())), warehouseFormulas());
		const percentKeys = numbers.filter((column) => summaryType(column) === "percent").map((column) => column.key);
		const choices = addValueChoices(state.pivotDraft.measures, numbers, percentKeys);
		openPivotFieldMenu(elements.addPivotMeasure, "value", choices.map(({ id, label }) => ({ id, label })), (id) => {
			const choice = choices.find((entry) => entry.id === id);
			if (!choice || !state.pivotDraft) return;
			const before = state.pivotDraft.measures;
			state.pivotDraft.measures = withAddedMeasure(state.pivotDraft.measures, choice.measure, builtMeasures());
			draftChanged();
			afterAddedValue(before);
			// Said, as removing one is: the new value appears below the button.
			// The first one takes the place of the row count a new pivot starts with.
			const last = state.pivotDraft.measures.at(-1);
			const added = before.includes(last) ? null : last;
			if (added) announce(`${pivotMeasureLabel(added, state.pivotDraft.measures)} added to values`);
			// The menu that had the keyboard is gone: it goes to the new value.
			(added ? elements.pivotMeasures.lastElementChild?.querySelector(".pivot-measure-settings") : elements.addPivotMeasure)?.focus();
		}, "Add a value");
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
			dropPivotField(zone.dataset.axis);
		});
	}
	// Values takes a dropped field too, as a sum or a count.
	const valuesZone = elements.pivotValuesZone;
	valuesZone.addEventListener("dragover", (event) => {
		event.preventDefault();
		valuesZone.classList.add("drag-over");
	});
	valuesZone.addEventListener("dragleave", () => valuesZone.classList.remove("drag-over"));
	valuesZone.addEventListener("drop", (event) => {
		event.preventDefault();
		valuesZone.classList.remove("drag-over");
		addValueFromField(state.pivotDraggedField);
	});
	for (const [control, field] of [[elements.pivotGrandTotalRow, "grandTotalRow"], [elements.pivotGrandTotalColumn, "grandTotalColumn"], [elements.pivotSubtotals, "subtotals"]]) {
		control.addEventListener("change", () => setLayoutOption(field, control.checked ? undefined : false));
	}
	elements.pivotLayoutForm.addEventListener("change", () => setLayoutOption("layout", elements.pivotLayoutForm.value === "tabular" ? "tabular" : undefined));
	elements.pivotSubtotalsAt.addEventListener("change", () => setLayoutOption("subtotalsAt", elements.pivotSubtotalsAt.value === "bottom" ? "bottom" : undefined));
	elements.pivotFlatRows?.addEventListener("change", () => setFlatRows(elements.pivotFlatRows.checked));
	elements.pivotSparkline.addEventListener("change", () => setLayoutOption("sparkline", elements.pivotSparkline.value || undefined));
	elements.pivotWholePeriods.addEventListener("change", () => {
		const draft = state.pivotDraft;
		if (!draft) return;
		if (elements.pivotWholePeriods.checked) draft.wholePeriods = true;
		else {
			delete draft.wholePeriods;
			delete draft.latestPeriods;
		}
		draftChanged();
	});
	registerHideSmall(elements.pivotHideSmall, elements.pivotHideBelow, () => state.pivotDraft, draftChanged, elements.pivotHideOf);
	registerLatestPeriods(elements.pivotLatestPeriods, () => state.pivotDraft, draftChanged, () => {
		latestChanged = true;
		if (state.pivotDraft) syncLatestPeriods(state.pivotDraft);
	});
	elements.pivotFiscalStart.replaceChildren(...months.map((name, index) => new Option(name, String(index + 1))));
	elements.pivotFiscalStart.addEventListener("change", () => {
		const draft = state.pivotDraft;
		if (!draft) return;
		const start = Number(elements.pivotFiscalStart.value);
		if (start > 1) draft.fiscalStart = start;
		else delete draft.fiscalStart;
		// Fields already grouped by fiscal period follow the new start month.
		draft.rows = draft.rows.map((key) => withFiscalStart(key, start));
		draft.columns = draft.columns.map((key) => withFiscalStart(key, start));
		if (draft.rowRule?.field) draft.rowRule = { ...draft.rowRule, field: withFiscalStart(draft.rowRule.field, start) };
		for (const [column, bucket] of fieldBuckets) if (isFiscalBucket(bucket)) fieldBuckets.set(column, withFiscalStart(`${column}@${bucket}`, start).slice(column.length + 1));
		draftChanged();
	});
	elements.pivotLive.addEventListener("change", () => {
		try { localStorage.setItem(livePreferenceKey, elements.pivotLive.checked ? "on" : "off"); } catch { /* not remembered */ }
		draftChanged();
	});
	elements.pivotFilterColumn.addEventListener("change", () => { refreshFilterForm(); suggestFilterValues(); });
	elements.pivotFilterOperator.addEventListener("change", refreshFilterForm);
	elements.pivotFilterValue.addEventListener("input", () => { showFilterNote(); suggestFilterValues(); });
	elements.pivotFilterValueTo.addEventListener("input", () => showFilterNote());
	elements.pivotFilterValueTo.addEventListener("keydown", (event) => { if (event.key === "Enter") addPivotFilterFromForm(); });
	elements.pivotFilterValue.addEventListener("keydown", (event) => {
		if (event.key === "Enter") addPivotFilterFromForm();
		if (event.key === "ArrowDown" && largeScanQuestion(valuesRead)) suggestFilterValues({ ask: true });
	});
	elements.addPivotFilter.addEventListener("click", addPivotFilterFromForm);
	elements.pivotLeafLimit.addEventListener("change", () => {
		if (!state.pivotDraft) return;
		const limit = Number(elements.pivotLeafLimit.value);
		if (limit === 500) delete state.pivotDraft.leafLimit;
		else state.pivotDraft.leafLimit = limit;
		draftChanged();
	});
	elements.applyPivot.addEventListener("click", () => {
		const bad = firstBadNumber(elements.pivotPanel);
		if (bad) bad.focus();
		else updateFromPanel();
	});
	elements.discardPivot?.addEventListener("click", () => {
		clearTimeout(liveTimer);
		state.pivotPendingDraft = null;
		state.pivotDraft = draftFromPivot(state.pivot, pivotActive());
		clearFilterForm();
		// Not kept to be put right: it goes with the other changes.
		elements.pivotValueThreshold.value = "";
		renderPivotPanel();
	});
	elements.clearPivot.addEventListener("click", clearPivot);
	elements.exitPivot.addEventListener("click", clearPivot);
	elements.pivotLargest?.addEventListener("click", keepLargestRows);
	elements.pivotHideSmallOffer?.addEventListener("click", hideSmallGroups);
	elements.pivotWholeOffer?.addEventListener("click", leaveOutPartialPeriods);
	elements.pivotStaleButton?.addEventListener("click", updateFromBanner);
	elements.pivotClearSearch?.addEventListener("click", () => {
		// The button goes with the search: the grid keeps the keyboard.
		elements.grid.focus({ preventScroll: true });
		showQueryDefinition({ ...definitionOf(state), search: "" }, "Clearing the pivot's search…");
	});
	elements.pivotCountValues?.addEventListener("click", countFieldValues);
	elements.pivotWider?.addEventListener("click", raiseCellLimit);
}
