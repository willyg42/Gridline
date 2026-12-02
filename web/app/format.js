// Display formatting for numbers and dates. Pure functions; no DOM, no state.

// number formats whole numbers with thousands separators ("1,234").
export const number = new Intl.NumberFormat("en-US");

export function formatNumericValue(value, kind, decimals) {
	const options = {};
	if (kind === "currency") Object.assign(options, { style: "currency", currency: "USD" });
	if (kind === "percent") options.style = "percent";
	if (Number.isInteger(decimals)) Object.assign(options, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
	else if (kind === "percent") options.minimumFractionDigits = 1;
	return new Intl.NumberFormat("en-US", options).format(value);
}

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

export function formatSummaryNumber(value) {
	return new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(value);
}

export function compactNumber(value) {
	return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(value);
}
