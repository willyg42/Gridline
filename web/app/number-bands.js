// The "Group into bands" dialog of a number in a pivot's Rows or Columns: a
// step, and a start and an end if wanted, as a date has its month or quarter.
import { api } from "./globals.js";
import { state } from "./state.js";
import { elements } from "./elements.js";
import { bandNumber, bandOf, splitDimension } from "./field-keys.js";
import { bandUnit, readBands, suggestedStep, typedText } from "./number-bands-model.js";
import { statisticsDefinition } from "./column-stats-model.js";
import { calculatedColumnSpecs } from "./calculated-specs.js";
import { shownColumnFormat } from "./number-labels.js";
import { largeScanQuestion } from "./scan-guard.js";

// The field being grouped: { column, unit, range, typed, done }.
let open = null;

// The lowest and highest of the rows already loaded, which cost nothing.
function loadedRange(key) {
	const numbers = (state.page?.rows || []).map((row) => row[key]).filter((value) => value !== null && value !== undefined && value !== "").map(Number).filter(Number.isFinite);
	return numbers.length ? { low: Math.min(...numbers), high: Math.max(...numbers) } : null;
}

// wholeRange asks for the column's lowest and highest over the table, or
// nothing where that would be a large read nobody asked for.
async function wholeRange(column) {
	if (largeScanQuestion("Column statistics", { wholeTable: true })) return null;
	try {
		const result = await api("/api/v1/column-statistics", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(statisticsDefinition({ source: state.source, calculatedColumns: calculatedColumnSpecs(state.calculatedColumns, state.worksheets) }, column)),
			fallbackMessage: "Could not read the column's range",
		});
		const [low, high] = [result.minimum, result.maximum].map((value) => (value === null || value === undefined || value === "" ? Number.NaN : Number(value)));
		return Number.isFinite(low) && Number.isFinite(high) ? { low, high } : null;
	} catch {
		return null; // Only a suggestion: the step can be typed.
	}
}

function suggest(range, where) {
	open.range = where === "loaded" ? null : range;
	const step = range ? suggestedStep(range.low, range.high) : null;
	if (step && !open.typed) elements.numberBandsBy.value = typedText(step, open.unit);
	const shown = (number) => bandNumber(Number(number.toFixed(2)), { unit: open.unit, decimals: Number.isInteger(number) ? 0 : 2 });
	elements.numberBandsRange.textContent = range ? `${open.column.label} runs from ${shown(range.low)} to ${shown(range.high)}${where === "loaded" ? " in the loaded rows" : ""}.` : "";
}

// openNumberBands asks for the bands of the pivot field `key`; `done` gets
// the grouping's bucket, or "" to show each number again.
export function openNumberBands(key, done) {
	const { column: name, bucket } = splitDimension(key);
	const column = state.availableColumns.find((item) => item.key === name);
	if (!column) return;
	const band = bandOf(bucket);
	const unit = bandUnit(column, shownColumnFormat(name));
	const mine = open = { column, unit, range: null, typed: Boolean(band), done };
	elements.numberBandsTitle.textContent = `Group ${column.label} into bands`;
	elements.numberBandsBy.value = band ? typedText(band.step, unit) : "";
	elements.numberBandsStart.value = typedText(band?.from, unit);
	elements.numberBandsEnd.value = typedText(band?.to, unit);
	elements.numberBandsHint.textContent = "";
	elements.numberBandsUngroup.hidden = !band;
	const loaded = loadedRange(name);
	suggest(loaded, "loaded");
	elements.numberBandsDialog.showModal();
	elements.numberBandsBy.focus();
	elements.numberBandsBy.select?.();
	wholeRange(column).then((range) => {
		if (open !== mine || !range) return;
		suggest(range, "whole");
		if (!mine.typed) elements.numberBandsBy.select?.();
	});
}

function finish(bucket) {
	const { done } = open;
	open = null;
	elements.numberBandsDialog.close();
	done(bucket);
}

export function registerNumberBands() {
	elements.numberBandsForm.addEventListener("submit", (event) => {
		event.preventDefault();
		if (!open) return;
		const read = readBands({ by: elements.numberBandsBy.value, start: elements.numberBandsStart.value, end: elements.numberBandsEnd.value }, open.unit, open.range);
		if (!read.error) {
			finish(read.bucket);
			return;
		}
		elements.numberBandsHint.textContent = read.error;
		({ by: elements.numberBandsBy, start: elements.numberBandsStart, end: elements.numberBandsEnd })[read.box].focus();
	});
	elements.numberBandsForm.addEventListener("input", () => {
		if (open) open.typed = true;
		elements.numberBandsHint.textContent = "";
	});
	elements.numberBandsUngroup.addEventListener("click", () => open && finish(""));
	elements.numberBandsCancel.addEventListener("click", () => elements.numberBandsDialog.close());
	elements.numberBandsDialog.addEventListener("close", () => {
		if (!elements.numberBandsDialog.open) open = null;
	});
}
