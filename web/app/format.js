// Display formatting for numbers and dates. Pure functions; no DOM, no state.

// noNegativeZero leaves the sign off a number that rounds to nothing: a change
// of -0.0004 reads "0.0%", never "-0.0%", as its cell in a spreadsheet does.
export const noNegativeZero = { signDisplay: "negative" };

// number formats whole numbers with thousands separators ("1,234").
export const number = new Intl.NumberFormat("en-US", noNegativeZero);

// cellsText counts cells as a sentence does: "1 cell", "1,250 cells".
export const cellsText = (count) => `${number.format(count)} ${Number(count) === 1 ? "cell" : "cells"}`;

// Automatic numbers are not rounded: a decimal that arrives as text keeps every
// digit, and a floating-point number shows its 15 reliable ones. Currency,
// percent and a chosen number of decimals round as asked. A calculated result
// is not a stored value, so it rounds to calculatedDecimals when no decimals are
// chosen (whole numbers stay whole).
export const calculatedDecimals = 2;

// formatters keeps each way of writing a number: making one takes far longer
// than using it, and a large pivot writes tens of thousands. The key has
// everything numberOptions reads.
const formatters = new Map();

// `least` is the fewest decimals a plain number shows, so a column lines up.
export function formatNumericValue(value, kind, decimals, calculated = false, least = 0) {
	// Its reliable digits as text, which is written digit for digit.
	if (least && typeof value === "number" && !calculated) value = String(Number(value.toPrecision(15)));
	const way = `${kind}|${Number.isInteger(decimals) ? decimals : ""}|${calculated ? 1 : 0}|${typeof value === "string" ? "text" : Number.isInteger(value) ? "whole" : ""}|${least}`;
	let formatter = formatters.get(way);
	if (!formatter) formatters.set(way, formatter = new Intl.NumberFormat("en-US", { ...noNegativeZero, ...numberOptions(value, kind, decimals, calculated, least) }));
	return formatter.format(value);
}

function numberOptions(value, kind, decimals, calculated, least) {
	const options = {};
	if (kind === "currency") Object.assign(options, { style: "currency", currency: "USD" });
	if (kind === "percent") options.style = "percent";
	if (Number.isInteger(decimals)) Object.assign(options, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
	else if (kind === "percent") options.minimumFractionDigits = 1;
	else if (calculated && kind === "number") options.maximumFractionDigits = calculatedDecimals;
	else if (kind === "number" && typeof value === "string") options.maximumFractionDigits = 20;
	else if (kind === "number" && !Number.isInteger(value)) options.maximumSignificantDigits = 15;
	if (least && kind === "number" && !Number.isInteger(decimals)) {
		options.minimumFractionDigits = least;
		options.maximumFractionDigits = Math.max(options.maximumFractionDigits ?? least, least);
	}
	return options;
}

// hasLeadingZero says whether a value is text such as "03" or "007": a code
// made of digits, never a number, whose zeros would be lost if shown as one.
export const hasLeadingZero = (value) => typeof value === "string" && /^\s*[-+]?0\d/.test(value);

// booleanText is a TRUE or FALSE as a cell and the formula bar both show it;
// any other value is its own text.
export const booleanText = (value) => (typeof value === "boolean" ? String(value).toUpperCase() : String(value));

// shownDecimals is how many decimal places a number shows as written on
// screen: 2 for "$1,234.50", 1 for "+12.3% F", 0 for "704".
export const shownDecimals = (text) => /\.(\d+)\D*$/.exec(String(text ?? ""))?.[1].length ?? 0;

// formatDateValue accepts YYYYMMDD, ISO dates (with or without a time), or
// anything Date can parse, and renders MM/DD/YYYY in UTC. It returns "" when the
// value is not a date.
export function formatDateValue(value) {
	const text = String(value).trim();
	let date;
	if (/^\d{8}$/.test(text)) date = new Date(Date.UTC(Number(text.slice(0, 4)), Number(text.slice(4, 6)) - 1, Number(text.slice(6, 8))));
	else if (/^\d{4}-\d{2}-\d{2}/.test(text)) date = new Date(`${text.slice(0, 10)}T00:00:00Z`);
	else date = new Date(value);
	if (!Number.isFinite(date.getTime())) return "";
	return new Intl.DateTimeFormat("en-US", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "UTC" }).format(date);
}

// A summary such as an average keeps six decimals, and six digits when it is
// smaller than one, so a small value never reads as zero.
// A figure is first cut to 15 significant digits, as a spreadsheet keeps, so
// a sum of decimals reads 50,321,491,482.3701, not 50,321,491,482.370056.
export function formatSummaryNumber(value) {
	const number = Number(value);
	const rounded = Number.isFinite(number) ? Number(number.toPrecision(15)) : number;
	const options = Math.abs(rounded) < 1 ? { maximumSignificantDigits: 6 } : { maximumFractionDigits: 6 };
	return new Intl.NumberFormat("en-US", { ...noNegativeZero, ...options }).format(rounded);
}

export function compactNumber(value) {
	return new Intl.NumberFormat("en-US", { ...noNegativeZero, notation: "compact", maximumFractionDigits: 2 }).format(value);
}

export function agoText(nowMs, thenMs) {
	if (!Number.isFinite(thenMs)) return "";
	const seconds = Math.max(0, Math.round((nowMs - thenMs) / 1000));
	if (seconds < 45) return "just now";
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes} min ago`;
	const hours = Math.round(minutes / 60);
	if (hours < 48) return `${hours} h ago`;
	return `${Math.round(hours / 24)} d ago`;
}
