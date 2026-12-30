// How much of a restricted column a formula over it shows: its own values
// (=[Pay]*1), figures they can be worked back from (=[Pay]*2), its own values
// in some rows (=ROUND([Pay],-3) where pay is round already), or only a result
// such as a rank or a band. Told in two ways, of which the more open counts:
// by working the formula out over a few made-up values of the column and
// looking at what comes back, and by following the column through the formula,
// where only what is known to lose the value counts as losing it. It words a
// warning; it is not a guarantee.
import { compileCalculatedExpression, evaluateCalculatedExpression, functionAliases, tokenizeFormula } from "./globals.js";

// Whole-column functions answer with one figure for the column or a place in
// it, never the row's own value, so they stand as a constant here.
const wholeCall = /\b(?:RANK(?:\.EQ)?|PERCENTRANK(?:\.INC)?|PERCENTILE(?:\.INC)?|QUARTILE(?:\.INC)?|NTILE|MEDIAN|SUMIF|COUNTIFS|COUNTIF|AVERAGEIF|SUM|AVERAGE|COUNT|WITHIN)\s*\(/i;
const constant = "7.3";

// Values alike to a point, so rounding, a year or a first letter tells some
// of them no longer apart.
const samples = {
	number: [3.7, 1234.51, 1234.52, 98765.25, 500000000.5, -42.25],
	date: ["2021-03-04", "2021-03-05", "2021-11-28", "2024-02-29", "1999-12-31"],
	text: ["Alder one", "Alder two", "birch", "Cedar 9", "Maple Street"],
};
const kindOf = (type) => (type === "date" ? "date" : ["text", "status", "general"].includes(type) ? "text" : "number");
const steady = { number: 7.3, date: "2020-06-15", text: "steady" };

// withoutWholeCalls puts a constant in place of each whole-column call,
// brackets and all, leaving quoted text alone. Null when brackets do not match.
function withoutWholeCalls(formula) {
	let rest = formula;
	for (let guard = 0; guard < 100; guard += 1) {
		const blanked = rest.replace(/"(?:[^"]|"")*"/g, (text) => "_".repeat(text.length));
		const match = blanked.match(wholeCall);
		if (!match) return rest;
		let depth = 0;
		let end = match.index + match[0].length - 1;
		for (; end < blanked.length; end += 1) {
			if (blanked[end] === "(") depth += 1;
			else if (blanked[end] === ")" && (depth -= 1) === 0) break;
		}
		if (end >= blanked.length) return null;
		rest = rest.slice(0, match.index) + constant + rest.slice(end + 1);
	}
	return null;
}

// The levels, from the least shown to the most: "some" is its own values, in
// the rows where the formula leaves them as they are.
const levels = ["none", "result", "some", "near", "own"];
const most = (all) => levels[Math.max(0, ...all.map((level) => levels.indexOf(level)))];

const sameValue = (input, output) => (typeof input === "number"
	? output !== "" && output !== null && typeof output !== "boolean" && Math.abs(Number(String(output).replace(/[$,]/g, "")) - input) < 1e-6
	: typeof output === "string" && output.toLowerCase().includes(input.toLowerCase()));

// Functions whose answer never holds the value they are given: yes or no, a
// sign, a count, or a place in an order.
const losesValue = new Set(["AND", "OR", "NOT", "ISBLANK", "ISNUMBER", "CONTAINS", "REGEXMATCH", "SIGN", "COUNT", "COUNTIF", "COUNTIFS", "RANK", "PERCENTRANK", "NTILE"]);
// One figure for the whole column, or, inside WITHIN, for a group that may be
// one row, whose figure is then that row's own value.
const totals = new Set(["SUM", "AVERAGE", "MEDIAN", "PERCENTILE", "QUARTILE"]);
// Parts of a date, which do not give a date back. Of a number or a text they
// may be of a date made from it: =YEAR(DATE([Pay],1,1)).
const dateParts = new Set(["YEAR", "MONTH", "DAY", "QUARTER", "WEEKDAY", "WEEKNUM", "ISOWEEKNUM"]);
const comparisons = new Set(["=", "<>", "<", "<=", ">", ">="]);
const isPunctuation = (token, value) => token?.type === "punctuation" && token.value === value;

// closingAt is where the bracket opened at `open` closes.
function closingAt(tokens, open) {
	let depth = 0;
	for (let index = open; index < tokens.length; index += 1) {
		if (isPunctuation(tokens[index], "(")) depth += 1;
		else if (isPunctuation(tokens[index], ")") && (depth -= 1) === 0) return index;
	}
	return tokens.length;
}

// splitAt splits tokens at those outside any bracket that `at` picks.
function splitAt(tokens, at) {
	const parts = [[]];
	let depth = 0;
	for (const token of tokens) {
		if (isPunctuation(token, "(")) depth += 1;
		else if (isPunctuation(token, ")")) depth -= 1;
		if (depth === 0 && at(token)) parts.push([]);
		else parts.at(-1).push(token);
	}
	return parts;
}

