// Tracing a formula: which cells it reads (its precedents) and which formulas
// read a cell (its dependents). Pure helpers; trace.js works them out on the
// loaded rows and draws them.

// Whole-column references (E:E, $B:$D) read every row, loaded or not, so a
// trace marks the column rather than each loaded cell.
const wholeColumnPattern = /(?<![A-Za-z0-9_.$:])\$?([A-Za-z]{1,3}):\$?([A-Za-z]{1,3})(?![A-Za-z0-9_(:])/g;

function columnNumber(letters) {
	let value = 0;
	for (const letter of letters.toUpperCase()) value = value * 26 + (letter.charCodeAt(0) - 64);
	return value - 1;
}

function quotedSpans(text) {
	const spans = [];
	let start = -1;
	for (let index = 0; index < text.length; index += 1) {
		if (text[index] !== '"') continue;
		if (start < 0) start = index;
		else if (text[index + 1] === '"') index += 1;
		else {
			spans.push([start, index]);
			start = -1;
		}
	}
	return spans;
}

// wholeColumns lists the 0-based columns a formula reads whole.
export function wholeColumns(expression) {
	const text = String(expression || "");
	const quoted = quotedSpans(text);
	const columns = new Set();
	for (const match of text.matchAll(wholeColumnPattern)) {
		if (quoted.some(([start, end]) => match.index >= start && match.index <= end)) continue;
		const first = columnNumber(match[1]);
		const last = columnNumber(match[2]);
		for (let column = Math.min(first, last); column <= Math.max(first, last) && column - Math.min(first, last) < 200; column += 1) columns.add(column);
	}
	return [...columns].sort((left, right) => left - right);
}

// readsCell says whether a formula's reads take in a cell: one of its cells,
// or a column it reads whole.
export function readsCell(reads, row, column) {
	return reads.columns.includes(column) || reads.cells.some((cell) => cell.row === row && cell.column === column);
}

const plural = (count, one, many) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

// traceSummary is the sentence a trace shows.
export function traceSummary(kind, { cells = 0, columns = 0, unloaded = false, stopped = false } = {}) {
	if (kind === "precedents") {
		const parts = [];
		if (cells) parts.push(plural(cells, unloaded ? "loaded cell" : "cell", unloaded ? "loaded cells" : "cells"));
		if (columns) parts.push(plural(columns, "whole column", "whole columns"));
		if (!parts.length) return unloaded ? "This formula reads only rows that are not loaded" : "This formula reads no cells";
		const read = `This formula reads ${parts.join(" and ")}`;
		return unloaded ? `${read}, and rows that are not loaded` : read;
	}
	const found = cells ? `${plural(cells, "formula", "formulas")} in the loaded rows ${cells === 1 ? "reads" : "read"} this cell` : "No formula in the loaded rows reads this cell";
	return stopped ? `${found} (stopped after ${dependentLimitText} formulas)` : found;
}

const dependentLimitText = (10000).toLocaleString("en-US");
