// Conditional formatting rules: what a rule may hold, how it reads, and which
// colors a cell gets. Rules belong to a worksheet and are saved with it; they
// color only the cells already loaded, so "top 10" and color scales rank the
// rows on screen, never the whole table. Pure functions; no DOM, no state.

export const maximumRules = 20;

// Highlight conditions compare one cell with the rule's value(s).
export const conditions = [
	{ value: "greater_than", label: "Greater than", inputs: 1 },
	{ value: "less_than", label: "Less than", inputs: 1 },
	{ value: "between", label: "Between", inputs: 2 },
	{ value: "equal_to", label: "Equal to", inputs: 1 },
	{ value: "text_contains", label: "Text contains", inputs: 1 },
	{ value: "blank", label: "Is blank", inputs: 0 },
	{ value: "not_blank", label: "Is not blank", inputs: 0 },
	{ value: "top", label: "Top N values", inputs: "count" },
	{ value: "bottom", label: "Bottom N values", inputs: "count" },
	{ value: "color_scale", label: "Color scale", inputs: "scale" },
];

export const styles = [
	{ value: "light-red", label: "Light red fill with dark red text", fill: "#ffc7ce", text: "#9c0006" },
	{ value: "yellow", label: "Yellow fill with dark yellow text", fill: "#ffeb9c", text: "#9c5700" },
	{ value: "green", label: "Green fill with dark green text", fill: "#c6efce", text: "#006100" },
	{ value: "red-fill", label: "Light red fill", fill: "#ffc7ce", text: "" },
	{ value: "red-text", label: "Red text", fill: "", text: "#c00000" },
];

// Each scale runs from the lowest loaded value to the highest.
export const scales = [
	{ value: "red-green", label: "Red (low) to green (high)", stops: ["#f8696b", "#ffeb84", "#63be7b"] },
	{ value: "green-red", label: "Green (low) to red (high)", stops: ["#63be7b", "#ffeb84", "#f8696b"] },
	{ value: "white-green", label: "White (low) to green (high)", stops: ["#ffffff", "#63be7b"] },
	{ value: "white-red", label: "White (low) to red (high)", stops: ["#ffffff", "#f8696b"] },
];

const conditionByValue = new Map(conditions.map((condition) => [condition.value, condition]));
const styleByValue = new Map(styles.map((style) => [style.value, style]));
const scaleByValue = new Map(scales.map((scale) => [scale.value, scale]));

export const conditionInputs = (condition) => conditionByValue.get(condition)?.inputs ?? 0;

const isBlank = (value) => value === null || value === undefined || String(value).trim() === "";

function numeric(value) {
	if (isBlank(value)) return null;
	if (typeof value === "number") return Number.isFinite(value) ? value : null;
	// Typed values may carry separators, a currency sign or a percent sign
	// ("25%" is 0.25, as percentages are stored).
	const text = String(value).trim();
	const number = Number(text.replace(/[,$%\s]/g, ""));
	if (!Number.isFinite(number)) return null;
	return text.endsWith("%") ? number / 100 : number;
}

function dateNumber(value) {
	if (isBlank(value)) return null;
	const text = String(value).trim();
	const time = /^\d{4}-\d{2}-\d{2}/.test(text) ? Date.parse(`${text.slice(0, 10)}T00:00:00Z`) : Date.parse(text);
	return Number.isFinite(time) ? time : null;
}

// comparable turns a cell or rule value into a number for ordering: dates by
// time for date columns, numbers otherwise. Text that is neither stays null.
function comparable(value, type) {
	return type === "date" ? dateNumber(value) : numeric(value);
}

