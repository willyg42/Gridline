// Conditional formatting rules: what a rule may hold, how it reads, and which
// colors a cell gets. Rules belong to a worksheet and are saved with it; they
// color only the cells already loaded, so "top 10" and color scales rank the
// rows on screen, never the whole table. Pure functions; no DOM, no state.

export const maximumRules = 20;

// The conditions that compare a cell with a number or date.
const comparisons = ["greater_than", "greater_than_or_equal", "less_than", "less_than_or_equal", "between"];

// Highlight conditions compare one cell with the rule's value(s).
export const conditions = [
	{ value: "greater_than", label: "Greater than", inputs: 1 },
	{ value: "greater_than_or_equal", label: "Greater than or equal to", inputs: 1 },
	{ value: "less_than", label: "Less than", inputs: 1 },
	{ value: "less_than_or_equal", label: "Less than or equal to", inputs: 1 },
	{ value: "between", label: "Between", inputs: 2 },
	{ value: "equal_to", label: "Equal to", inputs: 1 },
	{ value: "not_equal_to", label: "Not equal to", inputs: 1 },
	{ value: "text_contains", label: "Text contains", inputs: 1 },
	{ value: "blank", label: "Is blank", inputs: 0 },
	{ value: "not_blank", label: "Is not blank", inputs: 0 },
	{ value: "top", label: "Top N values", inputs: "count" },
	{ value: "bottom", label: "Bottom N values", inputs: "count" },
	// A formula over the row's columns, such as =[On hand] < [Reorder point]:
	// the cell, or with wholeRow every cell of its row, is formatted when true.
	{ value: "formula", label: "Formula is true", inputs: "formula" },
	{ value: "color_scale", label: "Color scale", inputs: "scale" },
	{ value: "data_bar", label: "Data bar", inputs: "bar" },
	{ value: "icon_set", label: "Icon set", inputs: "icons" },
];

// Data bars: a bar in the cell, as long as the value is large. Bars start at
// zero, so with negative values the axis sits inside the cell and negative
// bars, in red, grow the other way.
export const barColors = [
	{ value: "blue", label: "Blue", color: "rgba(99, 142, 198, 0.55)" },
	{ value: "green", label: "Green", color: "rgba(99, 190, 123, 0.55)" },
	{ value: "red", label: "Red", color: "rgba(248, 105, 107, 0.55)" },
	{ value: "orange", label: "Orange", color: "rgba(255, 182, 40, 0.6)" },
	{ value: "purple", label: "Purple", color: "rgba(150, 110, 200, 0.5)" },
];
export const negativeBarColor = "rgba(230, 80, 80, 0.55)";

// Icon sets: one of three icons by where the value falls between the lowest
// and highest value: the top third (67% of the way up and above), the middle,
// or the bottom third. Every set's icons differ in shape as well as color, and
// each color is a theme variable, lighter on a dark page.
const tone = (name) => `var(--cf-icon-${name})`;
export const iconSets = [
	{ value: "arrows", label: "Arrows (up, side, down)", icons: [{ glyph: "▲", color: tone("good"), name: "Up arrow" }, { glyph: "▶", color: tone("middle"), name: "Side arrow" }, { glyph: "▼", color: tone("bad"), name: "Down arrow" }] },
	{ value: "shapes", label: "Shapes (circle, triangle, diamond)", icons: [{ glyph: "●", color: tone("good"), name: "Green circle", scale: 1.4 }, { glyph: "▲", color: tone("middle"), name: "Amber triangle" }, { glyph: "◆", color: tone("bad"), name: "Red diamond" }] },
	{ value: "symbols", label: "Symbols (check, mark, cross)", icons: [{ glyph: "✔", color: tone("good"), name: "Check" }, { glyph: "!", color: tone("middle"), name: "Exclamation mark" }, { glyph: "✖", color: tone("bad"), name: "Cross" }] },
	{ value: "circles", label: "Circles (full, half, empty)", icons: [{ glyph: "●", color: tone("neutral"), name: "Full circle", scale: 1.4 }, { glyph: "◐", color: tone("neutral"), name: "Half circle" }, { glyph: "○", color: tone("neutral"), name: "Empty circle" }] },
];
export const iconBands = ["high", "middle", "low"];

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
const barByValue = new Map(barColors.map((bar) => [bar.value, bar]));
const iconSetByValue = new Map(iconSets.map((set) => [set.value, set]));
// The rules that need the lowest and highest value of their column.
const rangeConditions = ["color_scale", "data_bar", "icon_set"];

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
	if (condition.inputs === "bar") {
		rule.bar = barByValue.has(input.bar) ? input.bar : barColors[0].value;
		return rule;
	}
	if (condition.inputs === "icons") {
		rule.icons = iconSetByValue.has(input.icons) ? input.icons : iconSets[0].value;
		if (input.reverse === true) rule.reverse = true;
		return rule;
	}
	if (!styleByValue.has(input.style)) return null;
	rule.style = input.style;
	if (condition.inputs === "formula") {
		const formula = String(input.formula ?? input.value ?? "").trim();
		if (!formula.startsWith("=") || formula.length < 2 || formula.length > 500) return null;
		rule.formula = formula;
		if (input.wholeRow === true) rule.wholeRow = true;
		return rule;
	}
	if (condition.inputs === "count") {
		const count = Math.floor(Number(input.count));
		if (!Number.isFinite(count) || count < 1 || count > 1000) return null;
		rule.count = count;
		return rule;
	}
	if (condition.inputs >= 1) {
		const value = String(input.value ?? "").trim();
		if (!value || value.length > 200) return null;
		if (comparisons.includes(condition.value) && comparable(value, columnType) === null) return null;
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
		case "greater_than_or_equal": return `${columnLabel} at least ${rule.value}`;
		case "less_than": return `${columnLabel} less than ${rule.value}`;
		case "less_than_or_equal": return `${columnLabel} at most ${rule.value}`;
		case "not_equal_to": return `${columnLabel} not equal to ${rule.value}`;
		case "between": return `${columnLabel} between ${rule.value} and ${rule.valueTo}`;
		case "equal_to": return `${columnLabel} equal to ${rule.value}`;
		case "text_contains": return `${columnLabel} contains "${rule.value}"`;
		case "blank": return `${columnLabel} is blank`;
		case "not_blank": return `${columnLabel} is not blank`;
		case "formula": return `${rule.formula} ${rule.wholeRow ? "· whole row" : `· ${columnLabel}`}`;
		case "top": return `Top ${rule.count} of ${columnLabel}`;
		case "bottom": return `Bottom ${rule.count} of ${columnLabel}`;
		case "color_scale": return `Color scale on ${columnLabel}`;
		case "data_bar": return `Data bars on ${columnLabel}`;
		case "icon_set": return `${iconSetByValue.get(rule.icons)?.label.replace(/ \(.*\)$/, "") || "Icons"} on ${columnLabel}${rule.reverse ? ", reversed" : ""}`;
		default: return columnLabel;
	}
}

