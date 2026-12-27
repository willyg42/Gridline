// How much of a restricted column a formula over it shows: its own values
// (=[Pay]*1), figures they can be worked back from (=[Pay]*2), or only a
// result such as a rank or a band. Told by working the formula out over a few
// made-up values of the column and looking at what comes back, so it holds for
// any way of writing it. It words a warning; it is not a guarantee.
import { compileCalculatedExpression, evaluateCalculatedExpression } from "./globals.js";

// Whole-column functions answer with one figure for the column or a place in
// it, never the row's own value, so they stand as a constant here.
const wholeCall = /\b(?:RANK(?:\.EQ)?|PERCENTRANK(?:\.INC)?|PERCENTILE(?:\.INC)?|QUARTILE(?:\.INC)?|NTILE|MEDIAN|SUMIF|COUNTIF|AVERAGEIF|SUM|AVERAGE|COUNT|WITHIN)\s*\(/i;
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

const levels = ["none", "result", "near", "own"];
const least = (left, right) => levels[Math.min(levels.indexOf(left), levels.indexOf(right))];
const most = (all) => levels[Math.max(0, ...all.map((level) => levels.indexOf(level)))];

const sameValue = (input, output) => (typeof input === "number"
	? output !== "" && output !== null && typeof output !== "boolean" && Math.abs(Number(String(output).replace(/[$,]/g, "")) - input) < 1e-6
	: typeof output === "string" && output.toLowerCase().includes(input.toLowerCase()));

// exposureOf is how much `expression` shows of the column it reads by
// `reference`: "own", "near" or "result".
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

// restrictedExposure is the most a formula shows of any restricted column it
// reads, directly or through the sheet's calculated columns: "none" when it
// reads none, "result" when what it does cannot be told.
export function restrictedExposure(expression, columns, calculatedColumns, restricted) {
	const byKey = new Map((calculatedColumns || []).map((column) => [column.key, column]));
	const seen = new Set();
	const visit = (formula) => {
		let compiled;
		try {
			compiled = compileCalculatedExpression(formula, columns);
		} catch {
			return "result";
		}
		const plain = withoutWholeCalls(compiled.transformed);
		return most([...new Set(Object.values(compiled.references).map((binding) => binding.columnKey))].map((key) => {
			let inner = restricted.has(key) ? "own" : "none";
			const column = byKey.get(key);
			if (inner === "none" && column && !seen.has(key)) {
				seen.add(key);
				inner = visit(column.expression);
				seen.delete(key);
			}
			if (inner === "none") return "none";
			return plain === null ? "result" : least(inner, throughReference(compiled, plain, key));
		}));
	};
	return visit(expression);
}
