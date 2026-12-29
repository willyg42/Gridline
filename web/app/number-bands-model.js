// Grouping a number into bands: reading the By, Start and End a person types,
// and a step to suggest. The grouping itself is a bucket of the pivot's field
// (bandOf in field-keys.js). Pure.
import { bandNumber, bandOf, maximumBands } from "./field-keys.js";

// bandUnit is how a column's bands are written: in dollars, as percentages, or
// as plain numbers (""). `format` is the column's own number format.
export function bandUnit(column, format = null) {
	const kind = format?.numberFormat === "custom" ? (String(format.code).includes("$") ? "currency" : String(format.code).includes("%") ? "percent" : "") : format?.numberFormat;
	return { currency: "$", percent: "%" }[kind || column?.type] || "";
}

const plainText = (number) => number.toFixed(6).replace(/\.?0+$/, "");

// typedNumber reads "$15,000", "15000" or, for percentages, "5%" or "5".
// null when it is empty, NaN when it is no number.
function typedNumber(text, unit) {
	const typed = String(text ?? "").replace(/[\s,$]/g, "");
	if (!typed) return null;
	if (!/^[-+]?(\d+\.?\d*|\.\d+)%?$/.test(typed) || (typed.endsWith("%") && unit !== "%")) return Number.NaN;
	const number = Number(typed.replace("%", ""));
	return unit === "%" ? number / 100 : number;
}

// typedText writes a number as the box holds it: 5% for 0.05, 5000 for 5,000.
export function typedText(number, unit) {
	if (number === null || number === undefined) return "";
	return unit === "%" ? `${plainText(number * 100)}%` : plainText(number);
}

const shownIn = (unit) => (number) => bandNumber(number, { unit, decimals: (plainText(number).split(".")[1] || "").length });

// niceStep is the first of 1, 2, 2.5, 5 and their tens that is `least` or more.
export function niceStep(least, whole = false) {
	if (!(least > 0)) return 1;
	const ten = 10 ** Math.floor(Math.log10(least));
	const step = [1, 2, 2.5, 5, 10].map((part) => part * ten).find((part) => part >= least * (1 - 1e-9));
	const rounded = Number(Math.max(step, 0.000001).toFixed(6));
	return whole ? Math.max(1, Math.ceil(rounded)) : rounded;
}

// suggestedStep makes about ten bands of the numbers from `low` to `high`.
export function suggestedStep(low, high) {
	if (![low, high].every(Number.isFinite) || high <= low) return null;
	return niceStep((high - low) / 12, Number.isInteger(low) && Number.isInteger(high));
}

// readBands turns what was typed into a bucket ("by5000from15000$"), or says
// what is wrong and in which box: { error, box }. `range` is the lowest and
// highest number known, to count the bands without a start and an end.
export function readBands({ by, start, end }, unit, range = null) {
	const shown = shownIn(unit);
	const numbers = { by: typedNumber(by, unit), start: typedNumber(start, unit), end: typedNumber(end, unit) };
	const names = { by: "By", start: "Start", end: "End" };
	for (const box of ["by", "start", "end"]) {
		if (Number.isNaN(numbers[box])) return { box, error: `${names[box]} needs a number, such as ${unit === "%" ? "5%" : "5000"}` };
		if (numbers[box] !== null && Math.abs(numbers[box]) >= 1e15) return { box, error: `${names[box]} is too large` };
		if (numbers[box] !== null && Math.abs(numbers[box] - Number(plainText(numbers[box]))) > 1e-9) return { box, error: `${names[box]} can have at most ${unit === "%" ? "four" : "six"} decimals` };
	}
	if (numbers.by === null || !(Number(plainText(numbers.by)) > 0)) return { box: "by", error: "By needs a step above zero" };
	if (numbers.start !== null && numbers.end !== null && numbers.end <= numbers.start) return { box: "end", error: "End needs to be above Start" };
	const low = numbers.start ?? range?.low;
	const high = numbers.end ?? range?.high;
	const bands = Number.isFinite(low) && Number.isFinite(high) && high > low ? Math.ceil((high - low) / numbers.by) : 0;
	if (bands > maximumBands) return { box: "by", error: `That makes about ${bands.toLocaleString("en-US")} bands, more than the ${maximumBands.toLocaleString("en-US")} a pivot takes. Use ${shown(niceStep((high - low) / maximumBands))} or more, or a Start and an End` };
	const bucket = `by${plainText(numbers.by)}${numbers.start === null ? "" : `from${plainText(numbers.start)}`}${numbers.end === null ? "" : `to${plainText(numbers.end)}`}${unit}`;
	return bandOf(bucket) ? { bucket } : { box: "by", error: "These numbers make no bands" };
}
