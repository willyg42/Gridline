// Draws a pivot result: row labels with collapse toggles and drill buttons,
// one column per column value and measure, row and column totals, and a grand
// total row. Double-clicking a cell shows the rows behind it.
import { restrictedBrief, restrictedNote } from "./pivot-restricted.js";
import { dimensionLabel, splitDimension } from "./field-keys.js";
import { buildTimeSeries, connectedTableForWorksheet, isHidden, measureIdentity, periodText, previousRows, ruleLeavesOut, showAsFraction, sortRowNodes, sortRowNodesByValue, timeKinds, varianceOf } from "./globals.js";
import { elements } from "./elements.js";
import { bracketsNegatives } from "./number-format-code.js";
import { headingBand, setHeading } from "./pivot-band.js";
import { fitPivotEdges, settlePivotScroll } from "./pivot-scroll.js";
import { LightCell, newElement, setExact } from "./light-cell.js";
import { pivotMatrix, settingsWithoutOrder } from "./pivot-matrix.js";
import { decoratePivotRows, drawPivotWindow, drawsWindow, fitPivotWindow, pivotCellsWith, pivotRowsKept, showPivotWindow, windowedPivot } from "./pivot-window.js";
import { emptyPivotText, readNoData } from "./no-rows-model.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { paintPivotCells } from "./conditional-format.js";
import { showToast } from "./toast.js";
import { announce } from "./announce.js";
import { number } from "./format.js";
import { evenDecimals } from "./column-decimals.js";
import { pivotRowPlan } from "./pivot-rows.js";
import { changePivot, heldPivot } from "./pivot-steps.js";
import { addsUp, flatGroupOthers, groupOthers, groupOtherShown, otherDrawn, otherLabel as otherRowLabel, otherShown, otherValues, withGroupOthers } from "./pivot-other.js";
import { shownScope } from "./pivot-scope.js";
import { restrictedKeys } from "./restricted-columns.js";
import { activeConnectedTable, tableReadKey } from "./workbook-access.js";
import { activeColumnSort, flatRows, keepsRows, measureFormat, measureLabel, measureName, nextHeaderRule, numberedNames, previousPeriodHeading, changeHeading, shownInOrder, shownMeasureLabel, shownOrder, sortedValueText, nextLabelSort, noteShownShareDecimals, forgetShownShareDecimals, pivotLayout, pivotRowHeading, valueFilterText, percentDecimals, showAsLabel, varianceChoice, rowOrderOf, rowsLeftOut, widerLimit, pivotBannerParts } from "./pivot-draft.js";
import { renderFormulaError } from "./grid-selection.js";
import { describeGrid, labelGridRoles } from "./grid-a11y.js";
import { noteActiveCellInView, numberPivotRows, renderPivotSelection, selectFirstCellIfFocused } from "./pivot-selection.js";
import { isPivotNoteKey, noteMeta, noteOverdue, noteStatus, noteText, pivotNoteKey } from "./cell-notes-model.js";
import { fillSparkline, fillSparklineNote } from "./sparkline.js";
import { cellPartials, partialMonths } from "./cell-partials.js";
import { calendarCoverageText, coverageAdvice } from "./calendar-coverage.js";
import { bannerPart, showBanner } from "./pivot-banner.js";
import { defaultHideBelow, hiddenAt, hiddenGroupsText, hiddenRowsText, hiddenTitle, smallGroupsOffer } from "./small-groups.js";
import { normalizeSavedViews, pivotViewNote } from "./saved-views-model.js";
import { pickedSoFar } from "./pivot-picked.js";
import { offerButton, periodOffers } from "./period-offers.js";
import { coveredSpans, crossesMonths, drawnPartialText, drawnPartials, partialSteps, earlierPeriodOffer, endDay, endSpans, noBaseText, nothingToCompareText, tableSpans } from "./partial-periods.js";

// sortPivotRows ranks the pivot's rows by one value's totals, cycling largest
// first, smallest first, and off, and asks Snowflake for the new order.
export function sortPivotRows(measureIndex) {
	if (measureIndex < 0) return;
	const { labelSort, columnSort, ...rest } = state.pivot;
	const rowRule = nextHeaderRule(state.pivot.rowRule, measureIndex);
	const here = reorderHere(rowRule) || sameRowsKept(state.pivot.rowRule, rowRule);
	applySort({ ...rest, rowRule }, !here);
}

// applySort puts the rows in a new order, as one step for Ctrl+Z: drawn from
// the result here or, with `ask`, as Snowflake returns them.
function applySort(next, ask) {
	sortedOnGrid = true;
	changePivot(next, "Pivot sort", { read: ask });
	sortsInDraft();
	actions.persistWorkbook();
	showSorted(ask);
}

// sortedText says the rows' order after a sort, as a screen reader hears it.
export function sortedText(pivot, columns) {
	if (pivot.labelSort) return `Rows sorted by ${pivotRowHeading(pivot.rows, columns)}, ${pivot.labelSort === "asc" ? "A to Z" : "Z to A"}`;
	const order = shownOrder(pivot.rowRule);
	const measure = order ? pivot.measures[pivot.rowRule.measureIndex] : null;
	if (!measure) return "Rows back in their own order";
	return `Rows sorted by ${sortedValueText(pivot, columns)}, ${order === "desc" ? "largest to smallest" : "smallest to largest"}`;
}

// showSorted draws the rows in their new order, here or, with `ask`, as
// Snowflake returns them, and says the order once they are.
function showSorted(ask) {
	const text = sortedText(state.pivot, state.availableColumns);
	if (!ask) {
		actions.render();
		announce(text);
		return;
	}
	const sheet = state.activeWorksheetId;
	Promise.resolve(actions.loadPivot()).then((cancelled) => {
		if (cancelled || !state.pivotResult || state.activeWorksheetId !== sheet) return;
		// In place of "Pivot ready" alone, said a moment ago.
		announce(`${text}. Pivot ready: ${elements.visibleRows?.textContent || ""}`);
	});
}

// sortsInDraft copies the sort just made on the grid (a heading, a value's
// menu) into the Pivot panel's draft when the panel is open, so its Update
// keeps the order rather than putting back the one it opened with, and draws
// the panel again, so its Order says the same as the arrow on the heading.
function sortsInDraft() {
	const draft = state.pivotDraft;
	if (!draft) return;
	for (const key of ["labelSort", "columnSort"]) {
		if (state.pivot[key] === undefined) delete draft[key];
		else draft[key] = structuredClone(state.pivot[key]);
	}
	draft.rowRule = state.pivot.rowRule ? structuredClone(state.pivot.rowRule) : null;
	actions.refreshPivotPanel();
}

// sortPivotRowsBy puts the rows in order of one value, largest ("desc") or
// smallest first, as the right-click menu asks; a Top N or value rule keeps
// its limit.
// A sort from a value under a column (Dec 2025) puts the rows in order of
// that column's values, as a desktop pivot does: `column` is the column's
// { key, label }. The order is worked out here from the cells returned; a Top
// or Bottom N still picks its rows by their totals.
export function sortPivotRowsBy(measureIndex, direction, column = null) {
	if (measureIndex < 0) return;
	const { labelSort, columnSort, ...rest } = state.pivot;
	const rule = state.pivot.rowRule;
	// The rows a Top or Bottom N kept, by the value it ranks: put in this order
	// here, keeping the same rows.
	if (rule?.limit > 0 && rule.measureIndex === measureIndex && !column?.key) {
		applySort({ ...rest, rowRule: shownInOrder(rule, direction) }, false);
		return;
	}
	const byColumn = column?.key && !rule?.limit && !rule?.operator ? { columnSort: { key: column.key, label: column.label || "", measureIndex, direction } } : {};
	const rowRule = { measureIndex, direction, limit: rule?.limit || 0, operator: rule?.operator || "", value: rule?.value || 0, ...(rule?.field ? { field: rule.field } : {}), ...(rule?.other ? { other: true } : {}) };
	const here = reorderHere(rowRule);
	applySort({ ...rest, ...byColumn, rowRule }, !here);
}

// sortPivotColumn is a click on a value's heading under a column (Sep 2026):
// the rows go largest first by that column's values, then smallest first,
// then back to their own order, as a click on a total's heading cycles.
export function sortPivotColumn(measureIndex, column) {
	if (measureIndex < 0 || !column?.key) return;
	const rule = state.pivot.rowRule;
	const current = activeColumnSort(state.pivot)?.key === column.key && rule?.measureIndex === measureIndex ? rule.direction : "";
	if (current !== "asc") {
		sortPivotRowsBy(measureIndex, current === "desc" ? "asc" : "desc", column);
		return;
	}
	const { labelSort, columnSort, ...rest } = state.pivot;
	applySort({ ...rest, rowRule: keepsRows(rule) ? rule : null }, true);
}

// The most rows a ranking keeps (the warehouse's limit for one).
export const largestRowsKept = 100;

// largestOffer is the banner's offer when a pivot has more rows than it can
// show: it was cut off where the cell limit fell, in label order, so it
// offers the largest rows by the first value instead, as a Top N ranking.
// Null when there is nothing to offer: it was not cut off, it already ranks
// or filters its rows, or it has no value to rank by or column fields (whose
// cells, not rows, fill the limit).
export function largestOffer(pivot, result, columns) {
	if (!result?.leaf?.truncated || pivot?.rowRule || !pivot?.rows?.length || pivot.columns?.length || !pivot.measures?.length) return null;
	const measure = measureLabel(pivot.measures[0], columns);
	return { text: `Show the ${largestRowsKept} largest`, title: `Keep the ${largestRowsKept} ${dimensionLabel(columns, pivot.rows[0])} rows with the largest ${measure}, and a total of all rows, instead of the first rows by label` };
}

// keepLargestRows takes the offer: the pivot keeps its largest rows.
export function keepLargestRows() {
	if (!largestOffer(state.pivot, state.pivotResult, state.availableColumns)) return;
	changePivot({ ...state.pivot, rowRule: { measureIndex: 0, direction: "desc", limit: largestRowsKept, operator: "", value: 0, field: state.pivot.rows[0] } }, "Pivot ranking");
	if (state.pivotDraft) state.pivotDraft.rowRule = { ...state.pivot.rowRule };
	actions.persistWorkbook();
	actions.loadPivot();
}

// partialComparisonNote is the banner's note when shown changes compare a
// partial period (a month with only some of its days) with a whole one: the
// cells are marked * and the note says what the mark means. With partial
// periods already left out, or nothing marked, there is none.
export function partialComparisonNote(pivot, marked) {
	if (!marked || pivot?.wholePeriods) return "";
	return " · * worked out from a partial period, not like for like";
}

// appendPeriodOffers adds to an empty pivot's message a button for the latest
// period that has data, when a filter such as Last month falls after the end
// of the table's data.
function appendPeriodOffers(note) {
	const offers = periodOffers(tableSpans(state.pivotResult, tableReadKey(state.pivotResult)), { pivot: state.pivot });
	if (!offers.length) return;
	const line = document.createElement("div");
	line.className = "pivot-period-offers";
	line.append(...offers.map(({ filter, offer }) => offerButton(filter, offer)));
	note.append(line);
}

// leaveOutPartialPeriods takes the banner's offer: the pivot shows only the
// periods the data covers in full, as the panel's Leave out partial periods does.
export function leaveOutPartialPeriods() {
	if (!state.pivot || state.pivot.wholePeriods) return;
	changePivot({ ...state.pivot, wholePeriods: true }, "Leave out partial periods");
	if (state.pivotDraft) state.pivotDraft.wholePeriods = true;
	// The panel, open beside the pivot, ticks its box.
	actions.refreshPivotPanel();
	actions.persistWorkbook();
	actions.loadPivot();
}

// restrictedNow says whether a pivot touches a restricted column: one it is
// filtered by, or that was taken out of it.
export function restrictedNow(pivot) {
	const restricted = restrictedKeys(state.columnLayout);
	return Boolean(state.pivotResult?.restrictedOut?.names?.length || (pivot?.filters || []).some((filter) => restricted.has(filter.column)));
}