// carries says whether the value of the cell `reference` can come through
// `tokens` as it is, for some value of it and of the other columns. A function
// not known to lose the value is taken to pass it on. `names` are LET's.
function carries(tokens, reference, type, { names = new Map(), within = false } = {}) {
	if (splitAt(tokens, (token) => token.type === "operator" && comparisons.has(token.value)).length > 1) return false;
	const through = (part, more = {}) => carries(part, reference, type, { names, within, ...more });
	for (let index = 0; index < tokens.length; index += 1) {
		const token = tokens[index];
		if (token.type === "cell" && token.value === reference) return true;
		if (isPunctuation(token, "(")) {
			const end = closingAt(tokens, index);
			if (through(tokens.slice(index + 1, end))) return true;
			index = end;
		}
		if (token.type !== "identifier") continue;
		const typed = token.value.toUpperCase();
		if (!isPunctuation(tokens[index + 1], "(")) {
			if (names.get(typed)) return true;
			continue;
		}
		const end = closingAt(tokens, index + 1);
		const args = splitAt(tokens.slice(index + 2, end), (each) => isPunctuation(each, ","));
		if (callCarries(functionAliases[typed] || typed, args, through, { names, within, type })) return true;
		index = end;
	}
	return false;
}

function callCarries(name, args, through, { names, within, type }) {
	if (losesValue.has(name)) return false;
	if (dateParts.has(name) && type === "date") return false;
	// A length says nothing of a value, unless a text was made that long.
	if (name === "LEN" && args.length === 1 && args[0].length === 1) return false;
	if (totals.has(name)) return within && args.some((arg) => through(arg));
	if (name === "WITHIN") return through(args[0] || [], { within: true });
	// Which answer is picked by the first argument shows a band, not the value.
	if (name === "IF" || name === "CHOOSE") return args.slice(1).some((arg) => through(arg));
	if (name === "IFS") return args.some((arg, index) => index % 2 === 1 && through(arg));
	if (name === "SWITCH") return args.some((arg, index) => index > 1 && (index % 2 === 0 || index === args.length - 1) && through(arg));
	if (name === "LET") {
		const known = new Map(names);
		for (let index = 0; index + 1 < args.length; index += 2) known.set(String(args[index][0]?.value).toUpperCase(), through(args[index + 1], { names: known }));
		return through(args.at(-1), { names: known });
	}
	return args.some((arg) => through(arg));
}

function canCarry(compiled, key) {
	const [reference, binding] = Object.entries(compiled.references).find(([, each]) => each.columnKey === key);
	try {
		return carries(tokenizeFormula(compiled.transformed.replace(/^\s*=/, "")), reference, kindOf(binding.type));
	} catch {
		return true;
	}
}

// throughReference is how much `expression` shows of the column `key` by its
// answers for a few values of it: "own", "near" or "result".
function throughReference(compiled, expression, key) {
	const type = kindOf(Object.values(compiled.references).find((binding) => binding.columnKey === key)?.type);
	const outputs = samples[type].map((sample) => evaluateCalculatedExpression({ expression, transformed: expression, references: compiled.references }, (column) => {
		if (column === key) return sample;
		return steady[kindOf(Object.values(compiled.references).find((binding) => binding.columnKey === column)?.type)];
	}, () => [""]));
	const valid = outputs.map((output, index) => ({ input: samples[type][index], output })).filter(({ output }) => !(typeof output === "string" && output.startsWith("#")));
	if (valid.some(({ input, output }) => sameValue(input, output))) return "own";
	const told = new Set(valid.map(({ output }) => String(output)));
	return valid.length > 1 && told.size === valid.length ? "near" : "result";
}

const maximumLength = 10_000;

// writtenOut is a formula with each calculated column it reads written out in
// its place, so one that puts a value together again from several of them (a
// date from its year, month and day) is seen whole. A restricted column stays
// as it is. Null when it cannot be: a circle, or too long.
function writtenOut(formula, columns, byKey, restricted, inside = new Set()) {
	const names = new Map();
	for (const column of columns) for (const name of [column.key, column.label]) {
		const plain = String(name || "").trim().toLocaleLowerCase();
		if (plain && !names.has(plain)) names.set(plain, column.key);
	}
	let known = true;
	const text = String(formula).replace(/"(?:[^"]|"")*"|\[([^\]]*)\]/g, (match, name) => {
		if (name === undefined || !known) return match;
		const key = names.get(name.trim().toLocaleLowerCase());
		const column = byKey.get(key);
		if (!column || restricted.has(key)) return match;
		const inner = inside.has(key) ? null : writtenOut(column.expression, columns, byKey, restricted, new Set([...inside, key]));
		if (inner === null) known = false;
		return `(${String(inner).trim().replace(/^=/, "")})`;
	});
	return known && text.length <= maximumLength ? text : null;
}

// restrictedExposure is the most a formula shows of any restricted column it
// reads, directly or through the sheet's calculated columns: "none" when it
// reads none, "some" when what it does cannot be told.
export function restrictedExposure(expression, columns, calculatedColumns, restricted) {
	const byKey = new Map((calculatedColumns || []).map((column) => [column.key, column]));
	const whole = writtenOut(expression, columns, byKey, restricted);
	if (whole === null) return "some";
	let compiled;
	try {
		compiled = compileCalculatedExpression(whole, columns);
	} catch {
		return "some";
	}
	const plain = withoutWholeCalls(compiled.transformed);
	return most([...new Set(Object.values(compiled.references).map((binding) => binding.columnKey))].filter((key) => restricted.has(key))
		.map((key) => most([canCarry(compiled, key) ? "some" : "result", plain === null ? "some" : throughReference(compiled, plain, key)])));
}
