// Fill from examples, the rules without the page: from a few rows and what the user
// typed for them, find a formula that gives each typed value from its row, so
// it can become a calculated column the warehouse fills for every row.
//
// A formula is pieces joined with &. A piece is typed text, or a part of a
// source column's text: all of it, a piece between separators, the text
// before or after the nth separator, the first or last characters, or all but
// the first characters, each perhaps in capitals, small letters or Proper
// Case. The search is best-first by cost, so the simplest formula that fits
// every example wins, and a separator-based part is preferred to a count of
// characters, which fits fewer rows of other lengths.
//
// Only functions that give the same text in the browser and the warehouse
// are used. A part that can fail (a separator a row does not have) is wrapped
// in IFERROR(…, "") so such a row gets a blank part both here and there.

export const separators = [" ", ",", "-", "/", ".", "@", "_", "|", ":", ";", "(", ")", "#", "+", "&"];
export const maximumSourceColumns = 4;
export const maximumExamples = 20;
const maximumOccurrences = 4;
const maximumCharacters = 20;
const maximumConstant = 16;
const maximumExpansions = 40000;
// A formula of more pieces than this is not a pattern; and the warehouse takes
// calculated-column formulas of at most maximumFormulaLength characters.
export const maximumPieces = 8;
export const maximumFormulaLength = 4096;
// Every part read from a source costs this much on top of its own cost, so a
// formula of fewer, longer parts wins over one of many single characters.
const partCost = 1;

const quoted = (text) => `"${String(text).replaceAll('"', '""')}"`;

// The characters after which PROPER starts a word, as in the formula engine
// and the warehouse (properDelimiters in internal/snowflake/calculated_sql.go).
const properDelimiters = new Set(Array.from(" \t\n\r\f\v!\"#$%&'()*+,-./0123456789:;<=>?@[\\]^_`{|}~" +
	"\u00a0\u2000\u2001\u2002\u2003\u2009\u200a\u202f\u3000" +
	"\u2010\u2011\u2012\u2013\u2014\u2015\u2018\u2019\u201a\u201c\u201d\u201e\u2026\u00ab\u00bb\u00b7\u2022\u00bf\u00a1"));

// proper is PROPER as the formula engine has it: small letters, with a capital
// at the start and after each of properDelimiters.
export function proper(text) {
	let after = true;
	return Array.from(String(text).toLowerCase(), (character) => {
		const start = after;
		after = properDelimiters.has(character);
		if (!start) return character;
		const capital = character.toUpperCase();
		return Array.from(capital).length === 1 ? capital : character;
	}).join("");
}

const cases = [
	{ id: "", apply: (text) => text, cost: 0 },
	{ id: "UPPER", apply: (text) => text.toUpperCase(), cost: 0.1 },
	{ id: "LOWER", apply: (text) => text.toLowerCase(), cost: 0.1 },
	{ id: "PROPER", apply: proper, cost: 0.15 },
];

// TEXTBEFORE and TEXTAFTER as the formula engine has them; null where the
// separator is not there (an error in a cell).
function textBefore(text, separator, instance, matchEnd = false) {
	const parts = text.split(separator);
	if (parts.length > instance) return parts.slice(0, instance).join(separator);
	if (matchEnd && parts.length === instance) return text;
	return null;
}
function textAfter(text, separator, instance) {
	const parts = text.split(separator);
	return parts.length > instance ? parts.slice(instance).join(separator) : null;
}

const characters = (text) => Array.from(text);