// hideOfLabel names the column whose different values size a small group.
const hideOfLabel = () => (state.pivot?.hideOf ? state.availableColumns.find((column) => column.key === state.pivot.hideOf)?.label || state.pivot.hideOf : "");

// hideSmallGroups takes an offer to hide small groups: one step for Ctrl+Z, as
// ticking it in the panel's Layout is.
export function hideSmallGroups() {
	if (!state.pivot || state.pivot.hideBelow) return null;
	changePivot({ ...state.pivot, hideBelow: defaultHideBelow }, "Hide small groups");
	if (state.pivotDraft) state.pivotDraft.hideBelow = defaultHideBelow;
	actions.refreshPivotPanel();
	actions.persistWorkbook();
	return actions.loadPivot();
}

// cutShortSortNote says, when a pivot cut off at its limit is put in label
// order, that only the groups shown were sorted, and offers the largest rows
// instead where it can: the groups past the cut are not in the order at all.
export function cutShortSortNote(pivot, result, columns) {
	if (!pivot?.labelSort || !result?.leaf?.truncated) return null;
	const offer = largestOffer({ ...pivot, labelSort: undefined }, result, columns);
	const text = "Sorted the rows shown. The pivot is cut off, so rows past the cut are left out of the order; Top N on a row field keeps the largest instead.";
	return offer ? { text, action: offer.text } : { text };
}

function noteCutShortSort() {
	const note = cutShortSortNote(state.pivot, state.pivotResult, state.availableColumns);
	if (note) showToast(note.text, note.action ? { label: note.action, run: keepLargestRows } : undefined);
}

// sortPivotLabelsTo puts the rows in order of their labels, A to Z ("asc") or Z to A.
export function sortPivotLabelsTo(direction) {
	const { labelSort, columnSort, ...rest } = state.pivot;
	// A Top N or value filter stays: the rows it keeps are put in label order.
	const kept = keepsRows(state.pivot.rowRule);
	const hadRule = Boolean(state.pivot.rowRule) && !kept;
	applySort({ ...rest, rowRule: kept ? state.pivot.rowRule : null, labelSort: direction }, hadRule);
	noteCutShortSort();
}

// sortPivotLabels cycles the row heading's sort (ascending, descending, off).
// It orders the rows already returned; a ranking is dropped, since the two
// orders cannot both apply, but a Top N or value filter keeps its rows.
export function sortPivotLabels() {
	const next = nextLabelSort(state.pivot.labelSort);
	const { labelSort, columnSort, ...rest } = state.pivot;
	const kept = keepsRows(state.pivot.rowRule);
	const hadRule = Boolean(state.pivot.rowRule) && !kept;
	applySort({ ...rest, rowRule: kept ? state.pivot.rowRule : null, ...(next ? { labelSort: next } : {}) }, hadRule);
	noteCutShortSort();
}

// fillValue writes one value into a cell: its own number, or a share of the
// grand, row or column total when the value is shown as a percentage.
// show fills a value cell and keeps the number behind it, so a selection can
// add up what it shows.
function show(cell, value, type, format, cellFormat, least = 0) {
	actions.setCellContent(cell, value, type, format, cellFormat, false, least);
	if (Number.isFinite(Number(value)) && value !== null && value !== "") {
		cell.dataset.value = String(Number(value));
		// How the number is shown, so a selection's sum can be shown alike.
		cell.dataset.format = JSON.stringify([type, cellFormat || null]);
	}
}

// unreadText is what a cell the pivot did not read shows, and its tooltip.
export const unreadText = "…";
export const unreadTitle = "Not read: past the cell limit. Raise the cell limit in the Pivot panel, or add a filter, to see it.";

// markUnread shows a cell past the cell limit as not read, unlike a cell
// with no rows, which shows —.
function markUnread(cell) {
	cell.textContent = unreadText;
	cell.classList.add("pivot-unread");
	cell.title = unreadTitle;
	cell.setAttribute("aria-label", "Not read");
}

// markHidden shows a value the pivot hides by its mark ("hidden"), which is not a
// number, so no selection, sort or colour rule counts it. The value itself was
// never sent.
function markHidden(cell, mark) {
	cell.textContent = mark;
	cell.classList.add("pivot-small-hidden");
	cell.title = hiddenTitle(state.pivot?.hideBelow, hideOfLabel());
	cell.setAttribute?.("aria-description", cell.title);
}

// markAllRows says a subtotal's average (or distinct count and the like) is
// over every row of its group, beside sums of only the rows a Top N shows.
function markAllRows(cell) {
	const note = newElement("span");
	note.className = "pivot-covers";
	note.textContent = " all rows";
	cell.append(note);
	cell.title = "Of every row of this group, including those the Top or value filter hides: it cannot be added up from the rows shown";
}

function fillValue(cell, measure, key, value, totals, type, context = {}) {
	if (timeKinds.includes(measure.showAs)) {
		fillTime(cell, measure, key, type, context);
		return;
	}
	if (value === undefined || value === null) {
		cell.textContent = "—";
		return;
	}
	if (isHidden(value)) {
		markHidden(cell, value);
		return;
	}
	// A rank among the row's siblings is a whole number; a total has none.
	if (measure.showAs?.startsWith("rank")) {
		const rank = context.rank?.();
		if (rank === null || rank === undefined) cell.textContent = "—";
		else show(cell, rank, "number", "", { numberFormat: "number", decimals: 0 });
		return;
	}
	const format = drawnFormat(measure, type);
	const choice = varianceChoice(measure);
	if (choice.variance) {
		const grand = totals?.grand;
		fillVariance(cell, measure, key, value, { ...context, grandRow: Boolean(grand) && totals.row === grand, totalColumn: Boolean(grand) && totals.column === grand }, type, format, choice);
		return;
	}
	if (measure.showAs && measure.showAs !== "normal") {
		const fraction = showAsFraction(measure.showAs, value, { grand: totals.grand?.[key], row: totals.row?.[key], column: totals.column?.[key], parentRow: totals.parentRow?.[key], parentColumn: totals.parentColumn?.[key] });
		if (fraction === null) cell.textContent = "—";
		else if (isHidden(fraction)) markHidden(cell, fraction);
		else {
			const decimals = percentDecimals(measure, fraction);
			noteShownShareDecimals(measure, decimals);
			show(cell, fraction, "percent", "", { numberFormat: "percent", decimals });
		}
		return;
	}
	const automatic = (format?.decimals === undefined || wholeMoney.has(measure)) && Number.isFinite(Number(value)) && !Number.isInteger(Number(value));
	const shown = automatic ? Math.round(Number(value) * 1e6) / 1e6 : value;
	show(cell, shown, type, "", format, alikeDecimals.get(measure));
	if (wholeMoney.has(measure)) setExact(cell, () => exactText(shown, type));
}

// wholeMoney are the values of the pivot being drawn that show no cents.
let wholeMoney = new Set();

// alikeDecimals are the decimals each plain number on Automatic shows in the
// pivot being drawn, so that 1.000000 stands under 1.000007.
let alikeDecimals = new Map();

// largeMoney says whether a value of money left on Automatic drops its cents:
// when every amount shown is a million or more, where cents are noise. A
// column of figures reads alike, so one small amount keeps them for all. The
// formula bar and exported files have the exact number.
export const largeMoneyFrom = 1_000_000;
export function largeMoney(measure, type, amounts) {
	if (type !== "currency" || measureFormat(measure, type)) return false;
	const sizes = amounts.filter((amount) => amount !== null && amount !== undefined && amount !== "").map((amount) => Math.abs(Number(amount))).filter((size) => size > 0);
	return sizes.length > 0 && sizes.every((size) => size >= largeMoneyFrom);
}

// compactMoney is the format an amount of billions is shown with on Automatic,
// as a spreadsheet's number formats shorten one, or null: billions when every
// amount is at least ten of them ($520.5B), else millions ($1,240.3M) when one
// reaches a billion. The exact amount stays in the formula bar, copies and files.
export function compactMoney(measure, type, amounts) {
	if (!largeMoney(measure, type, amounts)) return null;
	const sizes = amounts.filter((amount) => amount !== null && amount !== undefined && amount !== "").map((amount) => Math.abs(Number(amount))).filter((size) => size > 0);
	if (sizes.every((size) => size >= 1e10)) return '"$"#,##0.0,,,"B"';
	return sizes.some((size) => size >= 1e9) ? '"$"#,##0.0,,"M"' : null;
}

// amountsShown are a value's amounts in the cells, or, for one that only the
// subtotals have (a target by region, under regions and statuses), in those.
export function amountsShown(matrix, key) {
	const of = (lists) => lists.flatMap((list) => [...(list?.values() || [])]).map((source) => source?.[key]).filter((amount) => amount !== null && amount !== undefined && amount !== "");
	const cells = of([matrix.cells]);
	return cells.length ? cells : of([matrix.parentTotals, matrix.rowTotals]);
}

// drawnFormat is the cell format a value is drawn with: the one it asks for,
// or on Automatic whole dollars for large amounts of money.
const drawnFormat = (measure, type) => (compactCodes.has(measure) ? { numberFormat: "custom", code: compactCodes.get(measure) } : wholeMoney.has(measure) ? { decimals: 0 } : measureFormat(measure, type));
let compactCodes = new Map();

// exactText is an amount as Automatic writes a small one, cents and all.
function exactText(value, type) {
	const scratch = new LightCell("td");
	actions.setCellContent(scratch, value, type, "", null);
	return scratch.textContent;
}

// fillTime shows a value worked out along the pivot's time field: a running total (year to date,
// quarter to date, trailing twelve months), the same period last year, or the change from it.
// A cell with nothing to show says why in its title.
function fillTime(cell, measure, key, type, context) {
	const result = context.time?.();
	if (!result || result.reason || result.value === undefined || result.value === null) {
		cell.textContent = "—";
		cell.title = result?.reason || "Shown for each period of a day, week, month, quarter, year or fiscal period field, not for its totals";
		return;
	}
	if (isHidden(result.value)) {
		markHidden(cell, result.value);
		return;
	}
	const format = drawnFormat(measure, type);
	const choice = varianceChoice(measure);
	if (choice.variance) {
		fillVariance(cell, measure, key, result.value, { base: result.base, partial: context.partial && !result.sameDays }, type, format, choice);
		// Like for like, though its period is partial.
		if (result.sameDays) cell.title = cell.title ? `${cell.title}\n${result.sameDays}` : result.sameDays;
		return;
	}
	// An average over periods is rarely whole: on Automatic it keeps two decimals
	// rather than every digit, the same before and after a reload.
	const fractional = !Number.isInteger(Number(result.value));
	const shown = format || !fractional || type !== "number" ? format : { decimals: 2 };
	show(cell, result.value, type, "", shown);
	if (wholeMoney.has(measure)) setExact(cell, () => exactText(result.value, type));
}

// fillVariance shows how a value differs from another value in the same cell, or from the
// same value in the column before: the difference (or the percentage), marked better or
// worse by the value's direction, and flagged when the change is large.
// varianceText is how a change shown as `shown` reads: signed, and marked better or worse.
// A change too small to show at that precision reads as none: 0.0%, not -0.0% worse.
// In a format that brackets negatives (Accounting, Thousands, Millions) a rise
// is written plainly, as such reports do: 20,094.0M and (9,785.1M).
// A share that reads exactly 100% at that precision (99.96% as 100.0%) is on
// target: no mark either, rather than "100.0% worse" in red.
// Without `letters` the sign says which way it went, in colour; a share, which
// has no sign, gets an arrow: above or below the value it is compared with.
export function varianceText(shown, result, { bracketed = false, unmarked = false, letters = true, direction = "higher" } = {}) {
	// On target: a ratio reading 100%, or within the value's on-plan band.
	const onTarget = (Boolean(result.ratio) && Number(shown.replace(/[^0-9.]/g, "")) === 100) || Boolean(result.onPlan);
	// Only a change that shows as none loses its sign: one within the on-plan
	// band keeps it (-$6,959,210.40 is still below target), unmarked.
	const none = !/[1-9]/.test(shown);
	const roundsToZero = onTarget || none;
	const plain = none ? shown.replace(/^[-\u2212(]|\)$/g, "") : shown;
	// A partial period against a whole period's target is not marked either way.
	const favourable = roundsToZero || unmarked ? null : result.favourable;
	// A share of another value (92.5% of target) is a level, not a change: no sign.
	const sign = result.amount > 0 && !none && !result.ratio && !bracketed ? "+" : "";
	const above = favourable === (direction !== "lower");
	const mark = favourable === null ? "" : letters ? (favourable ? " \u00b7 better" : " \u00b7 worse") : !result.ratio ? "" : above ? " \u25b2" : " \u25bc";
	return { text: `${sign}${plain}${mark}`, favourable, roundsToZero, onTarget };
}

