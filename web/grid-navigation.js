(function (root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlineNavigation = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
	function columnLettersToIndex(letters) {
		let value = 0;
		for (const letter of letters.toUpperCase()) value = (value * 26) + letter.charCodeAt(0) - 64;
		return value - 1;
	}

	function columnIndexToLetters(index) {
		let value = index + 1;
		let result = "";
		while (value > 0) {
			value -= 1;
			result = String.fromCharCode(65 + (value % 26)) + result;
			value = Math.floor(value / 26);
		}
		return result;
	}

	function parseCell(value) {
		const match = value.replaceAll("$", "").match(/^([A-Za-z]+)(\d+)$/);
		if (!match) return null;
		const row = Number(match[2]);
		if (!Number.isSafeInteger(row) || row < 1) return null;
		return { row, column: columnLettersToIndex(match[1]) };
	}

	function parseGoToReference(input) {
		const value = String(input || "").trim();
		if (/^\d+$/.test(value)) {
			const row = Number(value);
			if (!Number.isSafeInteger(row) || row < 1) throw new Error("Enter a row number or cell reference such as A250000");
			return { startRow: row, endRow: row, startColumn: null, endColumn: null, normalized: String(row) };
		}
		const parts = value.split(":");
		if (parts.length > 2) throw new Error("Enter a row number, cell, or range such as A250000:F250100");
		const start = parseCell(parts[0]);
		const end = parseCell(parts[1] || parts[0]);
		if (!start || !end) throw new Error("Enter a row number, cell, or range such as A250000:F250100");
		const startRow = Math.min(start.row, end.row);
		const endRow = Math.max(start.row, end.row);
		const startColumn = Math.min(start.column, end.column);
		const endColumn = Math.max(start.column, end.column);
		const first = `${columnIndexToLetters(startColumn)}${startRow}`;
		const last = `${columnIndexToLetters(endColumn)}${endRow}`;
		return { startRow, endRow, startColumn, endColumn, normalized: first === last ? first : `${first}:${last}` };
	}

	// columnNamed is the index of the column whose heading is the text typed,
	// ignoring case and spaces at the ends, or -1: Go to "Net sales" goes to
	// that column. A cell reference is read first, so "B12" is never a name.
	// columnMatches are the columns whose heading matches typed text, best
	// first: the exact name, then names that start with it ("transac" for
	// Transactions), then names with a word that starts with it ("sales" for
	// Net sales), then names that contain it; left to right within each.
	function columnMatches(input, labels) {
		const wanted = String(input || "").trim().toLowerCase();
		if (!wanted) return [];
		const names = (labels || []).map((label) => String(label || "").trim().toLowerCase());
		const rank = (name) => {
			if (name === wanted) return 0;
			if (name.startsWith(wanted)) return 1;
			if (name.split(/[^a-z0-9%#]+/).some((word) => word.startsWith(wanted))) return 2;
			return name.includes(wanted) ? 3 : -1;
		};
		return names.map((name, index) => ({ index, rank: rank(name) })).filter((match) => match.rank >= 0).sort((a, b) => a.rank - b.rank || a.index - b.index).map((match) => match.index);
	}

	// columnNamed is the best column for typed text, or -1.
	function columnNamed(input, labels) {
		return columnMatches(input, labels)[0] ?? -1;
	}

	return { columnIndexToLetters, columnLettersToIndex, columnMatches, columnNamed, parseGoToReference };
});
