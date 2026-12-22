// Defined names: a word that stands for cells, a range or whole columns of a
// worksheet, typed into the name box and used in formulas (=SUM(Sales)). A
// name belongs to its worksheet and is saved with the workbook. Its reference
// is kept absolute, as $F$2:$F$500 or $F:$F, and may run past the loaded rows.
export const maximumNames = 200;

const referencePattern = /^\$?([A-Za-z]{1,3})\$?(\d+)(?::\$?([A-Za-z]{1,3})\$?(\d+))?$/;
const columnsPattern = /^\$?([A-Za-z]{1,3}):\$?([A-Za-z]{1,3})$/;

function lettersToIndex(letters) {
	return [...letters.toUpperCase()].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

function indexToLetters(index) {
	let letters = "";
	for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) letters = String.fromCharCode(65 + ((value - 1) % 26)) + letters;
	return letters;
}

// nameProblem says why a name cannot be used, or "" when it can. `renaming` is
// the name being changed, which may keep its own spelling.
export function nameProblem(name, names, renaming = "") {
	if (!name) return "Type a name";
	if (name.length > 255) return "A name can have at most 255 characters";
	if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return "A name starts with a letter or underscore and has only letters, digits and underscores";
	if (/^[A-Za-z]+\d+$/.test(name)) return "A name can’t look like a cell reference such as A1";
	if (/^(TRUE|FALSE|R|C)$/i.test(name)) return `“${name}” can’t be a name`;
	const taken = findName(names, name);
	if (taken && taken.name.toUpperCase() !== renaming.toUpperCase()) return `“${taken.name}” is already a name`;
	if (!renaming && names.length >= maximumNames) return `A worksheet can have at most ${maximumNames} names`;
	return "";
}

export function findName(names, name) {
	const wanted = String(name || "").toUpperCase();
	return (names || []).find((entry) => entry.name.toUpperCase() === wanted) || null;
}

// parseNamedReference reads a reference a name can stand for: a cell, a range
// or whole columns, with or without $. Rows count from 1 in the whole result.
export function parseNamedReference(text) {
	const value = String(text || "").trim().replace(/^=/, "");
	const columns = value.match(columnsPattern);
	if (columns) {
		const [first, last] = [lettersToIndex(columns[1]), lettersToIndex(columns[2])].sort((left, right) => left - right);
		return { kind: "columns", startColumn: first, endColumn: last, startRow: null, endRow: null };
	}
	const cells = value.match(referencePattern);
	if (!cells) return null;
	const rows = [Number(cells[2]), Number(cells[4] || cells[2])];
	const indexes = [lettersToIndex(cells[1]), lettersToIndex(cells[3] || cells[1])];
	if (rows.some((row) => !Number.isSafeInteger(row) || row < 1)) return null;
	return { kind: "cells", startColumn: Math.min(...indexes), endColumn: Math.max(...indexes), startRow: Math.min(...rows), endRow: Math.max(...rows) };
}

// absoluteReference writes a parsed reference as $F$2:$F$500, $F$2 or $F:$F.
export function absoluteReference(parsed) {
	const start = indexToLetters(parsed.startColumn);
	const end = indexToLetters(parsed.endColumn);
	if (parsed.kind === "columns") return `$${start}:$${end}`;
	const first = `$${start}$${parsed.startRow}`;
	const last = `$${end}$${parsed.endRow}`;
	return first === last ? first : `${first}:${last}`;
}

// normalizeNames keeps the well-formed names of a saved workbook, at most
// maximumNames, the first of any spelled the same.
export function normalizeNames(list) {
	const names = [];
	for (const entry of Array.isArray(list) ? list : []) {
		const name = typeof entry?.name === "string" ? entry.name.trim() : "";
		const parsed = parseNamedReference(entry?.reference);
		if (!parsed || nameProblem(name, names)) continue;
		const columns = typeof entry.columns?.start === "string" && typeof entry.columns?.end === "string" ? { start: entry.columns.start, end: entry.columns.end } : null;
		names.push({ name, reference: absoluteReference(parsed), ...(columns ? { columns } : {}) });
	}
	return names;
}

// defineName adds a name, or changes the reference of one spelled the same
// way, or renames `renaming`; it returns the new list, or throws with what is
// wrong. `keys` are the column keys on screen, in order: the name remembers
// its first and last column, so it follows them when columns move.
export function defineName(names, name, reference, renaming = "", keys = null) {
	const trimmed = String(name || "").trim();
	const problem = nameProblem(trimmed, names, renaming || (findName(names, trimmed) ? trimmed : ""));
	if (problem) throw new Error(problem);
	const parsed = parseNamedReference(reference);
	if (!parsed) throw new Error("A name refers to a cell, range or columns such as $F$2:$F$500 or $F:$F");
	const start = keys?.[parsed.startColumn];
	const end = keys?.[parsed.endColumn];
	const entry = { name: trimmed, reference: absoluteReference(parsed), ...(start !== undefined && end !== undefined ? { columns: { start, end } } : {}) };
	const replaced = new Set([(renaming || trimmed).toUpperCase(), trimmed.toUpperCase()]);
	const kept = names.filter((existing) => !replaced.has(existing.name.toUpperCase()));
	return [...kept, entry].sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: "base" }));
}

// relabelName brings a name's reference up to date with `keys`, the column
// keys on screen in order. A name whose column is not on screen is marked
// `missing` and left as it is, so it comes back when the column does.
export function relabelName(entry, keys) {
	if (!entry.columns) return entry;
	const start = keys.indexOf(entry.columns.start);
	const end = keys.indexOf(entry.columns.end);
	if (start < 0 || end < 0) return entry.missing ? entry : { ...entry, missing: true };
	const parsed = parseNamedReference(entry.reference);
	const reference = absoluteReference({ ...parsed, startColumn: Math.min(start, end), endColumn: Math.max(start, end) });
	if (reference === entry.reference && !entry.missing) return entry;
	return { name: entry.name, reference, columns: entry.columns };
}

export function removeName(names, name) {
	return names.filter((entry) => entry.name.toUpperCase() !== String(name).toUpperCase());
}

// renameInFormula changes a name used in a formula's text to its new spelling,
// leaving text in quotes, function calls and longer words alone.
export function renameInFormula(expression, from, to) {
	const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const word = new RegExp(`(?<![A-Za-z0-9_$])${escaped}(?![A-Za-z0-9_]|\\s*\\()`, "gi");
	return String(expression).split(/("(?:[^"]|"")*")/).map((part, index) => (index % 2 ? part : part.replace(word, to))).join("");
}
