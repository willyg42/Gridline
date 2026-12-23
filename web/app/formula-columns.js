// Formulas refer to columns by letter, but a letter is only a position: moving,
// hiding or adding a column changes which column F is. A formula record
// therefore also remembers which column each letter meant when it was written
// (`columns`: letters -> column key), and is relabelled when the columns on
// screen change, so =SUM(F:F) becomes =SUM(G:G) when Transactions moves to G.
// A formula whose column is no longer shown is #REF! until it is shown again.

export function lettersToIndex(letters) {
	return [...letters.toUpperCase()].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

export function indexToLetters(index) {
	let letters = "";
	for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) letters = String.fromCharCode(65 + ((value - 1) % 26)) + letters;
	return letters;
}

const numberPattern = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
const cellPattern = /^(\$?)([A-Za-z]+)(\$?\d+)/;
const columnsPattern = /^(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![A-Za-z0-9_])/;
const identifierPattern = /^[A-Za-z_][A-Za-z0-9_]*/;

// mapColumnLetters walks a formula the way the formula tokenizer reads it and
// hands each column's letters in a cell, range or whole-column reference to
// `change`, which returns the letters to write in their place.
export function mapColumnLetters(expression, change) {
	const text = String(expression);
	let output = "";
	let index = 0;
	while (index < text.length) {
		const rest = text.slice(index);
		if (text[index] === '"') {
			let end = index + 1;
			while (end < text.length && !(text[end] === '"' && text[end + 1] !== '"')) end += text[end] === '"' ? 2 : 1;
			output += text.slice(index, end + 1);
			index = end + 1;
			continue;
		}
		const number = rest.match(numberPattern);
		if (number) {
			output += number[0];
			index += number[0].length;
			continue;
		}
		const cell = rest.match(cellPattern);
		if (cell && !/^[A-Za-z0-9_]/.test(rest[cell[0].length] || "")) {
			output += cell[1] + change(cell[2].toUpperCase()) + cell[3];
			index += cell[0].length;
			continue;
		}
		const columns = rest.match(columnsPattern);
		if (columns) {
			output += `${columns[1]}${change(columns[2].toUpperCase())}:${columns[3]}${change(columns[4].toUpperCase())}`;
			index += columns[0].length;
			continue;
		}
		const identifier = rest.match(identifierPattern);
		if (identifier) {
			output += identifier[0];
			index += identifier[0].length;
			continue;
		}
		output += text[index];
		index += 1;
	}
	return output;
}

// columnLettersOf lists the column letters a formula refers to, upper case.
export function columnLettersOf(expression) {
	const letters = new Set();
	mapColumnLetters(expression, (found) => { letters.add(found); return found; });
	return [...letters];
}

// columnKeysFor is the `columns` map of a formula written against `keys`, the
// column keys on screen in order. Letters past the last column are left out.
export function columnKeysFor(expression, keys) {
	const columns = {};
	for (const letters of columnLettersOf(expression)) {
		const key = keys[lettersToIndex(letters)];
		if (key !== undefined) columns[letters] = key;
	}
	return columns;
}

const referenceKey = /^([A-Z]+)(\d+)$/;

// relabelFormula brings a formula record up to date with `keys`, the column
// keys on screen in order. It returns the record to keep: the same one when
// nothing moved, otherwise a copy with the letters rewritten in its text, its
// `columns` map, and the keys of its cell and range bindings. When a column it
// refers to is not on screen it is marked `missing` and left as written, so it
// comes back unchanged when the column does.
export function relabelFormula(record, keys) {
	if (!record?.columns) return record;
	const position = new Map(keys.map((key, index) => [key, index]));
	const letterFor = (key) => (position.has(key) ? indexToLetters(position.get(key)) : null);
	const change = {};
	let moved = false;
	let missing = false;
	for (const [letters, key] of Object.entries(record.columns)) {
		const now = letterFor(key);
		if (now === null) missing = true;
		else if (now !== letters) moved = true;
		change[letters] = now;
	}
	if (missing) return record.missing ? record : { ...record, missing: true };
	// Cells bound through a name are relabelled from their own columns, as the
	// name's letters are not in the formula's text.
	const bindings = {};
	for (const [reference, binding] of Object.entries(record.bindings || {})) {
		const parts = reference.match(referenceKey);
		const now = parts ? letterFor(binding.columnKey) : null;
		const relabelled = now ? `${now}${parts[2]}` : reference;
		if (relabelled !== reference) moved = true;
		bindings[relabelled] = binding;
	}
	const ranges = {};
	for (const [reference, cells] of Object.entries(record.ranges || {})) {
		const [start, end] = reference.split(":").map((part) => part.match(referenceKey));
		const first = start && cells.length ? letterFor(cells[0].columnKey) : null;
		const last = end && cells.length ? letterFor(cells.at(-1).columnKey) : null;
		const relabelled = first && last ? `${first}${start[2]}:${last}${end[2]}` : reference;
		if (relabelled !== reference) moved = true;
		ranges[relabelled] = cells;
	}
	if (!moved) return record.missing ? { ...record, missing: false } : record;
	const rename = (letters) => change[letters] ?? letters;
	const columns = Object.fromEntries(Object.entries(record.columns).map(([letters, key]) => [change[letters], key]));
	return { ...record, expression: mapColumnLetters(record.expression, rename), columns, bindings, ranges, missing: false };
}

// cellsAsColumnNames rewrites the single cells a calculated column's formula
// names by letter, such as =E2/F2, as the columns they sit in: [Net sales] /
// [Transactions]. A calculated column works out every row of the table, so,
// as with a formula filled down a sheet, E2 means this row's E whatever row
// it was typed on. `columns` are the columns on screen in order ({key, label}).
// Ranges, whole columns, text, names in brackets and functions such as LOG10(
// are left as written. It returns the formula and the cells it changed.
export function cellsAsColumnNames(expression, columns) {
	const text = String(expression ?? "");
	const changed = [];
	let output = "";
	let index = 0;
	while (index < text.length) {
		const character = text[index];
		if (character === '"') {
			let end = index + 1;
			while (end < text.length && !(text[end] === '"' && text[end + 1] !== '"')) end += text[end] === '"' ? 2 : 1;
			output += text.slice(index, end + 1);
			index = end + 1;
			continue;
		}
		if (character === "[") {
			const end = text.indexOf("]", index);
			const stop = end < 0 ? text.length : end + 1;
			output += text.slice(index, stop);
			index = stop;
			continue;
		}
		const rest = text.slice(index);
		const before = index > 0 ? text[index - 1] : "";
		const cell = /^[A-Za-z0-9_.:$]$/.test(before) ? null : rest.match(/^\$?([A-Za-z]{1,3})\$?(\d+)(?![A-Za-z0-9_:(])/);
		const afterCell = cell ? rest.slice(cell[0].length).trimStart() : "";
		const column = cell && !afterCell.startsWith("(") && !afterCell.startsWith(":") ? columns[lettersToIndex(cell[1])] : null;
		if (column && column.label && !String(column.label).includes("]")) {
			output += `[${column.label}]`;
			changed.push({ reference: cell[0].toUpperCase().replaceAll("$", ""), label: column.label, key: column.key });
			index += cell[0].length;
			continue;
		}
		const word = rest.match(/^[A-Za-z0-9_.]+/);
		const length = word ? word[0].length : 1;
		output += rest.slice(0, length);
		index += length;
	}
	return { expression: output, changed };
}
