// The rules for calculated columns: validating a draft against the other
// columns, and what must be cleaned up when one is deleted. Pure functions; the
// dialog that uses them lives in calculated-columns.js. The formula engine is
// passed in so these can be tested without the page.
import { hasLeadingZero } from "./format.js";

// buildCalculatedColumn validates a draft and returns the column to save, with
// the compiled expression and the source columns it depends on. It throws an
// error with a message for the user if the draft cannot be saved.
//   draft:   { id, name, expression, type }
//   context: { sourceColumns, calculatedColumns } - the columns the draft can refer to
//   engine:  { createCalculatedColumn, compileCalculatedExpression, calculatedColumnMetadata }
export function buildCalculatedColumn(draft, { sourceColumns, calculatedColumns }, engine) {
	const candidate = engine.createCalculatedColumn(draft);
	const others = calculatedColumns.filter((column) => column.id !== draft.id);
	if (others.some((column) => column.name.toLocaleLowerCase() === candidate.name.toLocaleLowerCase())) {
		throw Object.assign(new Error(`A calculated column named “${candidate.name}” already exists`), { field: "name" });
	}
	const formulaColumns = [...sourceColumns, ...others.map(engine.calculatedColumnMetadata), engine.calculatedColumnMetadata(candidate)];
	const compiled = engine.compileCalculatedExpression(candidate.expression, formulaColumns);
	const dependencies = [...new Set(Object.values(compiled.references).map((binding) => binding.columnKey))];
	if (dependencies.includes(candidate.key)) throw new Error("A calculated column cannot reference itself");
	return { ...candidate, dependencies, compiledExpression: compiled.transformed, references: compiled.references };
}

// columnLayoutWithout is the layout with every trace of one column removed.
export function columnLayoutWithout(layout, key) {
	const widths = { ...layout.widths };
	delete widths[key];
	return {
		order: layout.order.filter((item) => item !== key),
		hidden: layout.hidden.filter((item) => item !== key),
		pinned: layout.pinned.filter((item) => item !== key),
		widths,
	};
}

// overlayKeysOfColumn lists the keys of a cell overlay (values, formulas, or
// formats) that belong to one column. Overlay keys are "row<US>column".
export function overlayKeysOfColumn(overlay, columnKey) {
	return Object.keys(overlay).filter((key) => key.endsWith(`\u001f${columnKey}`));
}

// calculatedColumnTexts are the dialog's wording for adding or editing a column.
export function calculatedColumnTexts(editing) {
	return {
		title: editing ? "Edit calculated column" : "Add calculated column",
		hint: editing ? "Changes apply to the full calculated column in Snowflake." : "Supported formulas run in Snowflake across the full dataset.",
	};
}

// The functions whose answer is a count or a position, a plain number whatever
// the columns they read.
const countingNames = String.raw`(?:COUNT|COUNTA|COUNTUNIQUE|COUNTBLANK|COUNTIF|COUNTIFS|ROWS|COLUMNS|LEN|ROW|COLUMN|RANK(?:\.EQ)?|NTILE|MATCH|XMATCH|FIND|SIGN|DAYS|NETWORKDAYS|YEAR|QUARTER|MONTH|DAY|WEEKDAY|WEEKNUM|ISOWEEKNUM|DATEDIF)`;
const countingFormula = new RegExp(String.raw`^\s*=?\s*(?:WITHIN\s*\(\s*)?${countingNames}\s*\(`, "i");