function fillVariance(cell, measure, key, value, context, type, format, choice) {
	if (choice.needsValue && !measure.compareTo) {
		cell.textContent = "—";
		cell.title = "Choose a value to compare with in this value's settings";
		return;
	}
	const fromRow = measure.showAs.endsWith("PreviousRow");
	if (fromRow && context.outerRow) {
		// Compared row by row along the innermost field (month after month), as a spreadsheet
		// pivot does; an outer subtotal (one region against the next) is left blank.
		cell.textContent = "";
		cell.title = "Compared along the innermost row field; subtotals of outer fields are left blank";
		return;
	}
	const base = context.base !== undefined ? context.base : choice.needsValue ? context.source?.[measure.compareTo] : (fromRow ? context.previousRow : context.previous)?.[key];
	const result = varianceOf(measure.showAs, value, base, { direction: choice.direction, flagAbove: choice.flagAbove, tolerance: choice.tolerance });
	if (!result) {
		cell.textContent = "—";
		cell.title = base === undefined || base === null ? (choice.needsValue ? "The compared value is missing here" : noBaseText({ fromRow, grandRow: context.grandRow, totalColumn: context.totalColumn && Boolean(state.pivot?.columns?.length), ruled: ruleLeavesOut(state.pivot?.rowRule, state.pivot?.rows || []) })) : "No percentage when the compared value is zero";
		// Said with the cell, too: a title alone is not read out everywhere.
		cell.setAttribute?.("aria-description", cell.title);
		return;
	}
	if (result.hidden) {
		markHidden(cell, result.amount);
		return;
	}
	// A difference keeps one decimal: only a share of a total is given more,
	// since a difference near zero is just that.
	if (measure.showAs.startsWith("percent")) show(cell, result.amount, "percent", "", { numberFormat: "percent", decimals: percentDecimals(measure) });
	// A difference too small to read in billions is written in whole dollars.
	else show(cell, result.amount, type, "", compactCodes.has(measure) && Math.abs(result.amount) < 1e8 ? { decimals: 0 } : format);
	const bracketed = !measure.showAs.startsWith("percent") && format?.numberFormat === "custom" && bracketsNegatives(format.code);
	// A partial period (a month with only some of its days) compared with
	// anything, a whole month's target or last year's month, is shown but not
	// marked, as in an exported file.
	// So is a whole month against a partial one before it (Nov after Oct 1–27).
	const unmarked = Boolean(context.partial) || (!fromRow && !choice.needsValue && Boolean(context.previousPartial));
	const marking = { bracketed, unmarked, letters: choice.letters, direction: choice.direction };
	const marked = varianceText(cell.textContent, result, marking);
	const { favourable, roundsToZero, onTarget } = marked;
	cell.textContent = marked.text;
	if (wholeMoney.has(measure) && !measure.showAs.startsWith("percent")) setExact(cell, () => varianceText(exactText(result.amount, type), result, marking).text);
	if (favourable !== null) cell.classList.add(favourable ? "variance-favourable" : "variance-unfavourable");
	if (result.flagged && !roundsToZero) cell.classList.add("variance-flag");
	const shown = (amount) => {
		const scratch = new LightCell();
		actions.setCellContent(scratch, Number(amount), type, "", format);
		return scratch.textContent;
	};
	const verdict = result.onPlan ? `On plan (within ±${choice.tolerance}%)` : onTarget ? "On target" : unmarked ? "A partial period, not marked better or worse" : choice.direction === "neither" && result.amount && !roundsToZero ? "Neither better nor worse" : favourable === null ? "No change" : favourable ? "Better" : "Worse";
	if (result.onPlan) cell.classList.add("variance-on-plan");
	// A change over a partial period (Oct 1–27 against all of September) is
	// shown muted, so a drop that is only the missing days is not read as news.
	if (unmarked) cell.classList.add("pivot-partial-change");
	// The highlight is not the F or U mark: a cell under it says so.
	const highlight = choice.flagAbove === null || roundsToZero ? "" : result.flagged ? `, at or over the ${choice.flagAbove}% highlight` : `, under the ${choice.flagAbove}% highlight`;
	cell.title = `${verdict}${highlight}: ${shown(value)} compared with ${shown(base)}${unmarked ? ". A partial period has only some of its days, so its change is not a like-for-like comparison" : ""}`;
}

// otherTitle says what an Other row holds.
function otherTitle(leftOut, where = "") {
	const rows = leftOut === undefined || leftOut === null ? "Every row" : `The ${Number(leftOut).toLocaleString("en-US")} ${Number(leftOut) === 1 ? "row" : "rows"}`;
	return `${rows} ${where}the Top or value filter leaves out, added up. An average, distinct count or ratio cannot be worked out this way, so it is blank.`;
}

// drillThroughPivot opens the rows behind a pivot cell (a path of row and column values) in a new worksheet.
export function drillThroughPivot(path) {
	if (path?.some((step) => step.other)) {
		showToast("Other adds up several items: show them all, or a longer Top, to open the rows of one");
		return;
	}
	// A period is named as the pivot shows it ("Nov 2025"), not by its first day.
	const hidden = state.pivot?.hideBelow ? hiddenAt(pivotMatrix(state.pivotResult, state.pivot), path) : "";
	if (hidden) showToast(hiddenRowsText(state.pivot.hideBelow, hideOfLabel()));
	const named = (path || []).map((step) => ({ ...step, label: periodText(step.value, step.dimension) || undefined }));
	actions.drillThroughPath(named, { truncated: state.pivotResult?.leaf?.truncated });
}

// setGroupCollapsed closes or opens one group of the pivot's rows, and says so.
export function setGroupCollapsed(group, shut) {
	if (shut) state.pivotCollapsed.add(group.key);
	else state.pivotCollapsed.delete(group.key);
	renderPivotGrid();
	paintPivotCells();
	actions.persistWorkbook();
	announce(`${group.label} ${shut ? "collapsed" : "expanded"}`);
}

// labelCellFor draws one row label: its indent (compact), the button that
// opens and closes a group, and the button that shows the rows behind it.
// sayCovers adds to a subtotal's label which rows it covers, when a Top N or
// value filter leaves rows out inside its group: "West total of rows shown".
function sayCovers(cell, covers, kind) {
	if (!cell || !covers) return;
	const said = `${kind === "subtotal" ? "" : "total "}of ${covers === "all" ? "all rows" : "rows shown"}`;
	const note = newElement("span");
	note.className = "pivot-covers";
	note.textContent = ` ${said}`;
	cell.title = covers === "all"
		? "This subtotal includes the rows the Top or value filter hides, not only those shown"
		: "This subtotal adds up only the rows shown, without those the Top or value filter hides";
	const text = cell.querySelector?.(".pivot-label > span:last-of-type");
	if (text) text.append(note);
	else cell.append(note);
	cell.setAttribute("aria-label", `${cell.getAttribute("aria-label") || cell.textContent} ${said}`);
}

function labelCellFor(label, index, node, tabular, depth) {
	const cell = newElement("td");
	cell.className = index ? "pivot-field-label" : "pivot-row-label";
	if (!label.text) return cell;
	// Read as the label alone, not with its open, close and drill buttons.
	cell.setAttribute("aria-label", String(label.text));
	const content = newElement("div");
	content.className = "pivot-label";
	if (!tabular) content.style.paddingLeft = `${label.level * 18}px`;
	if (label.toggle) {
		const group = label.toggle;
		const shut = state.pivotCollapsed.has(group.key);
		const toggle = newElement("button");
		toggle.type = "button";
		toggle.textContent = shut ? "▶" : "▼";
		toggle.setAttribute("aria-expanded", String(!shut));
		toggle.setAttribute("aria-label", `${shut ? "Expand" : "Collapse"} ${group.label}`);
		toggle.dataset.group = group.key;
		cell.setAttribute("aria-expanded", String(!shut));
		toggle.pivotGroup = group;
		// The grid is one Tab stop: Space on the label's cell, or
		// Alt+Shift+Left and Right in the group, does the same.
		toggle.tabIndex = -1;
		cell.setAttribute("aria-keyshortcuts", "Space");
		toggle.addEventListener("click", () => {
			setGroupCollapsed(group, !shut);
			// The redraw replaced the button: the grid keeps the keyboard.
			elements.grid?.focus({ preventScroll: true });
		});
		content.append(toggle);
	} else {
		// Keep the text in line with labels that have a button.
		const space = newElement("span");
		if (depth > 1 && (!tabular || label.level < depth - 1)) space.className = "pivot-toggle-space";
		content.append(space);
	}
	const text = newElement("span");
	text.textContent = label.text;
	content.append(text);
	if (label.drill) {
		const drill = newElement("button");
		drill.type = "button";
		drill.className = "pivot-drill";
		drill.textContent = "↗";
		drill.setAttribute("aria-label", `Show underlying rows for ${node.label}`);
		// Not a Tab stop on every row: Enter on the label, or its context
		// menu's "Show the rows behind this", does the same.
		drill.tabIndex = -1;
		drill.addEventListener("click", () => drillThroughPivot(node.path));
		content.append(drill);
	}
	cell.append(content);
	return cell;
}

// pickedFields are the fields chosen in the Pivot panel for a pivot not built
// yet, in words (pickedSoFar), or null: those in the open panel, or kept when
// it was closed.
function pickedFields() {
	const kept = state.pivotPendingDraft?.sheetId === state.activeWorksheetId ? state.pivotPendingDraft.draft : null;
	return pickedSoFar(elements.pivotPanel?.hidden === false ? state.pivotDraft : kept, state.availableColumns);
}

// pivotPendingText is what a pivot worksheet says while it has no pivot to
// show. `picked` is what the panel holds for one not built yet.
export function pivotPendingText(status, picked = null) {
	if (status === "restricted") return state.pivotRestricted || { text: "This pivot uses a restricted column.", action: "Update" };
	if (status === "unbuilt" && picked) return { text: picked.text, action: picked.ready ? "Update" : "" };
	if (status === "unbuilt") return { text: "Choose fields in the Pivot panel to build the pivot table: a field to group the rows by, and a value to add up.", action: "Choose fields" };
	if (!status || status === "building") return { text: "Building the pivot table in Snowflake…", action: "" };
	if (status === "cancelled") return { text: "The pivot table was not built: it was cancelled.", action: "Build it" };
	// Its search or filters changed, and automatic updates are off.
	if (status === "unheld") return { text: "This pivot is out of date: its search or filters changed, and its figures were read too long ago to show again (they are kept for about 5 minutes). Choose Update (Alt+F5) to build it again in Snowflake.", action: "Update" };
	if (status === "outdated") return { text: "The search or filters changed, so this pivot is out of date. Choose Update (Alt+F5) to build it again in Snowflake.", action: "Update" };
	return { text: `The pivot table could not be built: ${status}`, action: "Try again" };
}

// showPivotUpdating keeps the pivot on screen while the one replacing it is
// built: greyed, its headings and cells at rest, and said to be the old one.
// False when it is not there to keep, for a message instead.
export function showPivotUpdating() {
	if (!heldPivot() || (state.pivotStatus && state.pivotStatus !== "building") || !pivotOnScreen() || elements.body.querySelector("td.pivot-pending")) return false;
	if (elements.head.contains?.(document.activeElement) || elements.body.contains?.(document.activeElement)) elements.grid.focus({ preventScroll: true });
	showBanner([bannerPart(updatingText), bannerPart(pendingChangesNote())].flat());
	elements.visibleRows.textContent = "Updating pivot…";
	hideOffers();
	return true;
}
export const updatingText = "Updating… the numbers below are from before the change";

