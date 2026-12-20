// Marking the part of a cell that matched the search. The warehouse matches the
// search text anywhere in a value, ignoring case, so the highlight does the same
// on the text the cell shows.

// splitMatches cuts text into pieces, flagging the ones equal to term (ignoring
// case). It returns [] when there is nothing to mark.
export function splitMatches(text, term) {
	const needle = String(term || "").trim().toLowerCase();
	const haystack = String(text ?? "");
	if (!needle || !haystack.toLowerCase().includes(needle)) return [];
	const lower = haystack.toLowerCase();
	const pieces = [];
	let from = 0;
	for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, from)) {
		if (at > from) pieces.push({ text: haystack.slice(from, at), match: false });
		pieces.push({ text: haystack.slice(at, at + needle.length), match: true });
		from = at + needle.length;
	}
	if (from < haystack.length) pieces.push({ text: haystack.slice(from), match: false });
	return pieces;
}

// searchesColumn is whether the search looks in this column: none chosen means all.
export function searchesColumn(searchColumns, key) {
	return !searchColumns?.length || searchColumns.includes(key);
}

// highlightCell marks the matching text in a cell that shows plain text.
export function highlightCell(cell, term, createMark) {
	if (cell.children?.length) return;
	const pieces = splitMatches(cell.textContent, term);
	if (!pieces.length) return;
	cell.replaceChildren(...pieces.map((piece) => {
		if (!piece.match) return piece.text;
		const mark = createMark();
		mark.className = "search-match";
		mark.textContent = piece.text;
		return mark;
	}));
}
