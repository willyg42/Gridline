// Data validation: a rule on a column saying which typed entries it accepts.
// Pure functions; validation.js holds the dialog, the checks on entry and the
// list picker.
//
// A rule is { column, kind, items?, min?, max?, onInvalid }:
// - kind "list": the entry must be one of `items` (compared without case);
// - kind "whole" / "decimal": a whole number or any number, from min to max;
// - kind "date": a date (YYYY-MM-DD), from min to max;
// - kind "length": text whose length is from min to max characters.
// min and max are optional. A blank entry is always allowed. onInvalid is
// "reject" (the entry is refused) or "warn" (it is kept and marked).

export const validationKinds = [
	{ id: "list", label: "List of values" },
	{ id: "whole", label: "Whole number" },
	{ id: "decimal", label: "Decimal number" },
	{ id: "date", label: "Date" },
	{ id: "length", label: "Text length" },
];

export const maximumListItems = 500;
const kindIds = new Set(validationKinds.map((kind) => kind.id));
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

// listItems splits typed list text on commas or new lines, trimmed, without
// blanks or repeats.
export function listItems(text) {
	const seen = new Set();
	const items = [];
	for (const raw of String(text ?? "").split(/[,\n]/)) {
		const item = raw.trim();
		if (!item || seen.has(item.toLowerCase())) continue;
		seen.add(item.toLowerCase());
		items.push(item);
	}
	return items.slice(0, maximumListItems);
}

function bound(kind, value) {
	if (value === undefined || value === null || String(value).trim() === "") return undefined;
	const text = String(value).trim();
	if (kind === "date") return datePattern.test(text) && !Number.isNaN(Date.parse(text)) ? text : null;
	const number = Number(text);
	if (!Number.isFinite(number)) return null;
	if ((kind === "whole" || kind === "length") && !Number.isInteger(number)) return null;
	if (kind === "length" && number < 0) return null;
	return number;
}

// normalizeValidation checks a rule as typed or loaded, giving the clean
// rule or throwing a sentence to show.
export function normalizeValidation(rule) {
	if (!rule || typeof rule.column !== "string" || !rule.column) throw new Error("Choose a column");
	if (!kindIds.has(rule.kind)) throw new Error("Choose what the column allows");
	const onInvalid = rule.onInvalid === "warn" ? "warn" : "reject";
	if (rule.kind === "list") {
		const items = Array.isArray(rule.items) ? listItems(rule.items.join("\n")) : listItems(rule.items);
		if (!items.length) throw new Error("Type the allowed values, separated by commas");
		return { column: rule.column, kind: "list", items, onInvalid };
	}
	const min = bound(rule.kind, rule.min);
	const max = bound(rule.kind, rule.max);
	const expected = rule.kind === "date" ? "a date as YYYY-MM-DD" : rule.kind === "decimal" ? "a number" : "a whole number";
	if (min === null || max === null) throw new Error(`Type the limits as ${expected}`);
	if (min !== undefined && max !== undefined && min > max) throw new Error("The lowest value must not be above the highest");
	return { column: rule.column, kind: rule.kind, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), onInvalid };
}

// normalizeValidations keeps the loadable rules, one per column.
export function normalizeValidations(rules) {
	const byColumn = new Map();
	for (const rule of Array.isArray(rules) ? rules.slice(0, 200) : []) {
		try {
			const clean = normalizeValidation(rule);
			byColumn.set(clean.column, clean);
		} catch { /* a rule that cannot be used is dropped */ }
	}
	return [...byColumn.values()];
}

const blank = (value) => value === null || value === undefined || String(value).trim() === "";

function inRange(rule, value) {
	return (rule.min === undefined || value >= rule.min) && (rule.max === undefined || value <= rule.max);
}

// describeValidation is the rule in words, for hints and messages.
export function describeValidation(rule) {
	if (rule.kind === "list") {
		const shown = rule.items.slice(0, 6).join(", ");
		return `one of ${shown}${rule.items.length > 6 ? ` and ${rule.items.length - 6} more` : ""}`;
	}
	const noun = { whole: "a whole number", decimal: "a number", date: "a date", length: "text" }[rule.kind];
	const unit = rule.kind === "length" ? " characters" : "";
	const amount = (value) => (typeof value === "number" ? value.toLocaleString("en-US") : value);
	if (rule.kind === "length") {
		if (rule.min !== undefined && rule.max !== undefined) return `text of ${amount(rule.min)} to ${amount(rule.max)}${unit}`;
		if (rule.min !== undefined) return `text of at least ${amount(rule.min)}${unit}`;
		if (rule.max !== undefined) return `text of at most ${amount(rule.max)}${unit}`;
		return "text";
	}
	if (rule.min !== undefined && rule.max !== undefined) return `${noun} from ${amount(rule.min)} to ${amount(rule.max)}`;
	if (rule.min !== undefined) return `${noun} of at least ${amount(rule.min)}`;
	if (rule.max !== undefined) return `${noun} of at most ${amount(rule.max)}`;
	return noun;
}

// checkValue says whether a value meets a rule. A blank always does.
export function checkValue(rule, value) {
	if (!rule || blank(value)) return true;
	const text = String(value).trim();
	if (rule.kind === "list") return rule.items.some((item) => item.toLowerCase() === text.toLowerCase());
	if (rule.kind === "length") return inRange(rule, text.length);
	if (rule.kind === "date") {
		const day = text.slice(0, 10);
		return datePattern.test(day) && !Number.isNaN(Date.parse(day)) && inRange(rule, day);
	}
	const number = typeof value === "number" ? value : Number(text.replace(/,/g, ""));
	if (!Number.isFinite(number) || (rule.kind === "whole" && !Number.isInteger(number))) return false;
	return inRange(rule, number);
}

// listValue is the list's own spelling of a typed entry, so "west" is kept as
// "West"; other entries are kept as typed.
export function listValue(rule, text) {
	if (rule?.kind !== "list") return text;
	return rule.items.find((item) => item.toLowerCase() === String(text).trim().toLowerCase()) ?? text;
}

export const invalidMessage = (rule, columnLabel) => `${columnLabel} allows ${describeValidation(rule)}`;