// partsOf lists the parts of one column that could stand for a piece, given
// the text of that column in the first example. Each part can be worked out
// for any row (`value`), and written as a formula (`formula`, with `fallible`
// when it needs IFERROR around it).
function partsOf(column, text) {
	const source = `[${column.label}]`;
	const parts = [{ value: (value) => value, formula: source, cost: 0.5 }];
	const present = separators.filter((separator) => text.includes(separator));
	for (const separator of present) {
		const occurrences = text.split(separator).length - 1;
		const sep = quoted(separator);
		for (let instance = 1; instance <= Math.min(occurrences, maximumOccurrences); instance += 1) {
			parts.push({ value: (value) => textBefore(value, separator, instance), formula: `TEXTBEFORE(${source}, ${sep}, ${instance})`, fallible: true, cost: 1.6 + instance * 0.1 });
			parts.push({ value: (value) => textAfter(value, separator, instance), formula: `TEXTAFTER(${source}, ${sep}, ${instance})`, fallible: true, cost: 1.6 + instance * 0.1 });
		}
		for (let piece = 1; piece <= Math.min(occurrences + 1, maximumOccurrences + 1); piece += 1) {
			// The first piece is the whole text when a row has no separator.
			const value = piece === 1
				? (row) => textBefore(row, separator, 1, true)
				: (row) => { const rest = textAfter(row, separator, piece - 1); return rest === null ? null : textBefore(rest, separator, 1, true); };
			const formula = piece === 1 ? `TEXTBEFORE(${source}, ${sep}, 1, 0, 1)` : `TEXTBEFORE(TEXTAFTER(${source}, ${sep}, ${piece - 1}), ${sep}, 1, 0, 1)`;
			parts.push({ value, formula, fallible: piece > 1, cost: 1.2 + piece * 0.1 });
			// Its first letter, for initials.
			parts.push({ value: (row) => { const whole = value(row); return whole === null ? null : characters(whole).slice(0, 1).join(""); }, formula: `LEFT(${formula}, 1)`, fallible: piece > 1, cost: 1 + piece * 0.1 });
		}
		// Counted from the end: the last piece (the whole text when a row has no
		// separator) and all before it. The number of separators in the row is
		// its length less the length without them (each separator is one character).
		const count = `LEN(${source}) - LEN(SUBSTITUTE(${source}, ${sep}, ""))`;
		const occurrencesIn = (row) => row.split(separator).length - 1;
		parts.push({ value: (row) => (occurrencesIn(row) ? textAfter(row, separator, occurrencesIn(row)) : row), formula: `IFERROR(TEXTAFTER(${source}, ${sep}, ${count}), ${source})`, cost: 1.4 });
		parts.push({ value: (row) => (occurrencesIn(row) ? textBefore(row, separator, occurrencesIn(row)) : null), formula: `TEXTBEFORE(${source}, ${sep}, ${count})`, fallible: true, cost: 1.7 });
		// Between this separator and the next of another kind, as the part in
		// brackets or the domain of an email address.
		for (const closing of present) {
			if (closing === separator) continue;
			parts.push({ value: (row) => { const rest = textAfter(row, separator, 1); return rest === null ? null : textBefore(rest, closing, 1); }, formula: `TEXTBEFORE(TEXTAFTER(${source}, ${sep}, 1), ${quoted(closing)}, 1)`, fallible: true, cost: 1.8 });
		}
	}
	// Counts of characters fit rows of the same length only, so they cost more
	// than separator parts, and one or two characters most, as such a short
	// part is more often chance than pattern (three or more read from the row
	// cost less than typing them).
	const length = characters(text).length;
	const counted = (count) => (count <= 2 ? 4 : 1.8);
	for (let count = 1; count <= Math.min(length, maximumCharacters); count += 1) {
		parts.push({ value: (value) => characters(value).slice(0, count).join(""), formula: `LEFT(${source}, ${count})`, cost: counted(count) });
		parts.push({ value: (value) => { const all = characters(value); return all.slice(Math.max(0, all.length - count)).join(""); }, formula: `RIGHT(${source}, ${count})`, cost: counted(count) });
	}
	for (let skip = 1; skip < Math.min(length, maximumCharacters); skip += 1) {
		parts.push({ value: (value) => characters(value).slice(skip).join(""), formula: `MID(${source}, ${skip + 1}, LEN(${source}))`, cost: 2.2 });
		for (let count = 1; count <= Math.min(length - skip, 12); count += 1) {
			parts.push({ value: (value) => characters(value).slice(skip, skip + count).join(""), formula: `MID(${source}, ${skip + 1}, ${count})`, cost: 2.2 + (count <= 2 ? 2 : 0) });
		}
	}
	return parts;
}

// textOf is a source value as the formulas read it: blank for no value.
function textOf(value) {
	return value === null || value === undefined ? "" : String(value);
}

// candidatesFor lists every part of every column in every case, as pieces.
function candidatesFor(columns, first) {
	const candidates = [];
	for (const column of columns) {
		const text = textOf(first[column.key]);
		for (const part of partsOf(column, text)) {
			for (const letterCase of cases) {
				const base = part.value;
				const value = (row) => {
					const found = base(textOf(row[column.key]));
					return found === null ? null : letterCase.apply(found);
				};
				const inner = letterCase.id ? `${letterCase.id}(${part.formula})` : part.formula;
				candidates.push({ value, formula: part.fallible ? `IFERROR(${inner}, "")` : inner, cost: partCost + part.cost + letterCase.cost });
			}
		}
	}
	return candidates;
}

// constantCost is what typed text costs: letters and digits more than spaces
// and punctuation, so a name is read from the source while the ", " or " ("
// between parts is typed. With one example, a few typed letters are cheaper
// than reading them one at a time from the source, which seldom holds for the
// other rows; a second example settles it.
function constantCost(text) {
	return 1 + Array.from(text).reduce((cost, character) => cost + (/[\p{L}\p{N}]/u.test(character) ? 1 : 0.3), 0);
}