// normalizeRule keeps a rule only if it is complete and valid for its column
// type; it returns null otherwise. `columnType` is the column's display type.
export function normalizeRule(input, columnType = "text") {
	if (!input || typeof input !== "object") return null;
	const column = typeof input.column === "string" ? input.column.trim() : "";
	const condition = conditionByValue.get(input.condition);
	if (!column || !condition) return null;
	const rule = { id: typeof input.id === "string" && input.id ? input.id : newRuleId(), column, condition: condition.value };
	if (condition.inputs === "scale") {
		if (!scaleByValue.has(input.scale)) return null;
		rule.scale = input.scale;
		return rule;
	}
	if (!styleByValue.has(input.style)) return null;
	rule.style = input.style;
	if (condition.inputs === "count") {
		const count = Math.floor(Number(input.count));
		if (!Number.isFinite(count) || count < 1 || count > 1000) return null;
		rule.count = count;
		return rule;
	}
	if (condition.inputs >= 1) {
		const value = String(input.value ?? "").trim();
		if (!value || value.length > 200) return null;
		if (["greater_than", "less_than", "between"].includes(condition.value) && comparable(value, columnType) === null) return null;
		rule.value = value;
	}
	if (condition.inputs === 2) {
		const valueTo = String(input.valueTo ?? "").trim();
		if (comparable(valueTo, columnType) === null) return null;
		rule.valueTo = valueTo;
	}
	return rule;
}

// normalizeRules keeps the valid rules, in order, up to the maximum. Column
// types come from `columnTypes` (key to type) when known.
export function normalizeRules(rules, columnTypes = {}) {
	if (!Array.isArray(rules)) return [];
	return rules.map((rule) => normalizeRule(rule, columnTypes[rule?.column])).filter(Boolean).slice(0, maximumRules);
}

