// What formulas on a sheet have worked out, kept until something they read
// changes. It holds, in one map that clearing empties, each formula cell's
// value and the values of each range they read, so a range that a thousand
// lookups search is read once and searched through one index (the engine keeps
// that with the range's values). Each entry says which cells it read, so an
// edit drops only what depends on the cells edited. Pure functions over the map.
//
// An entry: { value or values, at (its own cell, { row, column }), reads (the
// blocks of cells read, { top, bottom, left, right }), elsewhere (it read
// something other than this sheet's cells), clean (no cycle was met) }.

// changedCells is the cells that changed, by column, for asking whether a
// block holds any of them.
function changedCells(cells) {
	const columns = new Map();
	const add = ({ row, column }) => {
		const known = columns.get(column);
		if (!known) columns.set(column, { first: row, last: row, rows: new Set([row]) });
		else {
			known.first = Math.min(known.first, row);
			known.last = Math.max(known.last, row);
			known.rows.add(row);
		}
	};
	cells.forEach(add);
	const inColumn = ({ first, last, rows }, { top, bottom }) => {
		if (first > bottom || last < top) return false;
		if (first >= top || last <= bottom) return true;
		for (const row of rows) if (row >= top && row <= bottom) return true;
		return false;
	};
	return {
		add,
		in: (block) => {
			for (const [column, changed] of columns) if (column >= block.left && column <= block.right && inColumn(changed, block)) return true;
			return false;
		},
	};
}

// dropDependents forgets every value that read one of the cells changed, those
// that read these in turn, and what the changed cells held themselves.
export function dropDependents(cache, cells) {
	const changed = changedCells(cells);
	const own = new Set(cells.map(({ row, column }) => `${row}:${column}`));
	for (const [key, entry] of cache) if (entry.at && own.has(`${entry.at.row}:${entry.at.column}`)) cache.delete(key);
	for (let again = true; again;) {
		again = false;
		for (const [key, entry] of cache) {
			if (!entry.reads.some(changed.in)) continue;
			cache.delete(key);
			if (!entry.at) continue;
			changed.add(entry.at);
			again = true;
		}
	}
}

// dropElsewhere forgets what read more than this sheet's own cells: another
// sheet, a whole table's total, today's date.
export function dropElsewhere(cache) {
	for (const [key, entry] of cache) if (entry.elsewhere) cache.delete(key);
}
