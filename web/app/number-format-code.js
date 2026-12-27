// Number format codes, the way spreadsheets write them: up to four sections
// (positive; negative; zero; text) made of digit placeholders (0 # ?), a decimal
// point, thousands commas, trailing commas that divide by a thousand each, a
// percent sign, quoted text, backslash characters, padding (_x) and a colour
// ([Red]). A format only changes how a number is shown; the stored value and
// every calculation keep all their digits. Pure functions; no DOM, no state.
//
// Not supported, and refused with a message rather than guessed at: date and time
// codes (use the Date format), scientific notation, and conditions such as [>100].

const colorNames = new Set(["black", "blue", "cyan", "green", "magenta", "red", "white", "yellow"]);
const padding = "\u2008"; // about the width of a closing bracket, for _) alignment
export const maximumCodeLength = 100;

// The formats offered by name. Each shows a negative in brackets and zero as a
// dash; Thousands and Millions say so with a K or an M (20,094.0M).
export const presetCodes = {
	accounting: '#,##0_);(#,##0);"–"_)',
	thousands: '#,##0,"K"_);(#,##0,"K");"–"_)',
	millions: '#,##0.0,,"M"_);(#,##0.0,,"M");"–"_)',
	billions: '#,##0.0,,,"B"_);(#,##0.0,,,"B");"–"_)',
};