// inheritedCalculatedType is "currency" or "percent" when a formula's first
// [column] is one and the formula does not count, as a spreadsheet formula
// takes the format of the first cell it refers to: [Net sales]/[Transactions]
// is money. A share of one amount by another of the same kind, such as
// [Pay] / [Midpoint] or ([Actual] - [Target]) / [Target], is a ratio: a plain
// number. Otherwise "".
// A percent rank, or a column over its own total ([Pay] / SUM([Pay]), within a
// group or not, or a SUMIF of it on either side), is a share, shown as a percentage.
const percentRankFormula = /^\s*=?\s*(?:WITHIN\s*\(\s*)?PERCENTRANK(?:\.INC)?\s*\(/i;
const sumifOf = String.raw`SUMIF\s*\(\s*\[[^\]]+\]\s*,[^,()]*,\s*\[([^\]]+)\]\s*\)`;
const shareOfTotal = new RegExp(String.raw`(?:\[([^\]]+)\]|${sumifOf})\s*\/\s*\(?\s*(?:WITHIN\s*\(\s*)?(?:SUM\s*\(\s*\[([^\]]+)\]\s*\)|${sumifOf})`, "i");

// A lookup (XLOOKUP's results, INDEX's range) answers with the cells it
// returns, so it takes their format: a [column]'s type, or, through
// `rangeType(sheet, start, end)`, a blank sheet's cells.
const lookupFormula = /^\s*=?\s*(?:IFERROR\s*\(\s*)?(XLOOKUP|INDEX)\s*\(/i;
const sheetRange = /^(?:'((?:[^']|'')+)'|([A-Za-z_][A-Za-z0-9_.]*))!(\$?[A-Za-z]{1,3}\$?\d*):(\$?[A-Za-z]{1,3}\$?\d*)$/;

// topLevelArguments splits a call's arguments, from just after its "(", at the
// commas outside brackets.
function topLevelArguments(source, start) {
	const found = [];
	let depth = 0;
	let current = "";
	for (let index = start; index < source.length; index += 1) {
		const character = source[index];
		if ("([".includes(character)) depth += 1;
		else if (")]".includes(character) && depth-- === 0) break;
		if (character === "," && depth === 0) {
			found.push(current.trim());
			current = "";
		} else current += character;
	}
	found.push(current.trim());
	return found;
}

function lookupResultType(source, columns, rangeType) {
	const lookup = lookupFormula.exec(source);
	if (!lookup) return null;
	const returned = topLevelArguments(source, lookup.index + lookup[0].length)[lookup[1].toUpperCase() === "XLOOKUP" ? 2 : 0] || "";
	const column = /^\[([^\]]+)\]$/.exec(returned);
	if (column) {
		const wanted = column[1].trim().toLowerCase();
		const found = (columns || []).find((item) => String(item.label || "").toLowerCase() === wanted) || (columns || []).find((item) => String(item.key || "").toLowerCase() === wanted);
		return ["currency", "percent"].includes(found?.type) ? found.type : "";
	}
	const range = sheetRange.exec(returned);
	if (range && rangeType) return rangeType(range[1] !== undefined ? range[1].replaceAll("''", "'") : range[2], range[3], range[4]) || "";
	return "";
}

// withoutCounts is a formula with each call that gives a count or a position,
// wherever it is, as the plain number it is: NTILE([Pay], 4) + 1 is no money
// though it reads a column of it.
const countingCall = new RegExp(`(?<![A-Z0-9_.])(?:${countingNames}|PERCENTRANK(?:\\.INC)?)\\s*\\(`, "gi");
function withoutCounts(source) {
	let text = source;
	for (let match = countingCall.exec(text); match; match = countingCall.exec(text)) {
		let depth = 1;
		let end = countingCall.lastIndex;
		for (; end < text.length && depth; end += 1) depth += { "(": 1, ")": -1 }[text[end]] || 0;
		text = `${text.slice(0, match.index)}0${text.slice(end)}`;
		countingCall.lastIndex = match.index + 1;
	}
	// The test of an IF is not its answer: IF([Pay] > 1, RANK([Pay]), 0) is a rank.
	const chosen = /^\s*=?\s*IF\s*\(/i.exec(text);
	if (!chosen || text === source) return text;
	return `=${topLevelArguments(text, chosen[0].length).slice(1).join(" + ")}`;
}

export function inheritedCalculatedType(expression, columns, rangeType = null) {
	let source = String(expression || "").replace(/"[^"]*"/g, (text) => " ".repeat(text.length));
	if (percentRankFormula.test(source)) return "percent";
	const looked = lookupResultType(source, columns, rangeType);
	if (looked !== null) return looked;
	const share = shareOfTotal.exec(source);
	const [part, whole] = share ? [share[1] || share[2], share[3] || share[4]] : [];
	if (share && part.trim().toLowerCase() === whole.trim().toLowerCase()) return "percent";
	if (countingFormula.test(source)) return "";
	source = withoutCounts(source);
	const match = /\[([^\]]+)\]/.exec(source);
	if (!match) return "";
	const typeOf = (name) => {
		const wanted = name.trim().toLowerCase();
		const column = (columns || []).find((item) => String(item.label || "").toLowerCase() === wanted) || (columns || []).find((item) => String(item.key || "").toLowerCase() === wanted);
		return column?.type || "";
	};
	const type = typeOf(match[1]);
	if (!["currency", "percent"].includes(type)) return "";
	// What it is divided by: the first column after the first "/".
	const after = source.slice(match.index + match[0].length);
	const divisor = /\/\s*\(?\s*\[([^\]]+)\]/.exec(after);
	if (divisor && typeOf(divisor[1]) === type) return "";
	// Money over a worked-out amount of the same kind is a ratio, such as a
	// compa-ratio: an IF of midpoints, or an AVERAGE of pay. Over a count, a
	// plain number (=[Pay] / 12) or an amount of another kind it stays money.
	const worked = /^\s*\/\s*(?:\(\s*)*([A-Z][A-Z0-9.]*)\s*\(/i.exec(after);
	if (worked && !countingFormula.test(`=${worked[1]}(`)) {
		const start = after.indexOf("(", after.indexOf(worked[1]) + worked[1].length);
		let depth = 0;
		let end = start;
		for (; end < after.length; end += 1) {
			if (after[end] === "(") depth += 1;
			else if (after[end] === ")" && --depth === 0) break;
		}
		const inside = [...after.slice(start, end).matchAll(/\[([^\]]+)\]/g)].map((found) => typeOf(found[1]));
		const numbers = inside.filter((kind) => ["number", "currency", "percent"].includes(kind));
		if (numbers.length ? numbers.every((kind) => kind === type) : true) return "";
	}
	return type;
}

// guessedCalculatedType is the type a new column's results suggest, as a cell on
// General shows what its formula returns: Text when every result is text, Date
// when every result is a date, otherwise Number, or the currency or percent
// format `inherited` from the formula's first column. Blanks and errors are
// skipped; with nothing to go by it stays Number. `text` says the formula
// itself always gives text (TEXT, RIGHT, &): Text then, though it is made of
// digits, as is a value with a zero in front (03), which no number has.
export function guessedCalculatedType(values, inherited = "", text = false) {
	const seen = (values || []).filter((value) => value !== null && value !== undefined && value !== "" && !(typeof value === "string" && value.startsWith("#")));
	if (text) return "text";
	if (!seen.length) return inherited || "number";
	const isDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
	if (seen.every(isDate)) return "date";
	if (seen.some(hasLeadingZero)) return "text";
	if (seen.every((value) => typeof value === "string" && !isDate(value) && !Number.isFinite(Number(value)))) return "text";
	// A test such as [Net sales] > 1000 answers TRUE or FALSE, not money.
	if (seen.every((value) => typeof value === "boolean")) return "number";
	return inherited || "number";
}

// formulaPlaceholder is the Formula box's example, from the table's own number
// columns, never a restricted one: "e.g. =[Net sales] / [Transactions]".
export function formulaPlaceholder(columns, restricted = []) {
	const left = new Set(restricted);
	const numbers = (columns || []).filter((column) => !column.calculated && !left.has(column.key) && ["number", "currency", "percent"].includes(column.type)).sort((a, b) => (a.type === "percent") - (b.type === "percent")).map((column) => column.label || column.key);
	const [first, second] = numbers.length >= 2 ? numbers : ["Amount", "Quantity"];
	return `e.g. =[${first}] / [${second}]`;
}