// fileRules are the rules as an export is sent them, for the file to carry
// what it can and name the rest. A rule's formula is never sent, nor what a
// rule on a column the file leaves out compares with. `columns` are the keys
// of a view's columns in the file; `measureOf(key)`, for a pivot, is a value's
// place among those the file writes, -1 for one not written as it is shown,
// and `labelOf(key)` its name.
export function fileRules(rules, { columns = [], measureOf = null, labelOf = (key) => key } = {}) {
	return rules.map((rule) => {
		const measure = measureOf ? measureOf(rule.column) : -1;
		const where = !measureOf ? { column: rule.column } : measure >= 0 ? { measure, column: labelOf(rule.column).slice(0, 200) } : { column: labelOf(rule.column).slice(0, 200) };
		if (rule.condition === "formula" || (measureOf ? measure < 0 : !columns.includes(rule.column))) return { ...where, condition: rule.condition };
		const { id, column, formula, wholeRow, ...rest } = rule;
		void [id, column, formula, wholeRow];
		return { ...where, ...rest };
	});
}

// fileRulesNote is what the schedule form says of a sheet's rules (as
// fileRules gives them) in a file of `format`; "" with no rules.
export function fileRulesNote(rules, format) {
	if (!rules?.length) return "";
	if (format !== "xlsx") return "Its conditional formatting is only in an Excel file.";
	const formulas = rules.filter((rule) => rule.condition === "formula").length;
	if (formulas === rules.length) return "Its conditional formatting uses formulas, which the file does not carry; its Provenance sheet says so.";
	return `Its conditional formatting is in the file as rules of the sheet.${formulas ? ` ${formulas === 1 ? "The formula rule is" : "The formula rules are"} left out; its Provenance sheet says so.` : ""}`;
}

// ruleSwatch is the colors that show what a rule does, for the list.
export function ruleSwatch(rule) {
	if (rule.condition === "color_scale") return { scale: scaleByValue.get(rule.scale).stops };
	if (rule.condition === "data_bar") return { bar: barByValue.get(rule.bar).color };
	if (rule.condition === "icon_set") return { icons: orderedIcons(rule) };
	const style = styleByValue.get(rule.style);
	return { fill: style.fill, text: style.text };
}

const rankKinds = { color_scale: "range", data_bar: "range", icon_set: "range", top: "top", bottom: "bottom" };

// orderedIcons is the rule's icons from the high band to the low one.
function orderedIcons(rule) {
	const icons = iconSetByValue.get(rule.icons)?.icons || iconSets[0].icons;
	return rule.reverse ? [...icons].reverse() : icons;
}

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
		if (rangeConditions.includes(rule.condition) && low !== null && high !== null) ranked.set(rule.id, { min: low, max: high });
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
		if (!["top", "bottom", ...rangeConditions].includes(rule.condition)) continue;
		const type = typeFor(rule.column);
		const numbers = (valuesFor(rule.column) || []).map((value) => comparable(value, type)).filter((value) => value !== null);
		if (!numbers.length) continue;
		numbers.sort((left, right) => left - right);
		if (rangeConditions.includes(rule.condition)) context.set(rule.id, { min: numbers[0], max: numbers.at(-1) });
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

