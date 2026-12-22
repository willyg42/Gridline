// Find in the loaded rows: which cells contain some text, and which match comes
// next. Pure, so it can be tested without a page. Only rows already on screen
// are searched; the search box above the grid searches the whole table.

export const maximumFindMatches = 5000;

// findMatches lists the matching cells in reading order: row by row, left to
// right. textAt(row, column) is what the cell shows. The list stops at the
// maximum, and `capped` says so.
export function findMatches({ rowCount, columnCount, textAt, query }) {
	const needle = String(query || "").trim().toLowerCase();
	if (!needle) return { matches: [], capped: false };
	const matches = [];
	for (let row = 0; row < rowCount; row += 1) {
		for (let column = 0; column < columnCount; column += 1) {
			const text = textAt(row, column);
			if (text === null || text === undefined) continue;
			if (String(text).toLowerCase().includes(needle)) {
				if (matches.length >= maximumFindMatches) return { matches, capped: true };
				matches.push({ row, column });
			}
		}
	}
	return { matches, capped: false };
}

// stepMatch is the index of the next (or previous) match, wrapping around.
// Starting from a cell that is not a match picks the first one after it.
export function stepMatch(matches, from, direction) {
	if (!matches.length) return -1;
	const after = (match) => match.row > from.row || (match.row === from.row && match.column > from.column);
	if (direction >= 0) {
		const index = matches.findIndex(after);
		return index < 0 ? 0 : index;
	}
	for (let index = matches.length - 1; index >= 0; index -= 1) {
		const match = matches[index];
		if (match.row < from.row || (match.row === from.row && match.column < from.column)) return index;
	}
	return matches.length - 1;
}

// findStatus is the short text beside the box: "3 of 12", "No matches", or a
// note that the loaded rows come first.
export function findStatus({ query, count, index, capped }) {
	if (!String(query || "").trim()) return "Loaded rows first, then Enter searches the whole table";
	if (!count) return "No matches in the loaded rows";
	return `${index + 1} of ${count}${capped ? "+" : ""}`;
}

// matchAfter is the index of the next (or previous) match from a cell, without
// wrapping around: -1 when the loaded rows hold no further match that way.
export function matchAfter(matches, from, direction) {
	if (direction >= 0) return matches.findIndex((match) => match.row > from.row || (match.row === from.row && match.column > from.column));
	for (let index = matches.length - 1; index >= 0; index -= 1) {
		const match = matches[index];
		if (match.row < from.row || (match.row === from.row && match.column < from.column)) return index;
	}
	return -1;
}

// wholeTableStatus is the text beside the box after a search beyond the
// loaded rows.
export function wholeTableStatus({ found, exact, row, scanned, wrapped }) {
	const rows = (value) => Number(value).toLocaleString("en-US");
	if (found) return wrapped ? `Row ${rows(row)}, from the ${wrapped} again` : `Row ${rows(row)}`;
	if (!exact) return `No match in the next ${rows(scanned)} rows. Enter keeps looking`;
	return "No matches in the whole table";
}
