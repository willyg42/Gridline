// Colours for the references in a formula being edited, as other spreadsheets
// show them: each distinct reference gets the next colour, its text is tinted
// in the formula bar, and the columns (and loaded cells) it points at carry the
// same colour. These are pure functions; formula-highlight.js paints them.

export const referenceColourCount = 6;

const columnNumber = (letters) => [...letters.toUpperCase()].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;

// Spans of text that are not references: quoted text, and names followed by
// "(" (functions such as LOG10).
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
	if (start >= 0) spans.push([start, text.length]);
	return spans;
}

// formulaReferences finds the cell, range and whole-column references in a
// cell formula (=SUM(B2:B10)*C3) and gives each distinct one a colour index.
// Each entry has the text, where it is, the colour, the columns and rows it
// covers (0-based columns, 1-based rows as written) and, for another
// worksheet's cells, that worksheet's name.
export function formulaReferences(text) {
	const source = String(text || "");
	if (!source.startsWith("=")) return [];
	const quoted = quotedSpans(source);
	const inQuotes = (at) => quoted.some(([start, end]) => at >= start && at <= end);
	const colours = new Map();
	const found = [];
	const pattern = /(?<![A-Za-z0-9_.$'!])(?:(?:'((?:[^']|'')+)'|([A-Za-z_][\w.]*))!)?(?:\$?([A-Za-z]{1,3})\$?(\d+)(?::\$?([A-Za-z]{1,3})\$?(\d+))?|\$?([A-Za-z]{1,3}):\$?([A-Za-z]{1,3}))(?![A-Za-z0-9_(])/g;
	for (const match of source.matchAll(pattern)) {
		if (inQuotes(match.index)) continue;
		const [whole, quotedSheet, plainSheet, firstLetters, startRow = 1, lastLetters, lastRow, wholeFirst, wholeLast] = match;
		const startLetters = firstLetters ?? wholeFirst;
		const endLetters = lastLetters ?? wholeLast ?? startLetters;
		const endRow = lastRow ?? (wholeFirst ? Infinity : startRow);
		const sheet = quotedSheet?.replaceAll("''", "'") ?? plainSheet;
		const key = whole.replace(/\$/g, "").toUpperCase();
		if (!colours.has(key)) colours.set(key, colours.size % referenceColourCount);
		const first = columnNumber(startLetters);
		const last = columnNumber(endLetters);
		found.push({
			text: whole,
			start: match.index,
			end: match.index + whole.length,
			colour: colours.get(key),
			columns: { first: Math.min(first, last), last: Math.max(first, last) },
			rows: { first: Math.min(Number(startRow), Number(endRow)), last: Math.max(Number(startRow), Number(endRow)) },
			...(sheet === undefined ? {} : { sheet }),
		});
	}
	return found;
}

// columnReferences finds the [Column name] references in a calculated-column
// formula. columns are the grid's visible columns, in order; a reference to one
// that is hidden is still coloured in the text.
export function columnReferences(text, columns) {
	const source = String(text || "");
	const quoted = quotedSpans(source);
	const colours = new Map();
	const found = [];
	for (const match of source.matchAll(/\[([^\]]+)\]/g)) {
		if (quoted.some(([start, end]) => match.index >= start && match.index <= end)) continue;
		const name = match[1].trim().toLocaleLowerCase();
		if (!colours.has(name)) colours.set(name, colours.size % referenceColourCount);
		const at = columns.findIndex((column) => column.key.toLocaleLowerCase() === name || String(column.label || "").toLocaleLowerCase() === name);
		found.push({ text: match[0], start: match.index, end: match.index + match[0].length, colour: colours.get(name), columns: { first: at, last: at }, rows: { first: 1, last: Infinity } });
	}
	return found;
}

// referencedColumns maps each column index a formula points at to the colour
// of the first reference that covers it.
export function referencedColumns(references) {
	const columns = new Map();
	for (const reference of references) {
		for (let column = reference.columns.first; column <= reference.columns.last && column - reference.columns.first < 200; column += 1) {
			if (!columns.has(column)) columns.set(column, reference.colour);
		}
	}
	return columns;
}

// referenceColourFor is the colour of a cell (0-based column, 1-based row
// number across the whole result), or null.
export function referenceColourFor(references, column, rowNumber) {
	const reference = references.find((candidate) => column >= candidate.columns.first && column <= candidate.columns.last && rowNumber >= candidate.rows.first && rowNumber <= candidate.rows.last);
	return reference ? reference.colour : null;
}
