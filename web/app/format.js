// Display formatting for numbers and dates. Pure functions; no DOM, no state.

// number formats whole numbers with thousands separators ("1,234").
export const number = new Intl.NumberFormat("en-US");

// Automatic numbers are not rounded: a decimal that arrives as text keeps every
// digit, and a floating-point number shows its 15 reliable ones. Currency,
// percent and a chosen number of decimals round as asked. A calculated result
// is not a stored value, so it rounds to calculatedDecimals when no decimals are
// chosen (whole numbers stay whole).
export const calculatedDecimals = 2;

export function formatNumericValue(value, kind, decimals, calculated = false) {
	const options = {};
	if (kind === "currency") Object.assign(options, { style: "currency", currency: "USD" });
	if (kind === "percent") options.style = "percent";
	if (Number.isInteger(decimals)) Object.assign(options, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
	else if (kind === "percent") options.minimumFractionDigits = 1;
	else if (calculated && kind === "number") options.maximumFractionDigits = calculatedDecimals;
	else if (kind === "number" && typeof value === "string") options.maximumFractionDigits = 20;
	else if (kind === "number" && !Number.isInteger(value)) options.maximumSignificantDigits = 15;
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

// A summary such as an average keeps six decimals, and six digits when it is
// smaller than one, so a small value never reads as zero.
export function formatSummaryNumber(value) {
	const options = Math.abs(Number(value)) < 1 ? { maximumSignificantDigits: 6 } : { maximumFractionDigits: 6 };
	return new Intl.NumberFormat("en-US", options).format(value);
}

export function compactNumber(value) {
	return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(value);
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