// Offers made about a pivot drawn before are not this one's.
function hideOffers() {
	for (const offer of [elements.pivotStaleButton, elements.pivotClearSearch, elements.pivotLargest, elements.pivotWider, elements.pivotWholeOffer, elements.pivotHideSmallOffer, elements.pivotPeriodOffers]) if (offer) offer.hidden = true;
}

// renderPivotPending fills the grid while a pivot builds, or after it was
// cancelled or failed, with a way to build it again.
export function renderPivotPending(status = state.pivotStatus) {
	const picked = status === "unbuilt" ? pickedFields() : null;
	const { text, action } = pivotPendingText(status, picked);
	// Where the pivot was scrolled, for it to come back there once built.
	noteActiveCellInView();
	if (!pendingScroll && pivotOnScreen()) pendingScroll = { sheet: drawnSheet, left: elements.grid.scrollLeft || 0, top: elements.grid.scrollTop || 0 };
	elements.head.replaceChildren();
	const row = document.createElement("tr");
	const cell = document.createElement("td");
	cell.className = "pivot-pending";
	const message = document.createElement("span");
	message.textContent = text;
	cell.append(message);
	if (action) {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "button";
		button.textContent = action;
		// A sheet with no fields yet opens the panel, whose Update builds one with
		// fields chosen; otherwise the pivot is built again.
		button.addEventListener("click", () => {
			if (status !== "unbuilt" && action !== "Choose fields") return actions.loadPivot();
			if (elements.pivotPanel.hidden) elements.pivotButton.click();
			if (picked) elements.applyPivot.click();
		});
		cell.append(button);
	}
	row.append(cell);
	elements.body.replaceChildren(row);
	describeGrid({ rows: 0, columns: 1, readOnly: true });
	// No cell is selected on a sheet with nothing to show, so nothing from the
	// sheet shown before stays in the formula bar or the name box.
	// A formula being typed that points at this sheet stays there.
	if (!state.heldFormula) {
		elements.formula.value = "";
		elements.formula.placeholder = "";
		elements.formula.classList?.remove?.("has-formula");
		if (elements.reference) elements.reference.value = "";
	}
	renderFormulaError(null);
	const building = status !== "unbuilt" && (status === "building" || !status);
	showBanner([bannerPart(status === "unbuilt" ? (picked ? "Pivot: not built yet" : "Pivot: no fields yet") : building ? "Pivot: building…" : ["outdated", "unheld"].includes(status) ? "Pivot: out of date" : "Pivot: not built"), bannerPart(pendingChangesNote())].flat());
	elements.visibleRows.textContent = building ? "Building pivot…" : "";
	hideOffers();
	elements.pivotButton.classList.add("active");
}

// The pivot's values as conditional formatting sees them: one column per
// value, named as its heading, of the type its cells show. Set by each render.
// coverageNote says in the banner that a pivot by day of week or month of year
// compares unequal amounts of time, or which of its months are partial.
function coverageNote(matrix, months) {
	const spans = coveredSpans(state.pivotResult);
	const text = calendarCoverageText({ fields: [...matrix.rowFields, ...matrix.columnFields], measures: state.pivot.measures, filters: state.pivotResult?.conditions, spans });
	if (text) return ` \u00b7 ${text}${coverageAdvice}`;
	if (!crossesMonths(matrix.rowFields, matrix.columnFields)) return "";
	const notes = months();
	return notes.length ? ` \u00b7 in italics, months covered only in part: ${notes.map((note) => `${note.range} (${note.covered} of ${note.days} days)`).join("; ")}` : "";
}

// markPartial tags a heading whose period the data covers only in part, with
// how much in its tooltip; the values under it are set in italics (styles.css).
// The tag's word is drawn by the style sheet, so copying the heading copies
// the period alone; screen readers hear the note as the cell's description.
// With the tag on the line above it (pivot-band.js), a heading has the note alone.
function markPartial(cell, notes, tagged = true) {
	if (!cell || !notes.length) return;
	const text = notes.map((note) => note.text).join("\n");
	cell.title = cell.title ? `${cell.title}\n${text}` : text;
	cell.setAttribute("aria-description", text);
	// Copied, the cell keeps saying so (pivot-selection.js).
	cell.dataset.partial = copyNote(notes);
	if (!tagged) return;
	const tag = document.createElement("span");
	tag.className = "pivot-partial-tag";
	tag.title = text;
	(cell.querySelector(".pivot-label, .pivot-band-text") || cell).append(tag);
}

// copyNote is what a cell copied from a pivot says of the partial periods it
// is of: "a partial month (Oct 1 – Oct 27, 2026: 27 of 31 days)".
const copyNote = (notes) => notes.map((note) => `a partial ${note.period} (${note.range}: ${note.covered} of ${note.days} days)`).join(" and ");

// drawnFrom are the other periods a shown value was worked out from: those
// along the time field for a moving average, running total or last year's
// value, or the row or column before for a difference from it.
function drawnFrom(measure, timeResult, before, previousColumn) {
	const kind = measure.showAs || "";
	if (timeKinds.includes(kind)) return timeResult && !timeResult.reason ? timeResult.drew || [] : [];
	if (kind.endsWith("FromPreviousRow")) return before ? [before] : [];
	if (kind.endsWith("FromPreviousColumn")) return previousColumn ? [previousColumn] : [];
	return [];
}

// markDrawnPartial flags a value worked out from a partial period (a week's
// change from a partial week, a moving average over one): set in italics, as
// the partial period's own values are, with a dotted underline and a note
// saying which.
function markDrawnPartial(cell, lines, spans) {
	const notes = drawnPartials(lines, spans);
	if (!notes.length || cell.textContent === "—") return;
	const text = drawnPartialText(notes);
	// A change worked out from a partial period is not like for like: shown,
	// but not marked F or U, as in an exported file.
	if (cell.classList.contains("variance-favourable") || cell.classList.contains("variance-unfavourable")) {
		cell.classList.remove("variance-favourable", "variance-unfavourable", "variance-flag");
		cell.textContent = cell.textContent.replace(/ [FU\u25b2\u25bc]$/, "");
	}
	cell.classList.add("pivot-partial", "pivot-partial-drawn");
	cell.dataset.partial ||= `a value worked out from ${copyNote(notes)}`;
	cell.title = cell.title ? `${cell.title}\n${text}` : text;
	cell.setAttribute("aria-description", text);
}

let ruleColumns = [];
export const pivotRuleColumns = () => ruleColumns;
// setPivotRuleColumns is the render's record, and lets tests stand one in.
export function setPivotRuleColumns(columns) {
	ruleColumns = columns;
}
// pivotRuleKey names one pivot value for colour rules. Several values can sum
// the same field, each shown another way (as it is, as a % difference, as a
// moving average); each needs its own key, or a rule on one would colour the
// others. A value shown as it is keeps the plain key rules were saved with.
export function pivotRuleKey(aggregateKey, measure) {
	const shown = measure && typeof measure === "object" ? measureIdentity(measure) : "";
	const plain = measure && typeof measure === "object" ? measureIdentity({ function: measure.function, column: measure.column }) : "";
	return shown && shown !== plain ? `pivot:${aggregateKey}#${shortHash(shown)}` : `pivot:${aggregateKey}`;
}