function matches(rule, value, type, context, row) {
	switch (rule.condition) {
		// Worked out over the whole row by the page's evaluator, when it has one.
		case "formula": return Number.isInteger(row) && context.formulaMatch?.(rule, row) === true;
		case "blank": return isBlank(value);
		case "not_blank": return !isBlank(value);
		case "text_contains": return !isBlank(value) && String(value).toLowerCase().includes(rule.value.toLowerCase());
		case "equal_to": return !isBlank(value) && equalValues(value, rule.value, type);
		case "not_equal_to": return !isBlank(value) && !equalValues(value, rule.value, type);
	}
	const cell = comparable(value, type);
	if (cell === null) return false;
	switch (rule.condition) {
		case "greater_than": return cell > comparable(rule.value, type);
		case "greater_than_or_equal": return cell >= comparable(rule.value, type);
		case "less_than": return cell < comparable(rule.value, type);
		case "less_than_or_equal": return cell <= comparable(rule.value, type);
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

// dataBar is where a value's bar sits in its cell, as fractions of the cell's
// width: { start, width, negative }. Bars are measured from zero: the scale runs
// from the lower of 0 and the lowest value to the higher of 0 and the highest.
export function dataBar(value, min, max) {
	const low = Math.min(0, min);
	const high = Math.max(0, max);
	const span = high - low;
	if (!(span > 0)) return null;
	const axis = low === 0 ? 0 : -low / span;
	const length = Math.min(1, Math.abs(value) / span);
	return value < 0 ? { start: Math.max(0, axis - length), width: Math.min(length, axis), negative: true, axis } : { start: axis, width: Math.min(length, 1 - axis), negative: false, axis };
}

// iconBand is "high", "middle" or "low": where a value falls between the
// lowest and highest, at 67% and 33% of the way up. A value exactly on a
// threshold, allowing for rounding, takes the higher band; when every value is
// the same, each is at the top.
export function iconBand(value, min, max) {
	if (max === min) return "high";
	const span = max - min;
	const slack = Math.abs(span) * 1e-9;
	return value >= min + 0.67 * span - slack ? "high" : value >= min + 0.33 * span - slack ? "middle" : "low";
}

// Data bars and icon sets are for numbers.
export const measurableTypes = ["number", "currency", "percent"];

// cellStyle is how one cell is formatted: the fill and text of the first
// matching highlight rule for its column, in list order, or otherwise of its
// column's first color scale; and its column's first data bar and first icon
// set, which show with a fill. Null when nothing applies.
export function cellStyle(rules, context, column, value, row = null) {
	let scaleRule = null;
	let barRule = null;
	let iconRule = null;
	let style = null;
	let matched = null;
	for (const rule of rules) {
		// A whole-row formula rule formats every cell of its row.
		if (rule.column !== column.key && !(rule.condition === "formula" && rule.wholeRow)) continue;
		if (rule.condition === "color_scale") scaleRule ||= rule;
		else if (rule.condition === "data_bar") barRule ||= rule;
		else if (rule.condition === "icon_set") iconRule ||= rule;
		else if (!style && matches(rule, value, column.type, context, row)) {
			const chosen = styleByValue.get(rule.style);
			style = { fill: chosen.fill, text: chosen.text };
			matched = rule;
		}
	}
	const cell = comparable(value, column.type);
	const range = (rule) => (rule && cell !== null && context.has(rule.id) ? context.get(rule.id) : null);
	if (!measurableTypes.includes(column.type)) barRule = iconRule = null;
	const scaleRange = range(scaleRule);
	if (!style && scaleRange) {
		const { min, max } = scaleRange;
		style = { fill: scaleColor(scaleByValue.get(scaleRule.scale).stops, max === min ? 0.5 : (cell - min) / (max - min)), text: "" };
	}
	const barRange = range(barRule);
	const bar = barRange ? dataBar(cell, barRange.min, barRange.max) : null;
	if (bar) style = { fill: "", text: "", ...style, bar: { ...bar, color: bar.negative ? negativeBarColor : barByValue.get(barRule.bar).color } };
	const iconRange = range(iconRule);
	if (iconRange) {
		const band = iconBand(cell, iconRange.min, iconRange.max);
		style = { fill: "", text: "", ...style, icon: { ...orderedIcons(iconRule)[iconBands.indexOf(band)], band } };
	}
	// The highlight rule goes with the style, so the cell can say why it is
	// marked. It is not enumerable, so a style still compares as its colours.
	if (style && matched) Object.defineProperty(style, "rule", { value: matched });
	return style;
}

// formulaTruth says whether a formula rule's answer formats the cell: TRUE, or
// a number other than zero, as a spreadsheet's formula rule reads it. Errors,
// blanks, text and FALSE leave it plain.
export function formulaTruth(result) {
	if (result === true) return true;
	if (typeof result === "number") return Number.isFinite(result) && result !== 0;
	return typeof result === "string" && result.trim().toUpperCase() === "TRUE";
}
