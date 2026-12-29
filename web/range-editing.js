(function initializeRangeEditing(root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlineRangeEditing = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function rangeEditingFactory() {
	"use strict";

	function parseTabularText(text) {
		const rows = [[]];
		let value = "";
		let quoted = false;
		for (let index = 0; index < String(text).length; index += 1) {
			const character = text[index];
			if (quoted) {
				if (character !== '"') { value += character; continue; }
				if (text[index + 1] === '"') { value += '"'; index += 1; continue; }
				quoted = false;
				continue;
			}
			if (character === '"' && value === "") { quoted = true; continue; }
			if (character === "\t") { rows.at(-1).push(value); value = ""; continue; }
			if (character === "\r" || character === "\n") {
				if (character === "\r" && text[index + 1] === "\n") index += 1;
				rows.at(-1).push(value);
				value = "";
				rows.push([]);
				continue;
			}
			value += character;
		}
		if (quoted) throw new Error("The pasted text contains an unterminated quoted value");
		rows.at(-1).push(value);
		if (rows.length > 1 && rows.at(-1).length === 1 && rows.at(-1)[0] === "") rows.pop();
		const width = rows.reduce((widest, row) => Math.max(widest, row.length), 0);
		return rows.map((row) => [...row, ...Array(width - row.length).fill("")]);
	}

	function columnLetters(index) {
		let result = "";
		for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) {
			result = String.fromCharCode(65 + ((value - 1) % 26)) + result;
		}
		return result;
	}

	function columnIndex(letters) {
		let value = 0;
		for (const character of letters.toUpperCase()) value = value * 26 + character.charCodeAt(0) - 64;
		return value - 1;
	}

	function translateReference(reference, rowDelta, columnDelta) {
		const match = reference.match(/^(\$?)([A-Za-z]+)(\$?)(\d+)$/);
		if (!match) return reference;
		const column = columnIndex(match[2]) + (match[1] ? 0 : columnDelta);
		const row = Number(match[4]) + (match[3] ? 0 : rowDelta);
		if (column < 0 || row < 1) throw new Error("The pasted formula would create an invalid cell reference");
		return `${match[1]}${columnLetters(column)}${match[3]}${row}`;
	}

	function translateFormula(formula, rowDelta, columnDelta) {
		if (!String(formula).startsWith("=") || (!rowDelta && !columnDelta)) return String(formula);
		let result = "";
		let index = 0;
		let quoted = false;
		while (index < formula.length) {
			const character = formula[index];
			if (character === '"') {
				result += character;
				if (quoted && formula[index + 1] === '"') { result += '"'; index += 2; continue; }
				quoted = !quoted;
				index += 1;
				continue;
			}
			if (!quoted && character === "'") {
				// A quoted sheet name ('Q4 targets'!A1) is kept as written.
				const name = formula.slice(index).match(/^'(?:[^']|'')*'/)?.[0] || character;
				result += name;
				index += name.length;
				continue;
			}
			if (!quoted) {
				// A whole-column reference (F:F) moves sideways only.
				const columns = formula.slice(index).match(/^(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![A-Za-z0-9_])/);
				if (columns && !/[A-Za-z0-9_$]/.test(formula[index - 1] || "")) {
					const move = (fixed, letters) => {
						const column = columnIndex(letters) + (fixed ? 0 : columnDelta);
						if (column < 0) throw new Error("The pasted formula would create an invalid cell reference");
						return `${fixed}${columnLetters(column)}`;
					};
					result += `${move(columns[1], columns[2])}:${move(columns[3], columns[4])}`;
					index += columns[0].length;
					continue;
				}
				const match = formula.slice(index).match(/^\$?[A-Za-z]+\$?\d+/)?.[0];
				const before = formula[index - 1] || "";
				const after = match ? formula[index + match.length] || "" : "";
				// A sheet's name that looks like a cell (Q4!A1) is a name, not a reference.
				if (match && !/[A-Za-z0-9_]/.test(before) && !/[A-Za-z0-9_!]/.test(after)) {
					result += translateReference(match, rowDelta, columnDelta);
					index += match.length;
					continue;
				}
			}
			result += character;
			index += 1;
		}
		return result;
	}

	// The most cells one paste, or clearing a range, changes: what one copy holds.
	const maximumRangeEditCells = 100000;

	function validateMatrix(matrix, startRow, startColumn, rowCount, columnCount, maximumCells = maximumRangeEditCells) {
		if (!Array.isArray(matrix) || !matrix.length || !matrix[0]?.length) throw new Error("There is no tabular data to paste");
		const width = matrix[0].length;
		if (matrix.some((row) => !Array.isArray(row) || row.length !== width)) throw new Error("The pasted range must be rectangular");
		const cells = matrix.length * width;
		if (cells > maximumCells) throw new Error(`Paste is limited to ${maximumCells.toLocaleString("en-US")} cells at a time, and this is ${cells.toLocaleString("en-US")}. Paste it in parts`);
		if (startRow < 0 || startColumn < 0 || startRow + matrix.length > rowCount || startColumn + width > columnCount) {
			throw Object.assign(new Error("The pasted cells do not fit on this sheet"), { doesNotFit: { rows: matrix.length, columns: width } });
		}
		return { rows: matrix.length, columns: width, cells };
	}

	function applyOverlayChanges(formulas, values, changes, property) {
		if (property !== "previous" && property !== "next") throw new Error("An overlay change direction is required");
		for (const change of changes) {
			delete formulas[change.key];
			delete values[change.key];
			const overlay = change[property];
			if (overlay?.kind === "formula") formulas[change.key] = overlay.value;
			if (overlay?.kind === "value") values[change.key] = overlay.value;
		}
	}

	function calculateFillTarget(bounds, row, column) {
		const overflow = {
			up: Math.max(0, bounds.startRow - row),
			down: Math.max(0, row - bounds.endRow),
			left: Math.max(0, bounds.startColumn - column),
			right: Math.max(0, column - bounds.endColumn),
		};
		const vertical = overflow.up >= overflow.down ? "up" : "down";
		const horizontal = overflow.left >= overflow.right ? "left" : "right";
		const direction = overflow[vertical] >= overflow[horizontal] ? vertical : horizontal;
		if (!overflow[direction]) return null;
		const selectionBounds = { ...bounds };
		const fillBounds = { ...bounds };
		if (direction === "up") {
			selectionBounds.startRow = row;
			fillBounds.startRow = row;
			fillBounds.endRow = bounds.startRow - 1;
		} else if (direction === "down") {
			selectionBounds.endRow = row;
			fillBounds.startRow = bounds.endRow + 1;
			fillBounds.endRow = row;
		} else if (direction === "left") {
			selectionBounds.startColumn = column;
			fillBounds.startColumn = column;
			fillBounds.endColumn = bounds.startColumn - 1;
		} else {
			selectionBounds.endColumn = column;
			fillBounds.startColumn = bounds.endColumn + 1;
			fillBounds.endColumn = column;
		}
		return { direction, fillBounds, selectionBounds };
	}

	function inferSeries(values) {
		if (!Array.isArray(values) || values.length < 2) return null;
		const numbers = values.map((value) => typeof value === "number" ? value : NaN);
		if (numbers.every(Number.isFinite)) return { kind: "number", start: numbers[0], step: numbers[1] - numbers[0] };
		const isoDate = /^\d{4}-\d{2}-\d{2}$/;
		if (!values.every((value) => typeof value === "string" && isoDate.test(value))) return null;
		const dates = values.map((value) => Date.parse(`${value}T00:00:00Z`));
		if (!dates.every(Number.isFinite) || dates.some((value, index) => new Date(value).toISOString().slice(0, 10) !== values[index])) return null;
		return { kind: "date", start: dates[0], step: dates[1] - dates[0] };
	}

	// cycleReference moves the cell reference at the caret to its next form: A1, then $A$1
	// (both fixed), A$1 (row fixed), $A1 (column fixed), then back to A1. It skips text in
	// quotes and a name followed by a bracket (LOG10(...)). It returns the new text and the span
	// of the changed reference, or null when the caret is not in a reference.
	function cycleReference(text, caret) {
		const source = String(text);
		let quoted = false;
		for (let index = 0; index < source.length; index += 1) {
			if (source[index] === '"') { quoted = !quoted; continue; }
			if (quoted) continue;
			const match = source.slice(index).match(/^(\$?)([A-Za-z]+)(\$?)(\d+)/);
			if (!match || /[A-Za-z0-9_$]/.test(source[index - 1] || "")) continue;
			const end = index + match[0].length;
			if (/[A-Za-z0-9_(]/.test(source[end] || "")) { index = end - 1; continue; }
			if (caret >= index && caret <= end) {
				const next = { "00": [1, 1], "11": [0, 1], "01": [1, 0], "10": [0, 0] }[`${match[1] ? 1 : 0}${match[3] ? 1 : 0}`];
				const reference = `${next[0] ? "$" : ""}${match[2]}${next[1] ? "$" : ""}${match[4]}`;
				return { text: source.slice(0, index) + reference + source.slice(end), start: index, end: index + reference.length };
			}
			index = end - 1;
		}
		return null;
	}

	function projectSeries(series, targetIndex) {
		if (!series) return null;
		const projected = series.start + (series.step * targetIndex);
		return series.kind === "date" ? new Date(projected).toISOString().slice(0, 10) : projected;
	}

	function seriesValue(values, targetIndex) {
		return projectSeries(inferSeries(values), targetIndex);
	}

	return { applyOverlayChanges, calculateFillTarget, cycleReference, inferSeries, maximumRangeEditCells, parseTabularText, projectSeries, seriesValue, translateFormula, translateReference, validateMatrix };
});