// inDollars is a named code for money: each section of numbers starts with a
// dollar sign, so Millions of sales reads "$503,214.9M" and "($9,785.1M)".
export function inDollars(code) {
	return code
		.split(";")
		.map((section) => (section.includes('"$"') ? section : section.replace(/[#0]/, (digit) => `"$"${digit}`)))
		.join(";");
}

// The named codes before they said K and M, still read as those names.
const earlierPresetCodes = { thousands: '#,##0,_);(#,##0,);"–"_)', millions: '#,##0.0,,_);(#,##0.0,,);"–"_)' };

export const presetLabels = { accounting: "Accounting", thousands: "Thousands", millions: "Millions", billions: "Billions" };

// presetFor names the preset a code is exactly equal to, or "".
export function presetFor(code) {
	if (!code) return "";
	return Object.keys(presetCodes).find((name) => presetCodes[name] === code || earlierPresetCodes[name] === code) || "";
}

// bracketsNegatives says whether a code shows a negative number in brackets,
// as accounting does: (1,234). Such a number needs no + to tell it from a negative.
export function bracketsNegatives(code) {
	const split = splitSections(String(code || ""));
	const negative = split.ok ? split.sections[1]?.text : "";
	return Boolean(negative) && negative.replace(/"[^"]*"/g, "").includes("(");
}

const failure = (error) => ({ ok: false, error });

// splitSections cuts a code at semicolons that are not inside quotes or brackets.
function splitSections(code) {
	const sections = [];
	let start = 0;
	let quoted = false;
	let bracketed = false;
	for (let index = 0; index < code.length; index += 1) {
		const char = code[index];
		if (char === "\\" || char === "_" || char === "*") {
			if (!quoted) index += 1;
		} else if (char === '"') quoted = !quoted;
		else if (!quoted && char === "[") bracketed = true;
		else if (!quoted && char === "]") bracketed = false;
		else if (char === ";" && !quoted && !bracketed) {
			sections.push({ text: code.slice(start, index), start });
			start = index + 1;
		}
	}
	if (quoted) return failure("A quote was opened but not closed");
	sections.push({ text: code.slice(start), start });
	return { ok: true, sections };
}

// tokenize reads one section into tokens with their positions, so a code can be edited in place.
function tokenize(text, offset) {
	const tokens = [];
	let color = null;
	for (let index = 0; index < text.length; index += 1) {
		const char = text[index];
		const start = offset + index;
		if (char === '"') {
			const close = text.indexOf('"', index + 1);
			if (close < 0) return failure("A quote was opened but not closed");
			tokens.push({ kind: "literal", text: text.slice(index + 1, close), start, end: offset + close + 1 });
			index = close;
		} else if (char === "\\") {
			if (index + 1 >= text.length) return failure("A backslash must be followed by a character");
			tokens.push({ kind: "literal", text: text[index + 1], start, end: start + 2 });
			index += 1;
		} else if (char === "_") {
			if (index + 1 >= text.length) return failure("An underscore must be followed by a character");
			tokens.push({ kind: "literal", text: padding, start, end: start + 2 });
			index += 1;
		} else if (char === "*") {
			index += 1; // fill characters are not drawn
		} else if (char === "[") {
			const close = text.indexOf("]", index + 1);
			if (close < 0) return failure("A bracket was opened but not closed");
			const inside = text.slice(index + 1, close);
			if (colorNames.has(inside.toLowerCase())) color = inside.toLowerCase();
			else if (inside.startsWith("$")) tokens.push({ kind: "literal", text: inside.slice(1).split("-")[0], start, end: offset + close + 1 });
			else return failure(`[${inside}] is not supported (colours and currency symbols are)`);
			index = close;
		} else if (char === "0" || char === "#" || char === "?") tokens.push({ kind: "digit", text: char, start, end: start + 1 });
		else if (char === ".") tokens.push({ kind: "point", text: char, start, end: start + 1 });
		else if (char === ",") tokens.push({ kind: "comma", text: char, start, end: start + 1 });
		else if (char === "%") tokens.push({ kind: "percent", text: char, start, end: start + 1 });
		else if (char === "@") tokens.push({ kind: "text", text: char, start, end: start + 1 });
		else if (/[eE]/.test(char) && /[+-]/.test(text[index + 1] || "")) return failure("Scientific notation is not supported");
		else if (/[A-Za-z]/.test(char)) return failure(`"${char}" needs quotes around it (date and time codes are not supported; use the Date format)`);
		else tokens.push({ kind: "literal", text: char, start, end: start + 1 });
	}
	return { ok: true, tokens, color };
}

// describe turns tokens into the facts needed to format a number.
function describe(tokens) {
	const digits = tokens.filter((token) => token.kind === "digit");
	const points = tokens.filter((token) => token.kind === "point");
	if (points.length > 1) return failure("Only one decimal point is allowed");
	const point = tokens.findIndex((token) => token.kind === "point");
	const lastDigit = tokens.map((token) => token.kind).lastIndexOf("digit");
	let groups = false;
	let scale = 0;
	tokens.forEach((token, index) => {
		if (token.kind !== "comma") return;
		const digitAfter = tokens.slice(index + 1).some((other) => other.kind === "digit");
		const digitBefore = tokens.slice(0, index).some((other) => other.kind === "digit");
		if (digitBefore && digitAfter) groups = true;
		else if (digitBefore) scale += 1;
	});
	const integer = digits.filter((token) => point < 0 || token.start < tokens[point].start);
	const decimal = digits.filter((token) => point >= 0 && token.start > tokens[point].start);
	return {
		ok: true,
		hasNumber: digits.length > 0,
		hasText: tokens.some((token) => token.kind === "text"),
		percents: tokens.filter((token) => token.kind === "percent").length,
		integerCodes: integer.map((token) => token.text),
		decimalCodes: decimal.map((token) => token.text),
		firstNumeric: tokens.findIndex((token) => ["digit", "point", "comma"].includes(token.kind)),
		lastDigit,
		groups,
		scale,
	};
}

const cache = new Map();

// parseFormatCode checks a code and breaks it into sections. It reports ok: false with a message
// a person can act on when the code cannot be used.
export function parseFormatCode(code) {
	if (typeof code !== "string" || !code.trim()) return failure("Enter a format code, such as #,##0.00");
	if (code.length > maximumCodeLength) return failure(`A format code is limited to ${maximumCodeLength} characters`);
	if (cache.has(code)) return cache.get(code);
	const result = parse(code);
	if (cache.size > 200) cache.clear();
	cache.set(code, result);
	return result;
}

function parse(code) {
	const split = splitSections(code);
	if (!split.ok) return split;
	if (split.sections.length > 4) return failure("A format code has at most four sections: positive; negative; zero; text");
	const sections = [];
	for (const { text, start } of split.sections) {
		const tokens = tokenize(text, start);
		if (!tokens.ok) return tokens;
		const facts = describe(tokens.tokens);
		if (!facts.ok) return facts;
		sections.push({ tokens: tokens.tokens, color: tokens.color, ...facts });
	}
	if (!sections.some((section) => section.hasNumber || section.hasText || section.tokens.length)) return failure("Enter a format code, such as #,##0.00");
	return { ok: true, sections };
}

// roundHalfUp rounds a magnitude to a number of decimals the way a person would on paper:
// 1.005 becomes 1.01, which binary arithmetic alone would not give.
function roundHalfUp(value, decimals) {
	const [mantissa, exponent = "0"] = String(value).split("e");
	const shifted = Math.round(Number(`${mantissa}e${Number(exponent) + decimals}`));
	const [back, backExponent = "0"] = String(shifted).split("e");
	return Number(`${back}e${Number(backExponent) - decimals}`);
}

function withGroups(digits) {
	return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

// numberText renders the magnitude of a number through one section's placeholders.
function numberText(magnitude, section) {
	let value = magnitude * 100 ** section.percents / 1000 ** section.scale;
	const decimals = section.decimalCodes.length;
	value = roundHalfUp(value, decimals);
	if (!Number.isFinite(value) || value >= 1e21) return null;
	const [whole, fraction = ""] = value.toFixed(decimals).split(".");
	const codes = section.integerCodes;
	// A zero before the point shows only where a 0 placeholder asks for it (#.00 gives .50).
	const digits = whole === "0" && !codes.includes("0") ? "" : whole;
	// Placeholders to the left of the value's own digits: 0 gives a zero, ? a space, # nothing.
	const lead = codes.slice(0, Math.max(0, codes.length - digits.length));
	const zeros = lead.filter((code) => code === "0").length;
	const spaces = lead.filter((code) => code === "?").length;
	let integer = "0".repeat(zeros) + digits;
	if (section.groups) integer = withGroups(integer);
	integer = padding.repeat(spaces) + integer;
	// After the point, # and ? drop a trailing zero (? leaves a space) and 0 keeps it.
	const kept = fraction.split("");
	for (let index = section.decimalCodes.length - 1; index >= 0; index -= 1) {
		if (kept[index] === "0" && section.decimalCodes[index] !== "0") kept[index] = section.decimalCodes[index] === "?" ? padding : "";
		else break;
	}
	const hasPoint = section.tokens.some((token) => token.kind === "point");
	return hasPoint ? `${integer}.${kept.join("")}` : integer;
}

function colorOf(section) {
	return section.color || null;
}

// formatWithCode shows a number through a format code. It answers { text, color } (color is a
// name such as "red", or null), or null when the code cannot be used so the caller can show the
// value as it is.
export function formatWithCode(value, code) {
	const parsed = parseFormatCode(code);
	if (!parsed.ok) return null;
	const number = Number(value);
	if (value === null || value === undefined || value === "" || !Number.isFinite(number)) return null;
	const sections = parsed.sections;
	const zero = number === 0;
	const negative = number < 0 && !zero;
	let section;
	let showMinus = false;
	if (sections.length === 1) {
		section = sections[0];
		showMinus = negative;
	} else if (zero && sections.length >= 3) section = sections[2];
	else if (negative) section = sections[1];
	else section = sections[0];
	if (!section.hasNumber) {
		// A section with no digits, such as a dash for zero, shows its text for every value it covers.
		return { text: section.tokens.filter((token) => token.kind === "literal").map((token) => token.text).join(""), color: colorOf(section) };
	}
	let digits = numberText(Math.abs(number), section);
	if (digits === null) return null;
	// One that rounds to nothing is a zero: "0.0%", not "-0.0%" or "(0.0)",
	// unless the code's section for positive numbers would show it as more.
	if (negative && !/[1-9]/.test(digits)) {
		const positive = section === sections[0] ? digits : sections[0].hasNumber ? numberText(Math.abs(number), sections[0]) : null;
		if (positive !== null && !/[1-9]/.test(positive)) {
			showMinus = false;
			section = sections[0];
			digits = positive;
		}
	}
	let text = "";
	let placed = false;
	for (const token of section.tokens) {
		if (["digit", "point", "comma"].includes(token.kind)) {
			if (!placed) {
				text += digits;
				placed = true;
			}
		} else if (token.kind === "percent" || token.kind === "literal") text += token.text;
		else if (token.kind === "text") text += String(value);
	}
	return { text: (showMinus ? "-" : "") + text, color: colorOf(section) };
}

// adjustCodeDecimals adds or removes one decimal place in every section that shows a number.
// It answers the new code, or the same code when it cannot change.
export function adjustCodeDecimals(code, delta) {
	const parsed = parseFormatCode(code);
	if (!parsed.ok) return code;
	let result = code;
	// Edit from the last section back, so earlier positions stay valid.
	for (const section of [...parsed.sections].reverse()) {
		if (!section.hasNumber) continue;
		const tokens = section.tokens;
		const point = tokens.find((token) => token.kind === "point");
		const lastDigit = tokens[section.lastDigit];
		if (delta > 0) {
			if (point) result = result.slice(0, lastDigit.end) + "0" + result.slice(lastDigit.end);
			else result = result.slice(0, lastDigit.end) + ".0" + result.slice(lastDigit.end);
		} else if (point && section.decimalCodes.length) {
			const removeFrom = section.decimalCodes.length === 1 ? point.start : lastDigit.start;
			result = result.slice(0, removeFrom) + result.slice(removeFrom + (section.decimalCodes.length === 1 ? 2 : 1));
		}
	}
	return parseFormatCode(result).ok ? result : code;
}

// withDecimals sets how many decimal places a code shows, up to six.
export function withDecimals(code, decimals) {
	let result = code;
	for (let step = 0; step < 8 && decimalsOf(result) !== decimals; step += 1) {
		const next = adjustCodeDecimals(result, decimalsOf(result) < decimals ? 1 : -1);
		if (next === result) break;
		result = next;
	}
	return result;
}

// decimalsOf is the number of decimal places a code shows in its first numeric section.
export function decimalsOf(code) {
	const parsed = parseFormatCode(code);
	return parsed.ok ? (parsed.sections.find((section) => section.hasNumber)?.decimalCodes.length ?? 0) : 0;
}
