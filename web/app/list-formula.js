// A list formula is one that gives rows, not one value: UNIQUE, SORT, SORTBY,
// FILTER, TAKE and CHOOSECOLS over whole columns of another worksheet's table
// ('Orders'!C:C), on a blank sheet; so are the grouped summaries GROUPBY and
// PIVOTBY (list-group.js shapes their answers). This reads its text into what is asked of
// the table: columns, conditions, order and how many rows. It asks nothing
// itself (see list-spill.js), and never writes SQL. Pure functions.
import { tokenizeFormula } from "./globals.js";
import { sheetError } from "./sheet-errors.js";

// The most rows and columns a list shows, and the most conditions and further
// sort columns the server takes.
export const maximumListRows = 1000;
export const maximumListColumns = 20;
const maximumFilters = 24;
export const maximumListSorts = 4;

const listStart = /^\s*=\s*(UNIQUE|SORT|SORTBY|FILTER|TAKE|CHOOSECOLS|GROUPBY|PIVOTBY)\s*\(/i;

// A grouped summary is the whole formula, or its first rows.
const summaryStart = /^(?:TAKE\s*\(\s*)?(GROUPBY|PIVOTBY)\s*\(/i;

// The functions a summary may name, as the warehouse's aggregates.
export const summaryFunctions = { SUM: "sum", AVERAGE: "average", COUNT: "count", COUNTA: "count", MIN: "min", MAX: "max", MEDIAN: "median" };
export const maximumGroupFields = 4;
export const maximumSummaryValues = 8;

// The conditional totals, whose criterion may be many values.
const conditionalStart = /^\s*=\s*(SUMIFS|COUNTIFS|AVERAGEIFS|MAXIFS|MINIFS|SUMIF|COUNTIF|AVERAGEIF)\s*\(/i;

// isEachFormula says whether a formula is one conditional total whose criterion
// is a range, a list (A1#) or an array, as =SUMIFS(E:E, C:C, A2:A7): one figure
// for each value, which a blank sheet lists beside one another.
export function isEachFormula(expression) {
	const source = String(expression || "");
	if (!conditionalStart.test(source)) return false;
	const found = call(source.trim().replace(/^=\s*/, ""));
	if (!found) return false;
	const { name, args } = found;
	const criteria = !name.endsWith("S") ? args.slice(1, 2) : args.filter((_, at) => at > 0 && at % 2 === (name === "COUNTIFS" ? 1 : 0));
	return criteria.some(severalValued);
}

function severalValued(text) {
	if (/^\{.*[,;].*\}$/s.test(text) || /^\$?[A-Za-z]{1,3}\$?\d+#$/.test(text)) return true;
	let tokens;
	try {
		tokens = tokenizeFormula(text);
	} catch {
		return false;
	}
	const one = (first, last) => first.replaceAll("$", "").toUpperCase() === last.replaceAll("$", "").toUpperCase();
	if (tokens.length === 1) return tokens[0].type === "columns" || (tokens[0].type === "sheetrange" && !one(tokens[0].start, tokens[0].end));
	return tokens.length === 3 && tokens[0].type === "cell" && tokens[1].value === ":" && tokens[2].type === "cell" && !one(tokens[0].value, tokens[2].value);
}

// isListFormula says whether a formula's answer goes into several cells.
export const isListFormula = (expression) => listStart.test(String(expression || "")) || isEachFormula(expression);

// isSummaryFormula says whether a list is a grouped summary.
export const isSummaryFormula = (expression) => summaryStart.test(String(expression || "").trim().replace(/^=\s*/, ""));

const refuse = (summary, detail = "") => sheetError("#VALUE!", { summary, detail });
const example = "Such as =SORT(UNIQUE('Worksheet 1'!C:C)), with the column of a table on another worksheet.";

// topLevel calls `at(index, character)` for each character outside quotes and
// quoted sheet names, with how deep in brackets it is.
function topLevel(text, at) {
	let depth = 0;
	let quote = "";
	for (let index = 0; index < text.length; index += 1) {
		const character = text[index];
		if (quote) {
			if (character === quote) {
				if (text[index + 1] === quote) index += 1;
				else quote = "";
			}
			continue;
		}
		if (character === "\"" || character === "'") quote = character;
		else if (character === "(") at(index, character, depth++);
		else if (character === ")") at(index, character, --depth);
		else at(index, character, depth);
	}
}

// split cuts text at the top-level places `separator` returns the length of.
function split(text, separator) {
	const parts = [];
	let from = 0;
	topLevel(text, (index, character, depth) => {
		if (depth !== 0 || index < from) return;
		const length = separator(index, character);
		if (length) {
			parts.push({ text: text.slice(from, index).trim(), operator: text.slice(index, index + length) });
			from = index + length;
		}
	});
	parts.push({ text: text.slice(from).trim(), operator: "" });
	return parts;
}

// closing is where the bracket opened at `open` closes, or -1.
function closing(text, open) {
	let found = -1;
	const rest = text.slice(open);
	topLevel(rest, (index, character, depth) => { if (found < 0 && character === ")" && depth === 0) found = open + index; });
	return found;
}

// call is { name, args } when the whole text is one function call, or null.
function call(text) {
	const match = /^([A-Za-z][A-Za-z.]*)\s*\(/.exec(text);
	if (!match) return null;
	const open = match[0].length - 1;
	if (closing(text, open) !== text.length - 1) return null;
	const inside = text.slice(open + 1, -1);
	return { name: match[1].toUpperCase(), args: split(inside, (_, character) => (character === "," ? 1 : 0)).map((part) => part.text) };
}

// columnRange is { sheet, start, end } when the text is whole columns of
// another worksheet, or null.
function columnRange(text) {
	let tokens;
	try {
		tokens = tokenizeFormula(text);
	} catch {
		return null;
	}
	const [token] = tokens;
	if (tokens.length !== 1 || token.type !== "sheetrange" || /\d/.test(token.start) || /\d/.test(token.end)) return null;
	return { sheet: token.sheet, start: token.start, end: token.end };
}

const columnIndex = (letters) => [...letters].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0) - 1;
const columnLetters = (index) => (index >= 26 ? columnLetters(Math.floor(index / 26) - 1) : "") + String.fromCharCode(65 + (index % 26));

function lettersOf({ start, end }) {
	const [first, last] = [start, end].map(columnIndex).sort((left, right) => left - right);
	if (last - first >= maximumListColumns) throw refuse(`lists ${last - first + 1} columns, and a list shows ${maximumListColumns} at most.`);
	return Array.from({ length: last - first + 1 }, (_, at) => columnLetters(first + at));
}

// The operators of a condition, as the filters they are by kind of column.
const operators = {
	number: { "=": "equals", "<>": "not_equals", ">": "greater_than", ">=": "greater_than_or_equal", "<": "less_than", "<=": "less_than_or_equal" },
	date: { "=": "equals", "<>": "not_equals", ">": "after", ">=": "on_or_after", "<": "before", "<=": "on_or_before" },
	text: { "=": "equals", "<>": "not_equals" },
};

// filterFor is the filter a comparison of a column with a value is. The kind of
// the column says which; a column of unknown kind takes the value's.
function filterFor(column, operator, value, type) {
	const text = typeof value === "boolean" ? String(value).toUpperCase() : String(value ?? "");
	if (text === "" && (operator === "=" || operator === "<>")) return { column, operator: operator === "=" ? "is_blank" : "is_not_blank", value: "" };
	let kind = ["number", "currency", "percent"].includes(type) ? "number" : type === "date" ? "date" : type ? "text" : "";
	if (!kind) kind = typeof value === "number" ? "number" : /^\d{4}-\d\d-\d\d$/.test(text) ? "date" : "text";
	const found = operators[kind][operator];
	if (!found) throw refuse(`compares a text column with ${operator}, which only numbers and dates take.`, "Use = or <>, or a number or date column.");
	if (kind === "number" && !Number.isFinite(Number(text.trim() || "x"))) throw refuse(`compares a number column with "${text}", which is not a number.`);
	return { column, operator: found, value: text };
}

// conditions are the rows FILTER keeps, as groups of filters all of which must
// hold, each group holding when any of its filters does.
function conditions(text, read) {
	const source = text.trim();
	if (source.startsWith("(")) {
		// (a)*(b)+(c): a product is "and", a sum "or", and product binds first.
		const terms = split(source, (_, character) => (character === "*" || character === "+" ? 1 : 0));
		if (terms.length === 1) {
			if (closing(source, 0) === source.length - 1) return conditions(source.slice(1, -1), read);
		} else {
			const sum = [[]];
			for (const term of terms) {
				sum.at(-1).push(conditions(term.text, read));
				if (term.operator === "+") sum.push([]);
			}
			return sum.map((product) => product.flat()).reduce(either);
		}
	}
	// The one comparison outside brackets.
	const parts = split(source, (index, character) => {
		if (character === "<" && (source[index + 1] === ">" || source[index + 1] === "=")) return 2;
		if (character === ">" && source[index + 1] === "=") return 2;
		return "<>=".includes(character) ? 1 : 0;
	});
	if (parts.length !== 2) throw refuse("needs a condition such as 'Worksheet 1'!E:E>1000.", "Join conditions with * for both and + for either, each in brackets.");
	const [left, right] = parts;
	const range = columnRange(left.text);
	if (!range || range.start !== range.end) throw refuse("needs a whole column of the table on the left of each condition, such as 'Worksheet 1'!E:E>1000.");
	return [[read(range, left.operator, right.text)]];
}

// either is the groups of (a or b), each a group of a and a group of b joined.
function either(left, right) {
	const groups = left.flatMap((one) => right.map((other) => [...one, ...other]));
	if (groups.reduce((total, group) => total + group.length, 0) > maximumFilters) throw refuse(`has more conditions than the ${maximumFilters} a list takes.`);
	return groups;
}

// listSpan is the first list of several columns a list formula names ('Orders'!A:E),
// as { sheet, letters }, or null. Its columns are kept with the formula when it
// is written, so hiding one of them there does not drop it from the list.
export function listSpan(expression) {
	let tokens;
	try {
		tokens = tokenizeFormula(String(expression || "").replace(/^\s*=/, ""));
	} catch {
		return null;
	}
	const found = tokens.find((token) => token.type === "sheetrange" && token.start !== token.end && !/\d/.test(token.start) && !/\d/.test(token.end));
	return found ? { sheet: found.sheet, letters: lettersOf(found) } : null;
}

// listPlan reads a list formula into { sheet, columns, unique, groups, sorts,
// take, ifEmpty }. Columns are those `keyOf(sheet, letters)` gives; `span` are
// the columns kept of its list of several (listSpan). `scalar(text)` works out a
// value the formula writes, such as a cell of this sheet, and `typeOf(sheet,
// letters)` is the kind of a column when known.
export function listPlan(expression, { scalar, typeOf = () => "", keyOf = (sheetName, letters) => letters, span = null }) {
	const source = String(expression || "").trim().replace(/^=\s*/, "");
	let sheet = "";
	const onSheet = (range) => {
		if (sheet && range.sheet.toLowerCase() !== sheet.toLowerCase()) throw refuse("reads columns of two worksheets; a list comes from one table.");
		sheet ||= range.sheet;
		return range;
	};
	const read = (range, operator, text) => {
		onSheet(range);
		return filterFor(keyOf(range.sheet, range.start), operator, scalar(text), typeOf(range.sheet, range.start));
	};
	const whole = (text, what) => {
		const number = Number(scalar(text));
		if (!Number.isInteger(number)) throw refuse(`needs a whole number for ${what}.`);
		return number;
	};
	const order = (text) => {
		if (text === undefined || text === "") return "asc";
		const number = Number(scalar(text));
		if (number !== 1 && number !== -1) throw refuse("takes 1 (smallest first) or -1 (largest first) as the order.");
		return number === 1 ? "asc" : "desc";
	};

	// The whole columns of one summary argument: a range, or HSTACK of ranges.
	const fieldsOf = (text, what) => {
		const found = call(text);
		const parts = found?.name === "HSTACK" ? found.args : [text];
		return parts.flatMap((part) => {
			const range = columnRange(part);
			if (!range) throw refuse(`needs ${what} as whole columns of the table, such as 'Worksheet 1'!C:C, or HSTACK of several.`);
			onSheet(range);
			const kept = range.start !== range.end && span;
			return kept || lettersOf(range).map((letters) => keyOf(range.sheet, letters));
		});
	};
	// GROUPBY(row_fields, values, function, [field_headers], [total_depth],
	// [sort_order], [filter_array]) and PIVOTBY(row_fields, col_fields, values,
	// function, [field_headers], [row_total_depth], [row_sort_order],
	// [col_total_depth], [col_sort_order], [filter_array]).
	const summary = (name, args) => {
		const pivot = name === "PIVOTBY";
		const [least, most] = pivot ? [4, 10] : [3, 7];
		if (args.length < least || args.length > most) throw refuse(`gives ${name} ${args.length} arguments, and it takes ${least} to ${most}.`);
		const rows = fieldsOf(args[0], "the row fields");
		const columns = pivot ? fieldsOf(args[1], "the column field") : [];
		const values = fieldsOf(args[pivot ? 2 : 1], "the values");
		const asked = String(args[pivot ? 3 : 2]).trim().toUpperCase();
		const summarize = Object.hasOwn(summaryFunctions, asked) ? summaryFunctions[asked] : "";
		if (!summarize) throw refuse(`takes SUM, AVERAGE, COUNT, COUNTA, MIN, MAX or MEDIAN as ${name}'s function.`, "Write the name alone, as =GROUPBY('Worksheet 1'!C:C, 'Worksheet 1'!E:E, SUM).");
		if (rows.length > maximumGroupFields) throw refuse(`groups by more than ${maximumGroupFields} columns.`);
		if (pivot && columns.length !== 1) throw refuse("takes one column as PIVOTBY's column field.");
		if (pivot && values.length !== 1) throw refuse("takes one column of values in PIVOTBY.", "GROUPBY takes several.");
		if (values.length > maximumSummaryValues) throw refuse(`summarizes more than ${maximumSummaryValues} columns.`);
		if (new Set([...rows, ...columns]).size !== rows.length + columns.length) throw refuse("groups by one column twice.");
		if (new Set(values).size !== values.length) throw refuse("lists one column of values twice.");
		const option = (at, fallback, allowed, what) => {
			const text = args[at];
			if (text === undefined || text === "") return fallback;
			const number = Number(scalar(text));
			if (!allowed.includes(number)) throw refuse(what);
			return number;
		};
		const depth = (at) => option(at, 1, [-1, 0, 1], "takes 0 (no totals), 1 (a total at the end) or -1 (a total at the start) as the total depth; subtotals are in a pivot of the table.");
		const sortBy = (at, allowed) => {
			const text = args[at];
			if (text === undefined || text === "") return 1;
			const number = Number(scalar(text));
			if (!Number.isInteger(number) || !allowed(Math.abs(number))) throw refuse(pivot ? "sorts PIVOTBY by 1 (the first label) or, for rows, the column after the row fields (the row total); a minus sorts the other way." : "sorts GROUPBY by 1 (the first row field) or a values column, counted from the row fields; a minus sorts the other way.");
			return number;
		};
		const headers = option(pivot ? 4 : 3, 0, [0, 1, 2, 3], "takes 0 to 3 as field_headers.");
		const filterAt = pivot ? 9 : 6;
		const groups = args[filterAt] === undefined || args[filterAt] === "" ? [] : conditions(args[filterAt], read);
		const group = {
			rows, columns, values, function: summarize, counted: asked,
			headers: headers >= 2,
			rowTotals: depth(pivot ? 5 : 4),
			rowSort: sortBy(pivot ? 6 : 5, (at) => at === 1 || (pivot ? at === rows.length + 1 : at > rows.length && at <= rows.length + values.length)),
			columnTotals: pivot ? depth(7) : 0,
			columnSort: pivot ? sortBy(8, (at) => at === 1) : 1,
		};
		return { columns: [...rows, ...columns, ...values], unique: false, groups, sorts: [], take: null, ifEmpty: undefined, group };
	};

	const walk = (text) => {
		const range = columnRange(text);
		if (range) {
			onSheet(range);
			const kept = range.start !== range.end && span;
			return { columns: kept || lettersOf(range).map((letters) => keyOf(range.sheet, letters)), unique: false, groups: [], sorts: [], take: null, ifEmpty: undefined };
		}
		const found = call(text);
		if (found && (found.name === "GROUPBY" || found.name === "PIVOTBY")) return summary(found.name, found.args);
		if (!found || !["UNIQUE", "SORT", "SORTBY", "FILTER", "TAKE", "CHOOSECOLS"].includes(found.name)) {
			throw refuse("needs the list function to be the whole formula, over whole columns of a table's worksheet.", example);
		}
		const { name, args } = found;
		const count = (least, most) => {
			if (args.length < least || args.length > most) throw refuse(`gives ${name} ${args.length} arguments, and it takes ${least === most ? least : `${least} to ${most}`}.`);
		};
		if (name === "UNIQUE") {
			count(1, 1);
			const list = walk(args[0]);
			if (list.unique || list.take !== null) throw refuse("takes UNIQUE of a list already made unique or cut short.");
			return { ...list, unique: true };
		}
		if (name === "SORT") {
			count(1, 3);
			const list = walk(args[0]);
			if (list.take !== null) throw refuse("sorts a list already cut by TAKE; sort first: TAKE(SORT(...), 10).");
			const at = args[1] === undefined || args[1] === "" ? 1 : whole(args[1], "the column to sort by");
			if (at < 1 || at > list.columns.length) throw refuse(`sorts by column ${at} of a list of ${list.columns.length}.`);
			return { ...list, sorts: [{ column: list.columns[at - 1], direction: order(args[2]) }, ...list.sorts] };
		}
		if (name === "SORTBY") {
			if (args.length < 2) throw refuse("gives SORTBY no column to sort by.");
			const list = walk(args[0]);
			if (list.take !== null) throw refuse("sorts a list already cut by TAKE; sort first.");
			const sorts = [];
			for (let at = 1; at < args.length; at += 2) {
				const by = columnRange(args[at]);
				if (!by || by.start !== by.end) throw refuse("sorts by one whole column of the table at a time, such as 'Worksheet 1'!E:E.");
				onSheet(by);
				sorts.push({ column: keyOf(by.sheet, by.start), direction: order(args[at + 1]) });
			}
			return { ...list, sorts: [...sorts, ...list.sorts] };
		}
		if (name === "FILTER") {
			count(2, 3);
			const list = walk(args[0]);
			if (list.unique || list.sorts.length || list.take !== null || list.groups.length) throw refuse("filters a list that is already made unique, sorted, filtered or cut; put FILTER inside: SORT(UNIQUE(FILTER(...))).");
			const groups = conditions(args[1], read);
			return { ...list, groups, ifEmpty: args.length === 3 ? scalar(args[2]) : undefined };
		}
		if (name === "TAKE") {
			count(2, 2);
			const list = walk(args[0]);
			const rows = whole(args[1], "how many rows");
			if (rows < 1) throw refuse("takes the first rows only, so the number is 1 or more.", "For the largest first, use SORT with -1 and then TAKE.");
			return { ...list, take: list.take === null ? rows : Math.min(rows, list.take) };
		}
		count(2, maximumListColumns + 1);
		const list = walk(args[0]);
		if (list.unique || list.take !== null) throw refuse("chooses columns of a list already made unique or cut; choose them first.");
		const columns = args.slice(1).map((arg) => {
			const number = whole(arg, "a column to choose");
			const column = list.columns[number < 0 ? list.columns.length + number : number - 1];
			if (!column) throw refuse(`chooses column ${number} of a list of ${list.columns.length}.`);
			return column;
		});
		return { ...list, columns };
	};

	const plan = walk(source);
	if (plan.group) {
		if (!summaryStart.test(source)) throw refuse("takes a GROUPBY or PIVOTBY by itself, or its first rows with TAKE.", "Order it with its sort_order and narrow it with its filter_array.");
		return { ...plan, sheet };
	}
	if (new Set(plan.columns).size !== plan.columns.length) throw refuse("lists one column twice.");
	const sorts = [];
	for (const sort of plan.sorts) if (!sorts.some((each) => each.column === sort.column)) sorts.push(sort);
	// Unique rows come in no order of their own: by each column, the first first.
	if (plan.unique) {
		if (sorts.some((sort) => !plan.columns.includes(sort.column))) throw refuse("sorts unique rows by a column that is not in the list.");
		for (const column of plan.columns) if (sorts.length < maximumListSorts && !sorts.some((each) => each.column === column)) sorts.push({ column, direction: "asc" });
	}
	if (sorts.length > maximumListSorts) throw refuse(`sorts by more than ${maximumListSorts} columns.`);
	return { ...plan, sorts, sheet };
}
