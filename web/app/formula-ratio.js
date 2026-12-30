// Whether a typed formula works out a ratio of amounts, as =B2/C2, =B4/B3-1
// or =(B4-B3)/B3 over money do: money over money is no longer money, and is
// shown as a percentage rather than in the format of the first cell it reads.
// Pure functions: the caller says which cells hold money.

const sheetPart = String.raw`(?:(?:'((?:[^']|'')+)'|([A-Za-z_][\w.]*))!)?`;
const tokenPattern = new RegExp([
	String.raw`(?<space>\s+)`,
	String.raw`(?<text>"(?:[^"]|"")*")`,
	String.raw`(?<reference>${sheetPart}\$?(?<first>[A-Za-z]{1,3})(?:\$?(?<row>\d+)(?::\$?[A-Za-z]{1,3}\$?\d+)?|:\$?[A-Za-z]{1,3})(?![\w(.]))`,
	String.raw`(?<name>[A-Za-z_][\w.]*)(?=\s*\()`,
	String.raw`(?<word>(?:[Tt][Rr][Uu][Ee]|[Ff][Aa][Ll][Ss][Ee])\b)`,
	String.raw`(?<variable>[A-Za-z_][\w.]*)`,
	String.raw`(?<number>(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)`,
	String.raw`(?<mark>[-+*/(),%=<>&^])`,
].join("|"), "y");

function tokensOf(source) {
	const tokens = [];
	tokenPattern.lastIndex = 0;
	while (tokenPattern.lastIndex < source.length) {
		const match = tokenPattern.exec(source);
		if (!match) return null;
		const found = match.groups;
		if (found.space) continue;
		if (found.reference) tokens.push({ kind: "reference", sheet: match[4] !== undefined ? match[4].replaceAll("''", "'") : match[5] || "", column: [...found.first.toUpperCase()].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1, row: found.row ? Number(found.row) : null });
		else if (found.text) tokens.push({ kind: "text", value: found.text.slice(1, -1).replaceAll('""', '"') });
		else if (found.name) tokens.push({ kind: "name", value: found.name.toUpperCase() });
		else if (found.number) tokens.push({ kind: "number", value: Number(found.number) });
		else if (found.variable) tokens.push({ kind: "variable", value: found.variable.toUpperCase() });
		else tokens.push({ kind: found.word ? "word" : found.mark });
	}
	return tokens;
}

// The argument that says what a function answers with; the others only choose
// or round. A count answers with a plain number.
const answersWith = {
	SUM: [0], SUMIFS: [0], AVERAGE: [0], AVERAGEIFS: [0], MEDIAN: [0], MIN: [0], MAX: [0], MINIFS: [0], MAXIFS: [0],
	SUMIF: [2, 0], AVERAGEIF: [2, 0], ABS: [0], ROUND: [0], ROUNDUP: [0], ROUNDDOWN: [0], IFERROR: [0], IFNA: [0], IF: [1, 2], XLOOKUP: [2], ALLROWS: [0],
};
const counts = new Set(["COUNT", "COUNTA", "COUNTUNIQUE", "COUNTBLANK", "COUNTIF", "COUNTIFS", "ROWS", "COLUMNS", "LEN"]);

// What each part of the formula is measured in: `power` is 1 for money, 0 for
// a plain number or a ratio, -1 for one over money, and null for a typed
// number, which takes the measure of what it is added to. `scaled` says a
// typed number multiplies it (=B4/B3*100 is not a fraction).
function parseSum(state) {
	let result = parseProduct(state);
	while (["+", "-"].includes(state.tokens[state.at]?.kind)) {
		state.at += 1;
		const next = parseProduct(state);
		if (result.power === null) result = { ...next, scaled: next.scaled || result.scaled };
		else if (next.power !== null && next.power !== result.power) throw new Error("mixed");
		else result = { power: result.power, scaled: result.scaled || next.scaled };
	}
	return result;
}

function parseProduct(state) {
	let result = parseFactor(state);
	while (["*", "/"].includes(state.tokens[state.at]?.kind)) {
		const divides = state.tokens[state.at].kind === "/";
		state.at += 1;
		const next = parseFactor(state);
		const typed = result.power === null || next.power === null;
		const power = result.power === null && next.power === null ? null : (result.power || 0) + (divides ? -1 : 1) * (next.power || 0);
		result = { power, scaled: result.scaled || next.scaled || (typed && power !== null) };
	}
	return result;
}