function newRuleId() {
	return globalThis.crypto?.randomUUID?.() || `rule-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

// describeRule is the rule's line in the list, e.g. "Net sales greater than 30000".
export function describeRule(rule, columnLabel = rule.column) {
	switch (rule.condition) {
		case "greater_than": return `${columnLabel} greater than ${rule.value}`;
		case "less_than": return `${columnLabel} less than ${rule.value}`;
		case "between": return `${columnLabel} between ${rule.value} and ${rule.valueTo}`;
		case "equal_to": return `${columnLabel} equal to ${rule.value}`;
		case "text_contains": return `${columnLabel} contains "${rule.value}"`;
		case "blank": return `${columnLabel} is blank`;
		case "not_blank": return `${columnLabel} is not blank`;
		case "top": return `Top ${rule.count} of ${columnLabel}`;
		case "bottom": return `Bottom ${rule.count} of ${columnLabel}`;
		case "color_scale": return `Color scale on ${columnLabel}`;
		default: return columnLabel;
	}
}

// ruleSwatch is the colors that show what a rule does, for the list.
export function ruleSwatch(rule) {
	if (rule.condition === "color_scale") return { scale: scaleByValue.get(rule.scale).stops };
	const style = styleByValue.get(rule.style);
	return { fill: style.fill, text: style.text };
}

const rankKinds = { color_scale: "range", top: "top", bottom: "bottom" };

// rankRequests is what to ask Snowflake for the ranking rules among `rules`:
// [{ rule, request }], skipping columns `rankable` says it cannot read.
export function rankRequests(rules, rankable = () => true) {
	return rules.filter((rule) => rankKinds[rule.condition] && rankable(rule.column))
		.map((rule) => ({ rule, request: { column: rule.column, kind: rankKinds[rule.condition], ...(rule.count ? { count: rule.count } : {}) } }));
}

// withWholeTableRanks replaces the loaded rows' ranks with Snowflake's answers
// over every row, where it has one. The answers are compared with cells the
// way cells are compared with each other.
export function withWholeTableRanks(context, asked, answers, typeFor) {
	const ranked = new Map(context);
	asked.forEach(({ rule }, index) => {
		const answer = answers?.[index];
		if (!answer?.available) return;
		const type = typeFor(rule.column);
		const low = comparable(answer.low, type);
		const high = comparable(answer.high, type);
		if (rule.condition === "color_scale" && low !== null && high !== null) ranked.set(rule.id, { min: low, max: high });
		else if (rule.condition === "top" && low !== null) ranked.set(rule.id, { threshold: low });
		else if (rule.condition === "bottom" && high !== null) ranked.set(rule.id, { threshold: high });
	});
	return ranked;
}

// buildRuleContext works out what the ranking rules need from the loaded rows:
// the Nth value for top and bottom rules, and the range for color scales.
// `valuesFor(columnKey)` returns that column's loaded values; `typeFor` its type.
export function buildRuleContext(rules, valuesFor, typeFor) {
	const context = new Map();
	for (const rule of rules) {
		if (!["top", "bottom", "color_scale"].includes(rule.condition)) continue;
		const type = typeFor(rule.column);
		const numbers = (valuesFor(rule.column) || []).map((value) => comparable(value, type)).filter((value) => value !== null);
		if (!numbers.length) continue;
		numbers.sort((left, right) => left - right);
		if (rule.condition === "color_scale") context.set(rule.id, { min: numbers[0], max: numbers.at(-1) });
		else if (rule.condition === "top") context.set(rule.id, { threshold: numbers[Math.max(0, numbers.length - rule.count)] });
		else context.set(rule.id, { threshold: numbers[Math.min(numbers.length - 1, rule.count - 1)] });
	}
	return context;
}

function equalValues(left, right, type) {
	const a = comparable(left, type);
	const b = comparable(right, type);
	if (a !== null && b !== null) return a === b;
	return String(left).trim().toLowerCase() === String(right).trim().toLowerCase();
}

function matches(rule, value, type, context) {
	switch (rule.condition) {
		case "blank": return isBlank(value);
		case "not_blank": return !isBlank(value);
		case "text_contains": return !isBlank(value) && String(value).toLowerCase().includes(rule.value.toLowerCase());
		case "equal_to": return !isBlank(value) && equalValues(value, rule.value, type);
	}
	const cell = comparable(value, type);
	if (cell === null) return false;
	switch (rule.condition) {
		case "greater_than": return cell > comparable(rule.value, type);
		case "less_than": return cell < comparable(rule.value, type);
		case "between": {
			const low = comparable(rule.value, type);
			const high = comparable(rule.valueTo, type);
			return cell >= Math.min(low, high) && cell <= Math.max(low, high);
		}
		case "top": return context.has(rule.id) && cell >= context.get(rule.id).threshold;
		case "bottom": return context.has(rule.id) && cell <= context.get(rule.id).threshold;
		default: return false;
	}
}

function hex(color) {
	return [1, 3, 5].map((offset) => parseInt(color.slice(offset, offset + 2), 16));
}

// scaleColor blends the scale's stops at `position` from 0 to 1.
export function scaleColor(stops, position) {
	const clamped = Math.min(1, Math.max(0, Number.isFinite(position) ? position : 0));
	const span = clamped * (stops.length - 1);
	const index = Math.min(stops.length - 2, Math.floor(span));
	const [from, to] = [hex(stops[index]), hex(stops[index + 1])];
	const mix = span - index;
	return `#${from.map((channel, at) => Math.round(channel + (to[at] - channel) * mix).toString(16).padStart(2, "0")).join("")}`;
}

// cellStyle is the colors for one cell: the first matching highlight rule for
// its column, in list order; otherwise its column's first color scale; or null.
export function cellStyle(rules, context, column, value) {
	let scaleRule = null;
	for (const rule of rules) {
		if (rule.column !== column.key) continue;
		if (rule.condition === "color_scale") {
			scaleRule ||= rule;
			continue;
		}
		if (matches(rule, value, column.type, context)) {
			const style = styleByValue.get(rule.style);
			return { fill: style.fill, text: style.text };
		}
	}
	if (!scaleRule || !context.has(scaleRule.id)) return null;
	const cell = comparable(value, column.type);
	if (cell === null) return null;
	const { min, max } = context.get(scaleRule.id);
	return { fill: scaleColor(scaleByValue.get(scaleRule.scale).stops, max === min ? 0.5 : (cell - min) / (max - min)), text: "" };
}
