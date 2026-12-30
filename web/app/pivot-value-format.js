// Formatting a pivot's values from the toolbar: the Number format menu and the
// decimals buttons apply to every value under the selection at once (Net
// sales and Target sales together, say), as a pivot's value settings do one
// at a time in the panel. The change only restyles numbers already here, so
// nothing is asked of Snowflake, and Ctrl+Z puts the formats back.
import { state } from "./state.js";
import { elements } from "./elements.js";
import { actions } from "./actions.js";
import { setUnavailable } from "./availability.js";
import { editHistoryLimit, pushAction } from "./edit-history.js";
import { shownDecimals } from "./format.js";
import { changesParents } from "./pivot-parents.js";
import { displayKeys, draftIsApplied, formattedMeasures, maximumDecimals, measureLabel, pivotMeasureFormats, sharedMeasureFormat } from "./pivot-draft.js";
import { showToast } from "./toast.js";
import { setLiveText } from "./live-text.js";
import { selectedValueIndexes } from "./pivot-selection.js";
import { windowedPivot } from "./pivot-window.js";

export const pickValuesFirst = "Select a pivot's values to format them";

// selectedPivotMeasures are the indexes of the values under the selection.
export function selectedPivotMeasures(body = elements.body) {
	// A large pivot's selection covers rows that are not in the page.
	if (body === elements.body && windowedPivot()) return selectedValueIndexes().filter((index) => index < (state.pivot?.measures?.length || 0)).sort((left, right) => left - right);
	const cells = body?.querySelectorAll?.("td.range-selected[data-measure], td.active-cell[data-measure]") || [];
	const indexes = new Set([...cells].map((cell) => Number(cell.dataset.measure)));
	return [...indexes].filter((index) => Number.isInteger(index) && index >= 0 && index < (state.pivot?.measures?.length || 0)).sort((left, right) => left - right);
}

// renderPivotFormatting shows the selected values' format in the toolbar, with
// the controls a pivot's value takes (a number format and decimals) on.
export function renderPivotFormatting() {
	const indexes = selectedPivotMeasures();
	const others = [elements.formatCode, elements.clearFormatting, ...(elements.alignmentButtons || [])];
	const valueControls = [elements.numberFormat, elements.decreaseDecimals, elements.increaseDecimals];
	if (!indexes.length) {
		for (const control of [...valueControls, ...others]) setUnavailable(control, pickValuesFirst);
		// A hint, written as the pivot is drawn: the announcer says the pivot.
		if (elements.formattingStatus) setLiveText(elements.formattingStatus, pickValuesFirst, { quiet: true });
		return;
	}
	for (const control of valueControls) setUnavailable(control, "");
	for (const control of others) setUnavailable(control, "A pivot's values take a number format and decimals");
	if (elements.formatCode) elements.formatCode.hidden = true;
	for (const button of elements.alignmentButtons || []) {
		button.classList.remove("active");
		if (button.dataset.alignment !== "default") button.ariaPressed = "false";
	}
	const format = sharedMeasureFormat(state.pivot.measures, indexes);
	if (elements.numberFormat) elements.numberFormat.value = format;
	const names = indexes.map((index) => measureLabel(state.pivot.measures[index], state.availableColumns || []));
	const label = format === "mixed" ? "Mixed formats" : pivotMeasureFormats.find(([value]) => value === format)?.[1] || format;
	if (elements.formattingStatus) setLiveText(elements.formattingStatus, `${names.length > 2 ? `${names.length} values` : names.join(", ")}: ${label}`);
}

// shownFormats is how each of the values reads on screen, for a step of
// decimals: from the active cell when it is one of its cells, as in a
// spreadsheet, else from its first number selected, or drawn.
export function shownFormats(indexes, body = elements.body) {
	const shown = new Map();
	for (const index of indexes) {
		const cell = [".active-cell", ".range-selected", ""].flatMap((picked) => [...(body?.querySelectorAll?.(`td${picked}[data-measure="${index}"]`) || [])]).find((each) => each.dataset.value !== undefined);
		if (!cell) continue;
		const [type, format] = JSON.parse(cell.dataset.format || "[]");
		// The letters F and U after a change have no digits, so its own are the last.
		// Automatic shortens billions; a step of decimals keeps them short.
		const short = /,,,"B"/.test(format?.code || "") ? "billions" : /,,"M"/.test(format?.code || "") ? "millions" : "";
		shown.set(index, { ...(short ? { preset: short } : {}), decimals: shownDecimals(cell.textContent), percent: type === "percent" && format?.numberFormat === "percent" && state.pivot.measures[index].showAs !== undefined && !["", "normal"].includes(state.pivot.measures[index].showAs) });
	}
	return shown;
}

// formatPivotValues makes the change to every selected value; it says whether
// anything changed.
export function formatPivotValues(change, label) {
	const indexes = selectedPivotMeasures();
	if (!state.pivot || !indexes.length) {
		showToast(pickValuesFirst);
		return false;
	}
	if (change.format !== undefined && !pivotMeasureFormats.some(([value]) => value === change.format)) {
		showToast("A pivot's values take Automatic, Number, Currency, Percentage, Accounting, Thousands or Millions");
		renderPivotFormatting();
		return false;
	}
	const measures = formattedMeasures(state.pivot.measures, indexes, change.decimalsStep ? { ...change, shown: shownFormats(indexes) } : change);
	if (!measures) {
		showToast(!change.decimalsStep ? "Formatting is already applied" : change.decimalsStep > 0 ? `A pivot's values show at most ${maximumDecimals} decimals` : "There are no decimals to take away");
		renderPivotFormatting();
		return false;
	}
	const previous = structuredClone(state.pivot.measures);
	restyle(measures);
	pushAction(state.editUndo, { label, domain: "pivotStyle", previous, next: structuredClone(measures) }, editHistoryLimit);
	state.editRedo = [];
	// A value's format covers all its cells, so the message names the values.
	const names = indexes.map((index) => measureLabel(state.pivot.measures[index], state.availableColumns || []));
	const what = names.length > 2 ? `${names.length} values` : names.join(" and ");
	showToast(`${what} formatted, every cell`);
	return true;
}

// restorePivotStyle is Undo and Redo of formatPivotValues.
export function restorePivotStyle(measures) {
	if (!state.pivot || (state.pivot.measures?.length || 0) !== measures.length) return;
	const next = structuredClone(measures);
	const reads = state.pivotResult && changesParents({ ...state.pivot, measures: next }, state.pivot, state.pivotResult);
	restyle(next);
	if (reads) actions.loadPivot();
}

// restyle shows the values' new formats; an open panel whose draft is the
// pivot shown takes them too, so it does not undo them on its next change.
function restyle(measures) {
	const draft = state.pivotDraft;
	const draftShown = draft && draftIsApplied(draft, state.pivot);
	state.pivot = { ...state.pivot, measures };
	if (draftShown && draft.measures?.length === measures.length) {
		draft.measures.forEach((measure, index) => {
			for (const key of displayKeys) {
				if (measures[index][key] === undefined) delete measure[key];
				else measure[key] = structuredClone(measures[index][key]);
			}
		});
		actions.refreshPivotPanel();
	}
	actions.persistWorkbook();
	actions.render();
}
