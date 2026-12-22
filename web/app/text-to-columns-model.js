// Text to columns, the rules without the page: how a value splits, how many
// columns the loaded rows suggest, and the calculated-column formulas that
// split every row in the warehouse.
export const maximumSplitColumns = 10;

export const separators = [
	{ id: "comma", label: "Comma", text: "," },
	{ id: "space", label: "Space", text: " " },
	{ id: "hyphen", label: "Hyphen", text: "-" },
	{ id: "slash", label: "Slash", text: "/" },
	{ id: "semicolon", label: "Semicolon", text: ";" },
	{ id: "pipe", label: "Pipe", text: "|" },
	{ id: "other", label: "Other", text: "" },
];

// splitValue is what each new column shows for one value: a piece per
// column, the last keeping the rest of the text, blank where there is none.
export function splitValue(value, separator, count) {
	if (value === null || value === undefined || value === "") return Array(count).fill("");
	const parts = String(value).split(separator);
	return Array.from({ length: count }, (_, index) => {
		if (index === count - 1) return parts.slice(index).join(separator);
		return parts[index] ?? "";
	});
}

// suggestedCount is the most pieces any loaded value splits into, at least
// two and at most maximumSplitColumns.
export function suggestedCount(values, separator) {
	if (!separator) return 2;
	const most = values.reduce((count, value) => Math.max(count, value === null || value === undefined ? 0 : String(value).split(separator).length), 0);
	return Math.min(maximumSplitColumns, Math.max(2, most));
}

const quoted = (text) => `"${String(text).replaceAll('"', '""')}"`;

// splitFormulas writes one formula per new column. The first takes the text
// before the first separator (all of it when there is none), the middle ones
// the piece between two, and the last everything after, so nothing is lost
// on rows with more pieces than columns.
export function splitFormulas(columnLabel, separator, count) {
	const source = `[${columnLabel}]`;
	const delimiter = quoted(separator);
	return Array.from({ length: count }, (_, index) => {
		if (index === 0) return `=TEXTBEFORE(${source}, ${delimiter}, 1, 0, 1)`;
		if (index === count - 1) return `=TEXTAFTER(${source}, ${delimiter}, ${index})`;
		return `=TEXTBEFORE(TEXTAFTER(${source}, ${delimiter}, ${index}), ${delimiter}, 1, 0, 1)`;
	});
}

// splitColumnNames names the new columns after the source, skipping names
// already taken (compared ignoring case).
export function splitColumnNames(columnLabel, count, taken) {
	const used = new Set(taken.map((name) => name.toLocaleLowerCase()));
	const names = [];
	for (let part = 1; names.length < count; part += 1) {
		const name = `${columnLabel} ${part}`;
		if (used.has(name.toLocaleLowerCase())) continue;
		used.add(name.toLocaleLowerCase());
		names.push(name);
	}
	return names;
}
