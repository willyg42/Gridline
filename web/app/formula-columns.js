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
const sheetPrefixPattern = /^(?:'((?:[^']|'')+)'|([A-Za-z_][\w.]*))!/;

// sheetKey is how a sheet's name is compared: unquoted, in lower case.
export const sheetKey = (name) => String(name || "").trim().toLowerCase();

// mapColumnLetters walks a formula the way the formula tokenizer reads it and
// hands each column's letters in a cell, range or whole-column reference to
// `change`, which returns the letters to write in their place. A reference to
// another sheet ('Worksheet 1'!E:E) is that sheet's columns: its letters go to
// `changeSheet(sheet, letters)` instead, and are kept when there is none.
// `changePrefix(sheet, prefix)` may write another name before the !.
export function mapColumnLetters(expression, change, changeSheet = (sheet, letters) => letters, changePrefix = (sheet, prefix) => prefix) {
	const text = String(expression);
	let output = "";
	let index = 0;
	while (index < text.length) {
		const rest = text.slice(index);
		const prefix = text[index - 1] && /[A-Za-z0-9_.']/.test(text[index - 1]) ? null : rest.match(sheetPrefixPattern);
		if (prefix) {
			const sheet = prefix[1] !== undefined ? prefix[1].replaceAll("''", "'") : prefix[2];
			const after = rest.slice(prefix[0].length);
			const cell = after.match(cellPattern);
			const columns = after.match(columnsPattern);
			output += changePrefix(sheet, prefix[0]);
			index += prefix[0].length;
			if (columns) {
				output += `${columns[1]}${changeSheet(sheet, columns[2].toUpperCase())}:${columns[3]}${changeSheet(sheet, columns[4].toUpperCase())}`;
				index += columns[0].length;
			} else if (cell && !/^[A-Za-z0-9_]/.test(after[cell[0].length] || "")) {
				// A cell or a range of cells: B2, or B2:C9 with the end's letters too.
				let written = cell[1] + changeSheet(sheet, cell[2].toUpperCase()) + cell[3];
				let used = cell[0].length;
				const end = after.slice(used).match(/^:(\$?)([A-Za-z]+)(\$?\d+)/);
				if (end) {
					written += `:${end[1]}${changeSheet(sheet, end[2].toUpperCase())}${end[3]}`;
					used += end[0].length;
				}
				output += written;
				index += used;
			}
			continue;
		}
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

// sheetColumnLettersOf lists another sheet's column letters a formula refers
// to, by sheet: { "worksheet 1": ["E"] }.
export function sheetColumnLettersOf(expression) {
	const found = {};
	mapColumnLetters(expression, (letters) => letters, (sheet, letters) => {
		(found[sheetKey(sheet)] ||= new Set()).add(letters);
		return letters;
	});
	return Object.fromEntries(Object.entries(found).map(([sheet, letters]) => [sheet, [...letters]]));
}

// sheetColumnKeysFor is which column each other sheet's letter meant when the
// formula was written: { "worksheet 1": { E: "net_sales" } }. `keysForSheet`
// gives a sheet's column keys on screen in order, or null when not known; a
// sheet not known is left out, to be bound once it is.
export function sheetColumnKeysFor(expression, keysForSheet, known = {}) {
	const bound = {};
	for (const [sheet, letters] of Object.entries(sheetColumnLettersOf(expression))) {
		if (known[sheet]) {
			bound[sheet] = known[sheet];
			continue;
		}
		const keys = keysForSheet(sheet);
		if (!keys) continue;
		bound[sheet] = Object.fromEntries(letters.filter((found) => keys[lettersToIndex(found)] !== undefined).map((found) => [found, keys[lettersToIndex(found)]]));
	}
	return bound;
}

// relabelSheetColumns brings a formula's references to other sheets up to
// date with those sheets' columns, as relabelFormula does for its own: when
// Order ID is hidden there, 'Worksheet 1'!E:E (Net sales) becomes D:D. A
// column no longer shown there marks the formula `sheetMissing` (#REF!) and
// leaves it as written. It returns the same record when nothing changed.
export function relabelSheetColumns(record, keysForSheet) {
	if (!record?.expression) return record;
	const sheetColumns = sheetColumnKeysFor(record.expression, keysForSheet, record.sheetColumns || {});
	const change = {};
	let moved = false;
	let missing = false;
	for (const [sheet, letters] of Object.entries(sheetColumns)) {
		const keys = keysForSheet(sheet);
		if (!keys) continue;
		const position = new Map(keys.map((key, index) => [key, index]));
		change[sheet] = {};
		for (const [found, key] of Object.entries(letters)) {
			const now = position.has(key) ? indexToLetters(position.get(key)) : null;
			if (now === null) missing = true;
			else if (now !== found) moved = true;
			change[sheet][found] = now;
		}
	}
	const sameBindings = JSON.stringify(sheetColumns) === JSON.stringify(record.sheetColumns || {});
	if (missing) return record.sheetMissing && sameBindings ? record : { ...record, sheetColumns, sheetMissing: true };
	if (!moved) return sameBindings && !record.sheetMissing ? record : { ...record, sheetColumns, sheetMissing: false };
	const expression = mapColumnLetters(record.expression, (letters) => letters, (sheet, letters) => change[sheetKey(sheet)]?.[letters] ?? letters);
	const relabelled = Object.fromEntries(Object.entries(sheetColumns).map(([sheet, letters]) => [sheet, Object.fromEntries(Object.entries(letters).map(([found, key]) => [change[sheet]?.[found] ?? found, key]))]));
	return { ...record, expression, sheetColumns: relabelled, sheetMissing: false };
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