function parseFactor(state) {
	const token = state.tokens[state.at++];
	let result;
	if (token?.kind === "-" || token?.kind === "+") return parseFactor(state);
	if (token?.kind === "number") result = { power: null };
	else if (token?.kind === "reference") result = { power: state.isMoney(token) === false ? 0 : 1 };
	else if (token?.kind === "variable" && state.named.get(token.value)) result = { ...state.named.get(token.value) };
	else if (token?.kind === "(") {
		result = parseSum(state);
		if (state.tokens[state.at++]?.kind !== ")") throw new Error("open");
	} else if (token?.kind === "name") result = parseCall(state, token.value);
	else throw new Error("unknown");
	while (state.tokens[state.at]?.kind === "%") state.at += 1;
	return result;
}

function parseCall(state, name) {
	// Each argument's tokens, split at the commas outside parentheses.
	const parts = [[]];
	let depth = 0;
	for (state.at += 1; state.at < state.tokens.length; state.at += 1) {
		const token = state.tokens[state.at];
		if (token.kind === "(") depth += 1;
		if (token.kind === ")" && depth-- === 0) break;
		if (token.kind === "," && depth === 0) parts.push([]);
		else parts.at(-1).push(token);
	}
	if (state.tokens[state.at++]?.kind !== ")") throw new Error("open");
	if (counts.has(name)) return { power: 0 };
	// SUMPRODUCT multiplies its ranges row by row: a weighted sum of a
	// percentage is money, and over that money a percentage again.
	if (name === "SUMPRODUCT") return { power: parts.reduce((total, part) => total + (parseAll(part, state.isMoney, state.named).power || 0), 0) };
	// LET(x, value, …, calculation) is measured as its calculation, each name
	// as its value; one whose value cannot be told is unknown where used.
	if (name === "LET") {
		const named = new Map(state.named);
		for (let index = 0; index + 2 < parts.length; index += 2) {
			let measured = null;
			try {
				measured = parseAll(parts[index + 1], state.isMoney, named);
			} catch { /* text, a comparison */ }
			named.set(parts[index][0]?.value, measured);
		}
		return parseAll(parts.at(-1), state.isMoney, named);
	}
	if (name === "GETPIVOTDATA") return { power: state.isMoney({ sheet: parts[1]?.[0]?.sheet || "", value: parts[0]?.[0]?.value || "" }) === false ? 0 : 1 };
	// VLOOKUP answers with a column of its table, counted from its first.
	if (name === "VLOOKUP") {
		const [table, place] = [parts[1]?.[0], parts[2]?.[0]];
		if (table?.kind !== "reference" || parts[2].length !== 1 || place.kind !== "number") throw new Error("unknown");
		return { power: state.isMoney({ ...table, column: table.column + place.value - 1 }) === false ? 0 : 1 };
	}
	// =IF(B3=0,"",B4/B3) answers with its last argument.
	const chosen = parts[(answersWith[name] || []).find((index) => parts[index]?.length && parts[index].some((token) => token.kind !== "text"))];
	if (!chosen) throw new Error("unknown");
	return parseAll(chosen, state.isMoney, state.named);
}

function parseAll(tokens, isMoney, named = new Map()) {
	const state = { tokens, at: 0, isMoney, named };
	const result = parseSum(state);
	if (state.at !== tokens.length) throw new Error("more");
	return result;
}

// ratioFormat is how a formula over money that no longer answers in money is
// shown: "percent" for a ratio of two amounts (=B4/B3-1), "number" for one
// multiplied up or divided further (=B4/B3*100), and "" when it still answers
// in money or it cannot be told (a comparison, joined text, a power).
// `isMoney({ sheet, column, row })` says whether a cell (or a column's cells,
// with row null) holds money, and `isMoney({ sheet, value })` whether a
// pivot's value does; undefined is taken as yes.
export function ratioFormat(expression, isMoney = () => undefined) {
	const source = String(expression || "").trim();
	if (!source.startsWith("=")) return "";
	const tokens = tokensOf(source.slice(1));
	if (!tokens?.some((token) => token.kind === "/")) return "";
	let result;
	try {
		result = parseAll(tokens, isMoney);
	} catch {
		return "";
	}
	if (result.power === null || result.power > 0) return "";
	return result.power === 0 && !result.scaled ? "percent" : "number";
}