// A small binary heap ordered by cost, for the best-first search.
function heap() {
	const items = [];
	const swap = (a, b) => { [items[a], items[b]] = [items[b], items[a]]; };
	return {
		get size() { return items.length; },
		push(item) {
			items.push(item);
			for (let index = items.length - 1; index > 0;) {
				const parent = (index - 1) >> 1;
				if (items[parent].cost <= items[index].cost) break;
				swap(parent, index);
				index = parent;
			}
		},
		pop() {
			const top = items[0];
			const last = items.pop();
			if (items.length) {
				items[0] = last;
				for (let index = 0; ;) {
					const left = index * 2 + 1;
					const right = left + 1;
					let least = index;
					if (left < items.length && items[left].cost < items[least].cost) least = left;
					if (right < items.length && items[right].cost < items[least].cost) least = right;
					if (least === index) break;
					swap(least, index);
					index = least;
				}
			}
			return top;
		},
	};
}

// synthesize finds the simplest formula that turns each example's row into
// its typed text. `columns` are the source columns ({ key, label }) and
// `examples` are { row, text } with row keyed by column key. Returns
// { formula, pieces } or null when no formula fits them all.
export function synthesize(columns, examples) {
	const typed = examples.filter((example) => textOf(example.text) !== "").slice(0, maximumExamples);
	if (!typed.length || !columns.length) return null;
	const outputs = typed.map((example) => textOf(example.text));
	const rows = typed.map((example) => example.row || {});
	const target = outputs[0];
	// Each candidate's text for each example, worked out once; of candidates
	// giving the same texts only the cheapest is kept, and each is filed under
	// the places in the first typed text where its text starts.
	const cheapest = new Map();
	for (const candidate of candidatesFor(columns.slice(0, maximumSourceColumns), rows[0])) {
		const texts = rows.map((row) => candidate.value(row));
		if (texts.some((text) => text === null || text === "")) continue;
		if (!outputs.every((output, index) => output.includes(texts[index]))) continue;
		const key = texts.join("\u0000");
		if (!cheapest.has(key) || cheapest.get(key).candidate.cost > candidate.cost) cheapest.set(key, { candidate, texts });
	}
	const startingAt = Array.from({ length: target.length + 1 }, () => []);
	for (const entry of cheapest.values()) {
		for (let at = target.indexOf(entry.texts[0]); at >= 0; at = target.indexOf(entry.texts[0], at + 1)) startingAt[at].push(entry);
	}
	const queue = heap();
	const seen = new Map();
	queue.push({ cost: 0, written: outputs.map(() => ""), pieces: [] });
	let expansions = 0;
	while (queue.size && expansions < maximumExpansions) {
		const state = queue.pop();
		expansions += 1;
		if (state.written.every((text, index) => text === outputs[index])) {
			const formula = formulaOf(state.pieces);
			if (formula.length <= maximumFormulaLength) return { formula, pieces: state.pieces };
			continue;
		}
		const at = state.written[0].length;
		// Neighbouring typed pieces become one in the formula, so they count once.
		const parts = (pieces) => pieces.filter((piece, index) => piece.constant === undefined || pieces[index - 1]?.constant === undefined).length;
		const full = parts(state.pieces) >= maximumPieces;
		const extend = (piece, texts, cost) => {
			const written = state.written.map((text, index) => text + texts[index]);
			if (!written.every((text, index) => outputs[index].startsWith(text))) return;
			const key = written.join("\u0000");
			const total = state.cost + cost;
			if (seen.has(key) && seen.get(key) <= total) return;
			seen.set(key, total);
			queue.push({ cost: total, written, pieces: [...state.pieces, piece] });
		};
		if (!full) for (const { candidate, texts } of startingAt[at]) extend({ formula: candidate.formula, value: candidate.value }, texts, candidate.cost);
		// Typed text, the same in every example.
		const typedLast = state.pieces.at(-1)?.constant !== undefined;
		if (!full || typedLast) for (let end = at + 1; end <= Math.min(target.length, at + maximumConstant); end += 1) {
			const constant = target.slice(at, end);
			extend({ constant }, outputs.map(() => constant), constantCost(constant));
		}
	}
	return null;
}

// formulaOf writes the pieces as one formula.
export function formulaOf(pieces) {
	// Neighbouring typed pieces read as one.
	const joined = [];
	for (const piece of pieces) {
		const last = joined.at(-1);
		if (piece.constant !== undefined && last?.constant !== undefined) last.constant += piece.constant;
		else joined.push({ ...piece });
	}
	return `=${joined.map((piece) => (piece.constant !== undefined ? quoted(piece.constant) : piece.formula)).join(" & ")}`;
}

// fill works out a found formula's text for one row, as the formula gives it:
// a part that fails is blank.
export function fill(found, columns, row) {
	if (!found) return "";
	return found.pieces.map((piece) => {
		if (piece.constant !== undefined) return piece.constant;
		return piece.value ? textOf(piece.value(row) ?? "") : "";
	}).join("");
}