// shortHash is a short, stable name for a longer text (FNV-1a).
function shortHash(text) {
	let hash = 0x811c9dc5;
	for (let index = 0; index < text.length; index += 1) {
		hash ^= text.charCodeAt(index);
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash.toString(36);
}

// ruleType is how a value's cells read: a share or comparison as a percent,
// otherwise its own format or the field's type.
function ruleType(measure, type) {
	if (measure.showAs?.startsWith("rank")) return "number";
	if (measure.showAs && measure.showAs !== "normal" && !timeKinds.includes(measure.showAs) && !varianceChoice(measure).variance) return "percent";
	const chosen = measureFormat(measure)?.numberFormat;
	return ["currency", "number", "percent"].includes(chosen) ? chosen : type;
}

// nothingToSort says why the rows cannot be put in order of a value there: a
// change from the column before has none in the first column or the total, and
// one along the periods across has no total. "" when they can. `at` is the
// column's place, or -1 for the total.
export function nothingToSort(measure, at, { axis = "" } = {}) {
	const kind = measure?.showAs || "";
	if (kind.endsWith("FromPreviousColumn") && at <= 0) return at < 0 ? "A change from the column before has no total to sort by: sort by one of the columns" : "Nothing to sort by: the first column has none before it";
	if (timeKinds.includes(kind) && at < 0 && axis === "columns") return "This value has no total to sort by: sort by one of the columns";
	return "";
}

// The headings that cannot sort, as drawn: "measure|column key" to the reason.
let unsortable = new Map();
export const sortProblem = (measureIndex, columnKey = "") => unsortable.get(`${measureIndex}|${columnKey}`) || "";

// columnSortOf is the column the rows are sorted by, while the pivot still
// has it (a filter may have taken it away), or null.
export function columnSortOf(pivot, matrix) {
	const key = activeColumnSort(pivot)?.key;
	return key ? matrix.columns.find((column) => column.key === key) || null : null;
}

// sortByColumnValue orders rows, and the rows in each group, by a value, the
// blanks (a row with nothing in that column) last either way.
export function sortByColumnValue(nodes, valueOf, direction) {
	const sign = direction === "asc" ? 1 : -1;
	const ordered = nodes.map((node, index) => ({ node, value: Number(valueOf(node) ?? Number.NaN), index }))
		.sort((a, b) => {
			const blankA = !Number.isFinite(a.value);
			const blankB = !Number.isFinite(b.value);
			if (blankA || blankB) return blankA === blankB ? a.index - b.index : blankA ? 1 : -1;
			return sign * (a.value - b.value) || a.index - b.index;
		})
		.map(({ node }) => node);
	return ordered.map((node) => (node.children.length ? { ...node, children: sortByColumnValue(node.children, valueOf, direction) } : node));
}

// shownValueOrder puts the rows in order of the value they are ranked by as it
// is shown, when it is shown as something other than its amount (a %
// difference from the target, a share of the total): Snowflake ordered them by
// the amount. The groups are ordered by their subtotals as shown, and the rows
// within each group by theirs; a level that shows no value for it keeps
// Snowflake's order.
export function shownValueOrder(rows, matrix, labelSort) {
	const rule = state.pivot?.rowRule;
	const measure = matrix.measures[rule?.measureIndex];
	if (labelSort || !rule?.direction || !measure) return rows;
	// Sorted by one column's values: each row by its cell there, a group by its
	// subtotal there, both as they are shown.
	const column = columnSortOf(state.pivot, matrix);
	if (column) return sortByColumnValue(rows, (node) => matrix.shownValue(measure, node.key, column.key), rule.direction);
	// Ranked here without asking Snowflake again (see reorderHere): the rows are
	// put in order of their totals, blanks last.
	const order = shownOrder(rule);
	if (!measure.showAs || measure.showAs === "normal") return (rule.limit || rule.operator) && order === rule.direction ? rows : sortByColumnValue(rows, (node) => matrix.shownRowTotal(measure, node.key), order);
	return sortRowNodesByValue(rows, (node) => matrix.shownRowTotal(measure, node.key), order);
}

// flatRowOrder is the pivot's rows as one list, for "Sort as one list": each
// innermost row under its own copy of its groups, so every row names them,
// ranked together by the value the pivot is sorted by (blanks last), not
// within each group. Without a value to rank by they keep their order.
export function flatRowOrder(rows, matrix, pivot = state.pivot) {
	const chains = [];
	const visit = (nodes, ancestors) => nodes.forEach((node) => (node.children.length ? visit(node.children, [...ancestors, node]) : chains.push([...ancestors, node])));
	visit(rows, []);
	const rule = pivot?.rowRule;
	const measure = matrix.measures[rule?.measureIndex];
	let ordered = chains;
	if (rule?.direction && measure) {
		const column = columnSortOf(pivot, matrix);
		const valueOf = (node) => (column ? matrix.shownValue(measure, node.key, column.key) : matrix.shownRowTotal(measure, node.key));
		ordered = sortByColumnValue(chains.map((chain) => ({ ...chain.at(-1), children: [], chain })), valueOf, shownOrder(rule)).map((node) => node.chain);
	}
	return ordered.map((chain) => chain.slice(0, -1).reduceRight((inner, node) => ({ ...node, children: [inner] }), chain.at(-1)));
}

// reorderHere says whether a new ranking of the rows can be drawn from the
// result already here: every row is here (none cut off), and neither the old
// nor the new ranking keeps only some rows (Top N, or a value rule), which
// Snowflake must choose. Then a sort is instant, as in a desktop pivot.
// sameRowsKept says a new rule keeps the rows the old one did and only shows
// them in another order: the result here is drawn again, not asked for.
function sameRowsKept(previous, next) {
	if (!previous || !next || !state.pivotResult) return false;
	const { shownDirection: a, ...left } = previous;
	const { shownDirection: b, ...right } = next;
	return JSON.stringify(left) === JSON.stringify(right);
}

function reorderHere(nextRule) {
	const result = state.pivotResult;
	const previous = state.pivot?.rowRule;
	if (!result || result.leaf?.truncated || result.truncated) return false;
	if (nextRule?.limit || nextRule?.operator || previous?.limit || previous?.operator) return false;
	return Boolean(nextRule?.direction) && nextRule.measureIndex < (state.pivot?.measures?.length || 0);
}

// dataEnd is the last day the table itself has, when a pivot has read it
// whole, so an empty pivot (filtered past the end of the data) can say where
// the data ends: of the date it is filtered by first.
function dataEnd(result, filters) {
	const spans = tableSpans(result, tableReadKey(result));
	const span = spans.find((each) => filters.some((filter) => filter.column === each.column)) || spans[0];
	return endDay(span);
}

// keptScroll is where the grid was scrolled before a pivot is drawn again on
// the same worksheet: a rebuild (a value added, Update) leaves the view where
// it was rather than back at the top left, as the body is replaced.
// While it builds, the grid shows a message instead (pendingScroll keeps it).
let keptScroll = null;
// How many columns the last pivot drawn had.
let drawnColumnCount = 0;

// keptAcross is how far across a pivot drawn again is scrolled: as far as it
// was, unless it lost the columns that were in view (only the latest two of
// thirteen months are kept, say). Then it starts at its first column, which
// would otherwise stay hidden behind the row labels.
export function keptAcross(left, { before, now, room }) {
	return now < before && (left > room || now <= before / 2) ? 0 : left;
}
let pendingScroll = null;
let drawnSheet = "";
// What the pivot last drawn is laid out by (layoutOf), and the order of its rows.
let drawnShape = "";
let drawnOrder = "";
// Whether the order was just changed on the grid itself, from a heading or a menu.
let sortedOnGrid = false;

// layoutOf is what decides which rows and columns a pivot has, as text: its
// fields, its filters and those of the rows under it, its periods and the rows
// a rule keeps. The same for two pivots says the second is the first one
// refreshed, with other values or a higher cell limit.
export function layoutOf(pivot, rowsKey = "") {
	const { rows, columns, filters, wholePeriods, latestPeriods, layout, rowRule } = pivot || {};
	const { shownDirection, ...rule } = keepsRows(rowRule) ? rowRule : {};
	return JSON.stringify([rows || [], columns || [], filters || [], Boolean(wholePeriods), latestPeriods || 0, layout || "", rule, rowsKey]);
}
// pivotOnScreen says the grid shows this worksheet's pivot now, so its scroll is the pivot's.
const pivotOnScreen = () => drawnSheet === state.activeWorksheetId && Boolean(elements.grid) && Boolean(elements.body?.querySelector?.("td.pivot-value, td.pivot-row-label, td.pivot-pending"));

export function renderPivotGrid() {
	const settings = settingsWithoutOrder(state.pivot);
	if (!pivotRowsKept(settings)) forgetShownShareDecimals();
	noteActiveCellInView();
	const sameSheet = pivotOnScreen();
	keptScroll = !sameSheet ? null : pendingScroll?.sheet === drawnSheet ? pendingScroll : { left: elements.grid.scrollLeft || 0, top: elements.grid.scrollTop || 0 };
	pendingScroll = null;
	drawnSheet = state.activeWorksheetId;
	const matrix = pivotMatrix(state.pivotResult, state.pivot);
	// The first and last dates under the pivot's filters, for partial periods.
	const spans = coveredSpans(state.pivotResult);
	const measureMetadata = new Map(state.pivotResult.leaf.columns.map((column) => [column.key, column]));
	const typeOf = (key) => measureMetadata.get(key)?.type || "number";
	const layout = pivotLayout(state.pivot);
	// Tabular gives each row field a column; with one field the layouts are the same.
	const tabular = layout.layout === "tabular" && matrix.rowFields.length > 1;
	const labelHeadings = tabular ? matrix.rowFields.map((field) => pivotRowHeading([field], state.availableColumns)) : [pivotRowHeading(matrix.rowFields, state.availableColumns)];
	// Rows only: the totals are the values, so the per-column block is skipped and the
	// total column cannot be hidden. Columns only: one row of totals, so the separate
	// grand total row is skipped.
	const rowsOnly = !matrix.columnFields.length;
	const columnsOnly = !matrix.rowFields.length;
	const valueColumns = rowsOnly ? [] : matrix.columns;
	const showTotalColumn = rowsOnly || layout.grandTotalColumn;
	// A trend runs across the columns of one column field, left to right, and
	// charts what the value cells show: the totals Snowflake summarized, or their
	// shares when a value is shown as a percent. With one column there is nothing
	// to run across, so the trend column says so rather than vanishing.
	const trend = matrix.columnFields.length === 1 ? layout.sparkline : "";
	const trendShort = valueColumns.length < 2 ? "A trend needs two or more columns to run across" : "";
	const trendLabels = valueColumns.map((column) => column.label);
	const trendSkip = (measure) => (timeKinds.includes(measure.showAs) || varianceChoice(measure).variance ? "Trends chart totals and percents of totals, not running totals or comparisons" : "");
	const trendCell = (measure, rowTotal, sourcesFor) => {
		const key = matrix.aggregateKey(measure);
		const cell = newElement("td");
		cell.className = "pivot-trend-cell";
		const reason = trendShort || trendSkip(measure);
		const sources = reason ? null : sourcesFor();
		if (!sources) {
			fillSparklineNote(cell, reason || "No values");
			return cell;
		}
		const share = measure.showAs && measure.showAs !== "normal";
		const format = drawnFormat(measure, typeOf(key));
		const values = sources.map(({ source, column, parents }) => {
			const value = source?.[key];
			if (!share || value === undefined || value === null) return value;
			return showAsFraction(measure.showAs, value, { grand: grand?.[key], row: rowTotal?.[key], column: column?.[key], parentRow: parents?.parentRow?.[key], parentColumn: parents?.parentColumn?.[key] });
		});
		// The description writes each number as its value cells show it.
		const written = (value) => {
			const scratch = document.createElement("td");
			if (share) actions.setCellContent(scratch, value, "percent", "", { numberFormat: "percent", ...(format?.decimals !== undefined ? { decimals: format.decimals } : {}) });
			else actions.setCellContent(scratch, value, typeOf(key), "", format);
			return scratch.textContent;
		};
		fillSparkline(cell, values, trendLabels, trend, written);
		return cell;
	};
	// A custom value name is kept in the browser, so renaming never re-queries.
	// A value limited to some rows is named by its condition, as the field list shows it.
	const valueLabel = (measure, key) => measureName(measure.name) || (measure.when ? measureLabel(measure, state.availableColumns) : measureMetadata.get(key)?.label) || key;
	// A comparison names the value it compares with: "Difference from Budget".
	const showLabel = (measure) => {
		const base = showAsLabel(measure);
		const other = matrix.measures.find((item) => matrix.aggregateKey(item) === measure.compareTo);
		return other && base.includes("another value") ? base.replace("another value", valueLabel(other, measure.compareTo)) : base;
	};
	// A value given its own name is shown by that name alone ("MoM %"); its
	// settings still say how it is worked out.
	const plainHeading = (measure, key) => (measureName(measure.name) ? valueLabel(measure, key) : `${valueLabel(measure, key)}${showLabel(measure) ? ` (${showLabel(measure)})` : ""}`);
	// The same value added twice is numbered, as the Pivot panel lists it.
	const names = numberedNames(matrix.measures, (measure) => plainHeading(measure, matrix.aggregateKey(measure)));
	const heading = (measure, key) => names.get(measure) ?? plainHeading(measure, key);
	// Above cells a change has nothing before, in the first column and the total.
	const alone = (measure, key) => changeHeading(measure, matrix.measures, valueLabel(measure, key)) || heading(measure, key);
	setPivotRuleColumns(matrix.measures.map((measure) => {
		const key = matrix.aggregateKey(measure);
		return { key: pivotRuleKey(key, measure), label: heading(measure, key), type: ruleType(measure, typeOf(key)) };
	}));
	const header = document.createElement("tr");
	const corner = document.createElement("th");
	corner.className = "row-number";
	corner.textContent = "#";
	const labelSort = state.pivot.labelSort;
	header.append(corner, ...labelHeadings.map((heading, index) => {
		const rowHeader = document.createElement("th");
		rowHeader.className = index ? "pivot-field-label" : "pivot-row-label";
		rowHeader.textContent = `${heading}${labelSort === "asc" ? " ↑" : labelSort === "desc" ? " ↓" : ""}`;
		if (!columnsOnly) {
			rowHeader.title = "Sort rows by label";
			rowHeader.dataset.sortsLabels = "";
			rowHeader.addEventListener("click", sortPivotLabels);
			if (labelSort) rowHeader.setAttribute("aria-sort", labelSort === "asc" ? "ascending" : "descending");
		}
		return rowHeader;
	}));
	const partialColumns = new Map(valueColumns.map((column) => [column.key, partialSteps(column.path, spans)]));
	// Whether a row covers a partial period: its own, or one of the rows under
	// it (a region over its months). Its comparisons with a target are not marked.
	const partialWithin = (node) => partialSteps(node.path, spans).length > 0 || (node.children || []).some(partialWithin);
	// October beside 2025 is a month of its own, partial or whole whatever its
	// year is, so with months of the year across the years each cell is judged.
	const crossed = crossesMonths(matrix.rowFields, matrix.columnFields);
	const partialsOf = cellPartials(spans);
	const cellPartial = (node, column) => (!column ? [] : crossed ? partialsOf(node, column) : partialColumns.get(column.key) || []);
	const anyPartialColumn = [...partialColumns.values()].some((steps) => steps.length > 0);
	// The sort mark sits on the heading the rows are sorted by: a column's
	// (Dec 2025) when sorted from a value under it, else the total's.
	const sortedColumn = columnSortOf(state.pivot, matrix)?.key || "";
	const markFor = (measure, columnKey) => {
		const rule = state.pivot.rowRule;
		// Rows sorted A to Z by label carry the arrow on the label alone.
		if (labelSort || rule?.measureIndex !== state.pivot.measures.indexOf(measure) || columnKey !== sortedColumn) return "";
		const order = shownOrder(rule);
		return order === "desc" ? " ↓" : order === "asc" ? " ↑" : "";
	};
	const sayOrder = (cell, mark) => { if (mark) cell.setAttribute("aria-sort", mark === " ↑" ? "ascending" : "descending"); };
	// With one value, a column is headed by its label alone (Central, not
	// "Central · Sum of Revenue" across every column), as in a spreadsheet; the
	// value's name stays on the total column and in each heading's tooltip.
	// Without a total column the headings keep it, so it is still on screen.
	const oneValue = matrix.measures.length === 1 && showTotalColumn;
	// Otherwise each column's label stands once above its values (pivot-band.js).
	const banded = valueColumns.length > 0 && !oneValue;
	// Running totals and prior-year values are worked out along the pivot's time field.
	const timeSeries = matrix.measures.some((measure) => timeKinds.includes(measure.showAs)) ? buildTimeSeries(matrix, state.pivot.fiscalStart || 1) : null;
	unsortable = new Map();
	// sortsBy makes a heading sort the rows on a click, or say why it cannot.
	const sortsBy = (cell, measure, at, columnKey, title, sort) => {
		const measureIndex = state.pivot.measures.indexOf(measure);
		cell.dataset.measure = String(measureIndex);
		const problem = rowsOnly ? "" : nothingToSort(measure, at, { axis: timeSeries?.axis });
		if (problem) unsortable.set(`${measureIndex}|${columnKey}`, problem);
		cell.title = problem || title;
		if (problem) return;
		cell.classList.add("sortable");
		cell.addEventListener("click", () => sort(measureIndex));
	};

	for (const [columnIndex, column] of valueColumns.entries()) {
		for (const measure of matrix.measuresAt(columnIndex)) {
			const key = matrix.aggregateKey(measure);
			const cell = document.createElement("th");
			const name = previousPeriodHeading(measure, matrix.measures, valueColumns[columnIndex - 1], column, valueLabel(measure, key)) || (columnIndex ? heading(measure, key) : alone(measure, key));
			const full = `${column.label} · ${heading(measure, key)}`;
			const mark = sortedColumn ? markFor(measure, column.key) : "";
			setHeading(cell, banded ? column.label : "", `${oneValue ? column.label : name}${mark}`);
			sayOrder(cell, mark);
			// A click sorts the rows by this column, as the total's heading does,
			// and so does the heading's menu.
			cell.pivotColumn = { key: column.key, label: column.label };
			sortsBy(cell, measure, columnIndex, column.key, `${full}: Sort rows by this column`, (index) => sortPivotColumn(index, cell.pivotColumn));
			markPartial(cell, partialColumns.get(column.key), !banded);
			header.append(cell);
		}
	}
	if (showTotalColumn) {
		for (const measure of matrix.measuresAt(-1)) {
			const key = matrix.aggregateKey(measure);
			const cell = document.createElement("th");
			cell.className = "pivot-total-cell";
			setHeading(cell, banded ? "Total" : "", `${rowsOnly || banded ? "" : "Total · "}${alone(measure, key)}${markFor(measure, "")}`);
			sayOrder(cell, markFor(measure, ""));
			sortsBy(cell, measure, -1, "", "Sort rows by this total", sortPivotRows);
			header.append(cell);
		}
	}
	if (trend) {
		for (const measure of matrix.measures) {
			const cell = document.createElement("th");
			cell.className = "pivot-trend-cell";
			const name = heading(measure, matrix.aggregateKey(measure));
			setHeading(cell, banded ? "Trend" : "", banded ? name : `Trend · ${name}`);
			cell.title = trendShort || trendSkip(measure) || `Each row's ${name} across the columns, from ${trendLabels[0]} to ${trendLabels.at(-1)}`;
			header.append(cell);
		}
	}
	const band = banded ? headingBand(labelHeadings.length, [
		...valueColumns.map((column, index) => ({ label: column.label, span: matrix.measuresAt(index).length })),
		...(showTotalColumn ? [{ label: "Total", span: matrix.measuresAt(-1).length, total: true }] : []),
		...(trend ? [{ label: "Trend", span: matrix.measures.length }] : []),
	]) : null;
	if (band) valueColumns.forEach((column, index) => markPartial(band.cells[index], partialColumns.get(column.key)));
	elements.head.replaceChildren(...(band ? [band.row] : []), header);
	const fragment = document.createDocumentFragment();
	const grand = matrix.grandTotal;
	let visibleIndex = 0;
	const sortedRows = shownValueOrder(sortRowNodes(matrix.rows, labelSort), matrix, labelSort);
	const anyPartialRow = sortedRows.some(partialWithin);
	wholeMoney = new Set(matrix.measures.filter((measure) => largeMoney(measure, typeOf(matrix.aggregateKey(measure)), amountsShown(matrix, matrix.aggregateKey(measure)))));
	compactCodes = new Map(matrix.measures.map((measure) => [measure, compactMoney(measure, typeOf(matrix.aggregateKey(measure)), amountsShown(matrix, matrix.aggregateKey(measure)))]).filter(([, code]) => code));
	alikeDecimals = new Map(matrix.measures.filter((measure) => typeOf(matrix.aggregateKey(measure)) === "number" && !drawnFormat(measure, "number"))
		.map((measure) => [measure, evenDecimals([...matrix.cells.values(), matrix.grandTotal].map((source) => Math.round(Number(source?.[matrix.aggregateKey(measure)]) * 1e6) / 1e6))]));
	// "Difference from the previous row" compares with the period before, or, for
	// rows that are not periods, the row above among its siblings, as shown.
	const leftOut = ruleLeavesOut(state.pivot.rowRule, matrix.rowFields);
	const previousRow = previousRows(sortedRows, { among: matrix.rows, gaps: leftOut });
	// As one list, the groups repeat on every row and cannot be collapsed.
	const flat = tabular && flatRows(state.pivot);
	// Each group's Other goes in once the rows are in order.
	const others = groupOthers(matrix, state.pivot, state.pivotResult);
	const planned = flat ? [...flatRowOrder(sortedRows, matrix), ...flatGroupOthers(sortedRows, others)] : withGroupOthers(sortedRows, others);
	const plan = pivotRowPlan(planned, { tabular, subtotals: layout.subtotals, atBottom: layout.subtotalsAt === "bottom", collapsed: flat ? new Set() : state.pivotCollapsed, depth: matrix.rowFields.length });
	if (flat) for (const entry of plan) for (const label of entry.labels) label.toggle = null;
	// A change with nothing before it anywhere is said in the banner.
	const leavesOf = (nodes) => nodes.flatMap((node) => (node.leaf ? [node] : leavesOf(node.children || [])));
	const leaves = leavesOf(sortedRows);
	const rowsCompared = !leaves.length || leaves.some((node) => previousRow.get(node.key));
	const comparison = { columnFields: matrix.columnFields, columnLabels: valueColumns.map((column) => column.label), step: (rowsCompared ? valueColumns[0] : leaves[0])?.path?.at(-1), rowsCompared, leftOut, partialMonths: () => partialMonths(plan, valueColumns, cellPartial) };
	const ruleKeys = new Map(matrix.measures.map((measure) => [measure, pivotRuleKey(matrix.aggregateKey(measure), measure)]));
	// The value cells of a row, from the first: each value under each column, the
	// row's totals, then the trends.
	const across = [
		...valueColumns.flatMap((column, columnIndex) => matrix.measuresAt(columnIndex).map((measure) => ({ measure, column, columnIndex }))),
		...(showTotalColumn ? matrix.measuresAt(-1).map((measure) => ({ measure, total: true })) : []),
		...(trend ? matrix.measures.map((measure) => ({ measure, trend: true })) : []),
	];
	// drawRow draws a row with all its value cells or, of a wide pivot, those
	// from one place across to another.
	const drawRow = (entry, from = 0, to = across.length) => {
		const { node, kind, values: showValues, labels } = entry;
		const row = newElement("tr");
		if (node.other) row.className = "pivot-other-row";
		else if (kind !== "leaf") row.className = kind === "subtotal" ? "pivot-parent-row pivot-subtotal-row" : "pivot-parent-row";
		const numberCell = newElement("td");
		numberCell.className = "row-number";
		const labelCells = labels.map((label, index) => labelCellFor(label, index, node, tabular, matrix.rowFields.length));
		// As the grand total says it covers all rows, a subtotal says which it does.
		if (showValues && !node.leaf) sayCovers(labelCells[Math.min(node.level, labelCells.length - 1)], matrix.subtotalCovers?.(node.level), kind);
		if (node.other) labelCells.findLast((cell) => cell.textContent).title = otherTitle(node.count, "of this group ");
		row.append(numberCell, ...labelCells);
		row.pivotPath = node.other ? node.path.slice(0, -1) : node.path;
		const partialRow = partialSteps(node.path, spans);
		if (partialRow.length) {
			if (!crossed) row.classList.add("pivot-partial-row");
			markPartial(labelCells.findLast((cell) => cell.textContent), partialRow);
		}
		row.append(...drawCells(entry, from, to));
		return row;
	};
	const cellsOf = (item, column) => (column && item?.other ? item.cells.get(column.key) : column && item ? (item.leaf ? matrix.cells : matrix.parentCells).get(`${item.key}\u001f${column.key}`) : undefined);
	// parentsAt is what a cell's shares of its parents divide by.
	const parentsAt = (node, column, total) => matrix.parentsOf?.(node, column.key, total, (at) => cellsOf(node, { key: at }));
	// groupOtherCell is a value of a group's Other row: no single item is behind
	// it, so it names none, opens no rows and is not coloured by a rule.
	const groupOtherCell = (cell, measure, value, totals, options) => {
		cell.classList.add("pivot-other-value");
		if (otherDrawn(measure)) fillValue(cell, measure, matrix.aggregateKey(measure), value, totals, typeOf(matrix.aggregateKey(measure)), options);
		else {
			cell.textContent = "—";
			cell.title = addsUp(measure) ? "Not worked out for Other: it is several items, not one" : "Only a sum or a count can be added up for Other";
		}
		cell.dataset.measure = String(state.pivot.measures.indexOf(measure));
		return cell;
	};
	// drawCells draws some of a row's value cells, by their places across.
	const drawCells = ({ node, values: showValues }, from, to) => {
		if (from >= to) return [];
		const rowPartial = partialWithin(node);
		const total = node.other ? node.total : node.leaf ? matrix.rowTotals.get(node.key) : matrix.parentTotals.get(node.key);
		const before = previousRow.get(node.key);
		const beforeTotal = before ? (before.leaf ? matrix.rowTotals.get(before.key) : matrix.parentTotals.get(before.key)) : undefined;
		// A column's cell is looked up once for all its values, and as the one before the next.
		let at = -1;
		let source;
		let previous;
		const read = (columnIndex) => {
			if (columnIndex === at) return;
			previous = at >= 0 && at === columnIndex - 1 ? source : cellsOf(node, valueColumns[columnIndex - 1]);
			source = cellsOf(node, valueColumns[columnIndex]);
			at = columnIndex;
		};
		const valueCell = ({ measure, column, columnIndex }) => {
			read(columnIndex);
			// Of this cell, whichever is read next.
			const here = source;
			const key = matrix.aggregateKey(measure);
			const cell = newElement("td");
			const partial = cellPartial(node, column);
			cell.className = partial.length ? "pivot-value pivot-partial" : "pivot-value";
			const ofPart = [...(crossed ? [] : partialSteps(node.path, spans)), ...partial];
			if (ofPart.length) cell.dataset.partial = copyNote(ofPart);
			if (node.other) return groupOtherCell(cell, measure, here?.[key], { grand, row: total, column: matrix.columnTotals.get(column.key), ...parentsAt(node, column, total) }, { source: here, previous, partial: partial.length > 0 || (rowPartial && !crossed), previousPartial: columnIndex > 0 && cellPartial(node, valueColumns[columnIndex - 1]).length > 0 });
			let timeResult;
			const whole = node.leaf ? undefined : matrix.allRows?.get(`${node.key}\u001f${column.key}`)?.[key];
			if (showValues) fillValue(cell, measure, key, here?.[key] ?? whole, { grand, row: total, column: matrix.columnTotals.get(column.key), ...parentsAt(node, column, total) }, typeOf(key), { rank: () => matrix.shownValue(measure, node.key, column.key), source: here, previous, partial: partial.length > 0 || (rowPartial && !crossed), previousPartial: columnIndex > 0 && cellPartial(node, valueColumns[columnIndex - 1]).length > 0, previousRow: cellsOf(before, column) ?? null, outerRow: !node.leaf, time: timeSeries && (node.leaf || timeSeries.axis === "columns") ? () => (timeResult ??= timeSeries.compute(measure.showAs, node, column, key, measure.sameDays)) : undefined });
			if (showValues && whole !== undefined) markAllRows(cell);
			// Past the cell limit a cell was not read: it looks unlike an empty one.
			if (showValues && node.leaf && !here && matrix.unread?.(node.key, column.key)) markUnread(cell);
			// Colour rules cover the body, not subtotals or totals, as in other spreadsheets.
			if (showValues && node.leaf) cell.dataset.ruleColumn = ruleKeys.get(measure);
			cell.dataset.measure = String(state.pivot.measures.indexOf(measure));
			// The field items this value is for, for GETPIVOTDATA.
			if (showValues) cell.pivotPath = [...node.path, ...column.path];
			// Sorting from this cell ranks by its column, when there are column fields.
			if (matrix.columnFields.length) cell.pivotColumn = { key: column.key, label: column.label };
			cell.valueKey = ruleKeys.get(measure);
			if (here && node.leaf) {
				cell.dataset.drill = "";
				// A change cell keeps what it compares, with how to drill under it.
				cell.title = cell.title ? `${cell.title}\nDouble-click, or press Enter, to show underlying rows` : "Double-click, or press Enter, to show underlying rows";
				cell.addEventListener("dblclick", () => drillThroughPivot([...node.path, ...column.path]));
			}
			if (showValues) markDrawnPartial(cell, drawnFrom(measure, timeResult, before, valueColumns[columnIndex - 1]).map((line) => (crossed ? { path: [...line.path, ...(line === before ? column.path : node.path)] } : line)), spans);
			if (crossed && partial.length && here) {
				const text = partial.map((note) => note.text).join("\n");
				cell.title = cell.title ? `${cell.title}\n${text}` : text;
			}
			return cell;
		};
		const totalCell = ({ measure }) => {
			const key = matrix.aggregateKey(measure);
			const cell = newElement("td");
			cell.className = `pivot-value pivot-total-cell${rowsOnly ? " pivot-only-value" : ""}`;
			// A partial period's row totals only the days it has.
			const ofRow = crossed ? [] : partialSteps(node.path, spans);
			if (ofRow.length) cell.dataset.partial = copyNote(ofRow);
			if (node.other) return groupOtherCell(cell, measure, total?.[key], { grand, row: total, column: grand, ...matrix.parentsOf?.(node, null, total) }, { source: total, previous: null });
			let timeResult;
			const whole = node.leaf ? undefined : matrix.allRows?.get(node.key)?.[key];
			if (showValues) fillValue(cell, measure, key, total?.[key] ?? whole, { grand, row: total, column: grand, ...matrix.parentsOf?.(node, null, total) }, typeOf(key), { rank: () => matrix.shownRowTotal(measure, node.key), partial: rowPartial || anyPartialColumn, source: total, previous: null, previousRow: beforeTotal ?? null, outerRow: !node.leaf, time: timeSeries && node.leaf && (rowsOnly || timeSeries.axis === "rows") ? () => (timeResult ??= timeSeries.compute(measure.showAs, node, rowsOnly ? matrix.columns[0] : timeSeries.rowTotalColumn, key, measure.sameDays)) : undefined });
			if (showValues && whole !== undefined) markAllRows(cell);
			// With no column field these are the pivot's values themselves.
			if (showValues && node.leaf && rowsOnly) cell.dataset.ruleColumn = ruleKeys.get(measure);
			cell.dataset.measure = String(state.pivot.measures.indexOf(measure));
			if (showValues) cell.pivotPath = node.path;
			cell.valueKey = ruleKeys.get(measure);
			if (total && node.leaf) {
				cell.dataset.drill = "";
				cell.addEventListener("dblclick", () => drillThroughPivot(node.path));
			}
			if (showValues) markDrawnPartial(cell, drawnFrom(measure, timeResult, before, null), spans);
			return cell;
		};
		return across.slice(from, to).map((place) => {
			if (place.trend) return trendCell(place.measure, total, () => (showValues ? valueColumns.map((column) => ({ source: cellsOf(node, column), column: matrix.columnTotals.get(column.key), parents: parentsAt(node, column, total) })) : null));
			return place.total ? totalCell(place) : valueCell(place);
		});
	};
	// A large pivot draws only the rows near the view (pivot-window.js).
	const columnCount = header.children.length - 1;
	const inWindow = drawsWindow(plan.length, columnCount) ? { plan, drawRow, drawCells, columns: columnCount, labels: labelHeadings.length, band, settings } : null;
	if (!inWindow) fragment.append(...plan.map((entry) => drawRow(entry)));
	visibleIndex += plan.length;
	// Other adds up what the Top or value filter leaves out, when every kept row
	// came back (a cut-short pivot would count the unread rows as Other).
	// None when the rule left nothing out ("Other (0 items)" adds nothing).
	const other = otherShown(state.pivot) && !matrix.cutShort && !state.pivotResult?.rowTotals?.truncated && !columnsOnly && state.pivotResult?.otherGroups !== 0
		? otherValues({
			measures: matrix.measures, keyOf: matrix.aggregateKey, grand, columnTotals: matrix.columnTotals, columns: valueColumns,
			shown: sortedRows.map((node) => (node.leaf ? matrix.rowTotals.get(node.key) : matrix.parentTotals.get(node.key))),
			shownCells: (column) => sortedRows.map((node) => (node.leaf ? matrix.cells.get(`${node.key}\u001f${column.key}`) : matrix.parentCells.get(`${node.key}\u001f${column.key}`))),
		})
		: null;
	if (other) {
		const otherRow = document.createElement("tr");
		otherRow.className = "pivot-other-row";
		const otherNumber = document.createElement("td");
		otherNumber.className = "row-number";
		otherNumber.textContent = number.format(++visibleIndex);
		const otherLabel = document.createElement("td");
		otherLabel.className = "pivot-row-label";
		const leftOut = state.pivotResult?.otherGroups;
		otherLabel.textContent = otherRowLabel(leftOut);
		otherLabel.title = otherTitle(leftOut);
		otherRow.append(otherNumber, otherLabel);
		for (let extra = 1; extra < labelHeadings.length; extra += 1) {
			const blank = document.createElement("td");
			blank.className = "pivot-field-label";
			otherRow.append(blank);
		}
		const otherCell = (measure, value, totals, total = false) => {
			const key = matrix.aggregateKey(measure);
			const cell = document.createElement("td");
			// Its total column is styled and read like every row's.
			cell.className = `pivot-value pivot-other-value${total ? " pivot-total-cell" : ""}`;
			if (value === undefined) {
				cell.textContent = "—";
				cell.title = addsUp(measure) ? "No total to work it out from" : "Only a sum or a count can be added up for Other";
			} else fillValue(cell, measure, key, value, totals, typeOf(key), { source: null, previous: null });
			cell.dataset.measure = String(state.pivot.measures.indexOf(measure));
			return cell;
		};
		// It stands beside the outermost rows, so its parent is the grand total.
		const otherNode = { level: 0, path: [], other: true };
		for (const [columnIndex, column] of valueColumns.entries()) {
			for (const measure of matrix.measuresAt(columnIndex)) otherRow.append(otherCell(measure, other.byColumn.get(column.key)?.[matrix.aggregateKey(measure)], { grand, row: other.total, column: matrix.columnTotals.get(column.key), ...matrix.parentsOf?.(otherNode, column.key, other.total, (at) => other.byColumn.get(at)) }));
		}
		if (showTotalColumn) for (const measure of matrix.measuresAt(-1)) otherRow.append(otherCell(measure, other.total[matrix.aggregateKey(measure)], { grand, row: other.total, column: grand, ...matrix.parentsOf?.(otherNode, null, other.total) }, true));
		fragment.append(otherRow);
	}
	// Rows past the cell limit are said to be missing where they would be: the
	// grand total under them covers those too.
	const missing = columnsOnly ? null : rowsLeftOut(state.pivot, state.pivotResult);
	if (missing) {
		const moreRow = document.createElement("tr");
		moreRow.className = "pivot-more-row";
		const moreNumber = document.createElement("td");
		moreNumber.className = "row-number";
		moreNumber.textContent = number.format(++visibleIndex);
		const moreLabel = document.createElement("td");
		moreLabel.className = "pivot-row-label";
		moreLabel.textContent = missing.left ? `${number.format(missing.left)} more ${missing.left === 1 ? "row" : "rows"} not shown` : "More rows not shown";
		moreLabel.title = "The pivot stopped at its cell limit before these rows. The totals include them.";
		moreRow.append(moreNumber, moreLabel);
		for (let column = 2; column < header.children.length; column += 1) {
			const blank = document.createElement("td");
			blank.className = "pivot-more-cell";
			moreRow.append(blank);
		}
		fragment.append(moreRow);
	}
	if (columnsOnly || !layout.grandTotalRow) return finishPivotGrid(fragment, header.children.length, visibleIndex, matrix, comparison, inWindow);
	const grandParents = (columnKey) => matrix.parentsOf?.(null, columnKey, grand, (at) => matrix.columnTotals.get(at));
	const totalRow = document.createElement("tr");
	totalRow.className = "pivot-total-row";
	const totalNumber = document.createElement("td");
	totalNumber.className = "row-number";
	const totalLabel = document.createElement("td");
	totalLabel.className = "pivot-row-label";
	// A Top N or value rule hides rows from the grid, but the total still covers
	// every row, so say so rather than implying it sums what is shown.
	const rule = state.pivot.rowRule;
	// With Other drawn, the rows shown and Other make up the total again.
	const whole = groupOtherShown(state.pivot) && Array.isArray(state.pivotResult?.groupOthers) && !matrix.cutShort && !state.pivotResult.rowTotals?.truncated;
	const rowsHidden = Boolean(rule && (rule.limit > 0 || rule.operator)) && !other && !whole && state.pivotResult?.otherGroups !== 0;
	totalLabel.textContent = rowsHidden ? "Total of all rows" : "Grand total";
	if (rowsHidden) totalLabel.title = "This total includes the rows the Top or value filter hides, not only those shown";
	totalRow.append(totalNumber, totalLabel);
	for (let extra = 1; extra < labelHeadings.length; extra += 1) {
		const blank = document.createElement("td");
		blank.className = "pivot-field-label";
		totalRow.append(blank);
	}
	for (const [columnIndex, column] of valueColumns.entries()) {
		const columnTotal = matrix.columnTotals.get(column.key);
		const previousTotal = columnIndex ? matrix.columnTotals.get(valueColumns[columnIndex - 1].key) : null;
		for (const measure of matrix.measuresAt(columnIndex)) {
			const key = matrix.aggregateKey(measure);
			const cell = document.createElement("td");
			const columnPartial = partialColumns.get(column.key)?.length > 0;
			const previousColumn = valueColumns[columnIndex - 1];
			cell.className = columnPartial ? "pivot-value pivot-partial" : "pivot-value";
			if (columnPartial) cell.dataset.partial = copyNote(partialColumns.get(column.key));
			// Along periods in the columns, the grand total row runs and averages
			// its own totals. A change from or to a partial period is marked as in
			// the rows above.
			let timeResult;
			fillValue(cell, measure, key, columnTotal?.[key], { grand, row: grand, column: columnTotal, ...grandParents(column.key) }, typeOf(key), { partial: columnPartial || anyPartialRow, previousPartial: Boolean(previousColumn && partialColumns.get(previousColumn.key)?.length), source: columnTotal, previous: previousTotal, time: timeSeries?.axis === "columns" ? () => (timeResult ??= timeSeries.compute(measure.showAs, null, column, key, measure.sameDays)) : undefined });
			markDrawnPartial(cell, drawnFrom(measure, timeResult, null, previousColumn), spans);
			cell.dataset.measure = String(state.pivot.measures.indexOf(measure));
			cell.pivotPath = column.path;
			cell.valueKey = pivotRuleKey(key, measure);
			cell.addEventListener("dblclick", () => drillThroughPivot(column.path));
			totalRow.append(cell);
		}
	}
	if (showTotalColumn) {
		for (const measure of matrix.measuresAt(-1)) {
			const key = matrix.aggregateKey(measure);
			const cell = document.createElement("td");
			cell.className = "pivot-value pivot-total-cell";
			fillValue(cell, measure, key, grand[key], { grand, row: grand, column: grand, ...grandParents(null) }, typeOf(key), { source: grand, previous: null, partial: anyPartialColumn || anyPartialRow });
			cell.dataset.measure = String(state.pivot.measures.indexOf(measure));
			cell.pivotPath = [];
			cell.valueKey = pivotRuleKey(key, measure);
			cell.addEventListener("dblclick", () => drillThroughPivot([]));
			totalRow.append(cell);
		}
	}
	if (trend) totalRow.append(...matrix.measures.map((measure) => trendCell(measure, grand, () => valueColumns.map((column) => ({ source: matrix.columnTotals.get(column.key), column: matrix.columnTotals.get(column.key), parents: grandParents(column.key) })))));
	if (!matrix.rows.length && matrix.rowFields.length) {
		// An empty pivot says why, above its empty total line.
		const note = document.createElement("tr");
		note.className = "pivot-empty-note";
		const cell = document.createElement("td");
		cell.colSpan = Math.max(1, header.children.length);
		cell.setAttribute("role", "status");
		const filters = [...(state.pivot?.filters || []), ...(state.filters || [])];
		// In a box of its own, which stays in the part of the grid in view.
		const message = document.createElement("div");
		message.textContent = emptyPivotText({ search: shownScope(state).search, filters, columns: state.availableColumns, valueFilter: valueFilterText(state.pivot, state.availableColumns, (value) => number.format(value)), latest: dataEnd(state.pivotResult, filters), noData: readNoData(state.pivotResult) });
		message.className = "pivot-empty-why";
		appendPeriodOffers(message);
		cell.append(message);
		note.append(cell);
		fragment.append(note);
	}
	fragment.append(totalRow);
	finishPivotGrid(fragment, header.children.length, visibleIndex + 1, matrix, comparison, inWindow);
}

// pendingChangesNote tells the banner that Pivot panel changes on this
// worksheet are waiting for Update, once the message about them has gone.
function pendingChangesNote() {
	return state.pivotPendingDraft?.sheetId === state.activeWorksheetId ? " · Changes waiting: open Pivot and choose Update" : "";
}

// pivotNoteKeyFor is the key of the note a pivot value cell can hold, or "".
export function pivotNoteKeyFor(cell) {
	return cell && Array.isArray(cell.pivotPath) && cell.valueKey ? pivotNoteKey(cell.valueKey, cell.pivotPath) : "";
}

// markPivotNotes marks the value cells that have a note, as a table's cells
// are marked: a corner, grey once done, and the note for screen readers.
function markPivotNotes(cells) {
	if (!state.notes || !Object.keys(state.notes).some(isPivotNoteKey)) return;
	for (const cell of cells) {
		if (!cell.classList.contains("pivot-value")) continue;
		const note = state.notes[pivotNoteKeyFor(cell)];
		if (!noteText(note)) continue;
		const meta = noteMeta(note);
		cell.classList.add("has-note");
		cell.classList.toggle("note-done", noteStatus(note) === "done");
		// An open note past its due date has a red corner, as on a sheet's cells.
		cell.classList.toggle("note-overdue", noteOverdue(note));
		cell.setAttribute("aria-description", `Note: ${noteText(note)}${meta ? ` (${meta})` : ""}`);
	}
}

// comparisonNote leads the banner when a value compared with the previous
// column or row has nothing to compare with anywhere, and offers the dates
// that give it something. An empty pivot says why it is empty instead.
function comparisonNote(matrix, comparison, offered) {
	if (!matrix.rows.length && matrix.rowFields.length) return { text: "", offers: [] };
	if (!nothingToCompareText(matrix.measures, comparison)) return { text: "", offers: [] };
	const spans = tableSpans(state.pivotResult, tableReadKey(state.pivotResult));
	const offer = earlierPeriodOffer([...(state.pivot?.filters || []), ...(state.filters || [])], comparison.step, spans);
	return { text: nothingToCompareText(matrix.measures, { ...comparison, offered: offered || Boolean(offer), narrowedBy: { search: Boolean(shownScope(state).search), filters: Boolean(state.filters?.length || state.pivot?.filters?.length) } }), offers: offer ? [{ filter: offer.filter, offer }] : [] };
}

function finishPivotGrid(fragment, columnCount, bodyRows, matrix, comparison, inWindow = null) {
	// Another layout or order opens at the top left, except that rows sorted
	// from the grid keep the column sorted by in view; a refresh stays where it
	// was (see renderPivotSelection).
	const shape = layoutOf(state.pivot, state.pivotResult.rowsKey);
	const order = rowOrderOf(state.pivot);
	const moved = !keptScroll || !drawnShape ? "" : shape !== drawnShape ? "reshaped" : order !== drawnOrder ? (sortedOnGrid ? "reordered" : "reshaped") : "";
	sortedOnGrid = false;
	if (moved) keptScroll = { left: moved === "reshaped" ? 0 : keptScroll.left, top: 0 };
	drawnShape = shape;
	drawnOrder = order;
	if (inWindow) {
		showPivotWindow({ ...inWindow, tail: [...fragment.children] });
		decoratePivotRows(markPivotNotes);
		fitPivotWindow();
		drawPivotWindow({ scrollTop: keptScroll?.top || 0, scrollLeft: keptScroll?.left || 0 });
	} else {
		elements.body.replaceChildren(fragment);
		numberPivotRows();
	}
	fitPivotEdges();
	if (keptScroll && elements.grid) {
		elements.grid.scrollLeft = keptAcross(keptScroll.left, { before: drawnColumnCount, now: columnCount, room: elements.grid.scrollWidth - elements.grid.clientWidth });
		elements.grid.scrollTop = keptScroll.top;
		settlePivotScroll();
	}
	if (inWindow) drawPivotWindow();
	else markPivotNotes(elements.body.querySelectorAll("td.pivot-value"));
	labelGridRoles();
	describeGrid({ rows: bodyRows, columns: columnCount, readOnly: true });
	renderPivotSelection({ moved });
	drawnColumnCount = columnCount;
	selectFirstCellIfFocused();
	elements.pivotBanner.hidden = false;
	const offer = largestOffer(state.pivot, state.pivotResult, state.availableColumns);
	if (elements.pivotLargest) {
		elements.pivotLargest.hidden = !offer;
		if (offer) Object.assign(elements.pivotLargest, { textContent: offer.text, title: offer.title });
	}
	const wider = widerLimit(state.pivot, state.pivotResult);
	if (elements.pivotWider) {
		elements.pivotWider.hidden = !wider;
		if (wider) Object.assign(elements.pivotWider, { textContent: `Read up to ${number.format(wider)} cells`, title: `Build the pivot again with a cell limit of ${number.format(wider)}` });
	}
	const parts = pivotBannerParts({ rowFields: matrix.rowFields, columnFields: matrix.columnFields, pivot: state.pivot, result: state.pivotResult, empty: !matrix.rows.length, missing: matrix.missingGroups, scope: shownScope(state), filtered: state.pivotResult.filtered ?? Boolean(state.search || state.filters?.length || state.pivot.filters?.length), today: localDay(), dataSpans: endSpans(state.pivotResult, tableReadKey(state.pivotResult)) }, state.availableColumns, (value) => number.format(value));
	showPivotBanner(parts, matrix, comparison);
	// The marks it explains are counted again once a large pivot's rows have all
	// been worked out.
	const large = windowedPivot();
	if (large && !large.complete) {
		const before = marksShown();
		large.onRead = () => { if (!heldPivot() && marksShown() !== before) showPivotBanner(parts, matrix, comparison); };
	}
	if (elements.pivotClearSearch) elements.pivotClearSearch.hidden = !state.search || state.pivotStatus === "building";
	if (elements.pivotStaleButton) elements.pivotStaleButton.hidden = !state.pivotStale || state.pivotStatus === "building";
	elements.pivotButton.classList.add("active");
}

// marksShown says which of the marks the banner explains the pivot has.
const marksShown = () => [["pivot-partial-drawn", "pivot-partial-change"], ["variance-favourable", "variance-unfavourable"]].map((names) => pivotCellsWith(...names) > 0).join();

function showPivotBanner(about, matrix, comparison) {
	const parts = [...about];
	// Changes worked out from a partial period are marked *; the banner says
	// what the mark means and offers to leave partial periods out.
	const marked = pivotCellsWith("pivot-partial-drawn", "pivot-partial-change");
	const partialNote = partialComparisonNote(state.pivot, marked);
	parts.push(...bannerPart(partialNote), ...bannerPart(coverageNote(matrix, comparison.partialMonths)));
	if (elements.pivotWholeOffer) elements.pivotWholeOffer.hidden = !partialNote;
	// A relative date that keeps fewer whole periods than it asks for offers
	// the latest whole ones; the pivot stays as it is until one is chosen.
	const short = matrix.rows.length || !matrix.rowFields.length ? periodOffers(tableSpans(state.pivotResult, tableReadKey(state.pivotResult)), { pivot: state.pivot, partial: true }) : [];
	const uncompared = comparisonNote(matrix, comparison, short.length > 0);
	const offers = short.length ? short : uncompared.offers;
	if (elements.pivotPeriodOffers) {
		elements.pivotPeriodOffers.hidden = !offers.length;
		elements.pivotPeriodOffers.replaceChildren(...offers.map(({ filter, offer }) => offerButton(filter, offer)));
	}
	// Out of date, it is of the dates from before: advice taken already goes.
	if (!state.pivotStale || uncompared.offers.length) parts.unshift(...bannerPart(uncompared.text));
	const { names: leftOut, instead } = state.pivotResult.restrictedOut || {};
	parts.push(...bannerPart(restrictedBrief(leftOut, instead)));
	if (leftOut?.length > 2 || instead) parts.push(...bannerPart(restrictedNote(leftOut, instead), true));
	parts.push(...bannerPart(hiddenGroupsText(state.pivotResult.hidden, state.pivotResult.comparedHides, hideOfLabel())));
	const offer = smallGroupsOffer({ pivot: state.pivot, restricted: restrictedNow(state.pivot) });
	parts.push(...bannerPart(offer));
	if (elements.pivotHideSmallOffer) elements.pivotHideSmallOffer.hidden = !offer;
	parts.push(...bannerPart(pendingChangesNote()));
	parts.unshift(...bannerPart(staleText(state.pivotStale, state.pivotStatus, viewNote())));
	showBanner(parts);
}

// localDay is today's date where the person is, as YYYY-MM-DD.
function localDay(now = new Date()) {
	return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

// viewNote names the saved views of the sheet this pivot was made from, or its own.
function viewNote() {
	const table = activeConnectedTable();
	const origin = table?.followsWorksheetId ? state.worksheets.find((sheet) => sheet.id === table.followsWorksheetId) : null;
	return pivotViewNote(normalizeSavedViews((origin ? connectedTableForWorksheet(origin) : table)?.savedViews), state.pivotResult?.builtOver, state);
}

// staleText leads the banner of a pivot kept on screen after the rows under it
// changed: it is being built again, or waits for Update, or could not be.
// `views` names the saved views it was built from and will be, when it can.
export function staleText(stale, status, views = "") {
	if (!stale) return "";
	if (status === "building") return "Updating… showing the pivot from before the rows changed ·";
	if (views && (status === "outdated" || !status)) return `Out of date: ${views} (Alt+F5) ·`;
	if (status === "outdated") return "Out of date: the search or filters changed; choose Update (Alt+F5) ·";
	if (status === "cancelled") return "Not updated (cancelled): showing the pivot from before the rows changed ·";
	if (status) return `Not updated (${status}): showing the pivot from before the rows changed ·`;
	return "Out of date: the rows changed; choose Update (Alt+F5) ·";
}

