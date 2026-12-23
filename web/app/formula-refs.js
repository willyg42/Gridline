// Resolving cell and range references inside a worksheet formula to values.
// The grid-specific pieces (how to read a cell, how a row is identified, how a
// reference is parsed) are passed in as a context, so this stays pure.
//
// context: {
//   parseCellReference(reference) -> { globalRow, column },
//   pageRowNumbers: loaded rows' 1-based result row numbers,
//   columnCount, rowCount,
//   rowIdentity(rowIndex) -> stable row id,
//   getCellValue(row, column, stack) -> value,
// }
// A formula may carry `bindings` (reference -> { rowId, columnKey }) and `ranges`
// (range text -> [binding]) that pin references to specific source rows.

export function normalizeReference(reference) {
	return reference.replaceAll("$", "").toUpperCase();
}

// localCoordinates finds a reference among the currently loaded rows.
export function localCoordinates(reference, context) {
	const parsed = context.parseCellReference(reference);
	const row = context.pageRowNumbers.indexOf(parsed.globalRow);
	if (row < 0 || parsed.column < 0 || parsed.column >= context.columnCount) throw new Error("#REF!");
	return { row, column: parsed.column };
}

// coordinatesForBinding finds the loaded cell a binding was pinned to.
export function coordinatesForBinding(binding, context, columns) {
	let row = -1;
	for (let index = 0; index < context.rowCount; index += 1) {
		// A binding saved before the view left out the columns shown has the older identity.
		if (context.rowIdentity(index) === binding.rowId || context.legacyRowIdentity?.(index) === binding.rowId) { row = index; break; }
	}
	const column = columns.findIndex((candidate) => candidate.key === binding.columnKey);
	if (row < 0 || column < 0) throw new Error("#REF!");
	return { row, column };
}

function readCell(context, row, column, stack) {
	const value = context.getCellValue(row, column, stack);
	if (typeof value === "string" && value.startsWith("#")) throw new Error(value);
	return value;
}

// referenceCoordinates is the loaded row and column a reference points at.
export function referenceCoordinates(reference, formula, context, columns) {
	const normalized = normalizeReference(reference);
	return formula.bindings?.[normalized]
		? coordinatesForBinding(formula.bindings[normalized], context, columns)
		: localCoordinates(reference, context);
}

export function resolveReference(reference, stack, formula, context, columns) {
	const coordinates = referenceCoordinates(reference, formula, context, columns);
	return readCell(context, coordinates.row, coordinates.column, stack);
}

export function resolveRange(startReference, endReference, stack, formula, context, columns) {
	const rangeKey = `${normalizeReference(startReference)}:${normalizeReference(endReference)}`;
	const boundCells = formula.ranges?.[rangeKey];
	const values = [];
	if (boundCells) {
		for (const binding of boundCells) {
			const { row, column } = coordinatesForBinding(binding, context, columns);
			values.push(readCell(context, row, column, stack));
		}
		return values;
	}
	const start = localCoordinates(startReference, context);
	const end = localCoordinates(endReference, context);
	for (let row = Math.min(start.row, end.row); row <= Math.max(start.row, end.row); row += 1) {
		for (let column = Math.min(start.column, end.column); column <= Math.max(start.column, end.column); column += 1) {
			values.push(readCell(context, row, column, stack));
		}
	}
	return values;
}
