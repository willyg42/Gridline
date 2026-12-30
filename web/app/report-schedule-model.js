// The parts of scheduling a report sheet that need no page.

export function columnLetters(index) {
	let name = "";
	for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
	return name;
}

// sheetNamesIn are the other worksheets a formula names, quoted text aside.
export function sheetNamesIn(expression) {
	const plain = String(expression || "").replace(/"(?:[^"]|"")*"/g, '""');
	const names = [];
	for (const match of plain.matchAll(/(?:'((?:[^']|'')+)'|([A-Za-z_][\w.]*))!/g)) {
		const name = match[1] === undefined ? match[2] : match[1].replaceAll("''", "'");
		if (!names.includes(name)) names.push(name);
	}
	return names;
}

const decimalsOf = (count) => (count > 0 ? `.${"0".repeat(count)}` : "");

// formatCode is a cell's format as a number format code, which the server
// writes the number with; "" leaves it as it is.
export function formatCode(format) {
	const decimals = Number.isInteger(format?.decimals) ? format.decimals : null;
	switch (format?.numberFormat) {
	case "currency":
		return `"${format.currencySymbol || "$"}"#,##0${decimalsOf(decimals ?? 2)}`;
	case "percent":
		return `0${decimalsOf(decimals ?? 1)}%`;
	case "custom":
		return format.code || "";
	case "text":
	case "date":
		return "";
	default:
		return decimals === null ? "" : `#,##0${decimalsOf(decimals)}`;
	}
}

// reportFacts is what the form says a report's schedule sends.
export function reportFacts({ format = "xlsx", sheets = [], restricted = false, pivots = false } = {}) {
	return [
		`Every filled cell of this sheet, where it is, as ${format === "csv" ? "a CSV file" : "an Excel file"}, and in the email.`,
		`Each run works the formulas out again on the server, reading every row of ${sheets.join(" and ")} as it is then. Nothing this browser shows is copied.`,
		"Filters and searches on those worksheets are not followed: a formula on another sheet reads every row.",
		...(pivots ? ["A figure from a pivot is for the same items each run (the ones its cell shows now, or the ones GETPIVOTDATA names), wherever the pivot puts them; if they are gone it says #REF!."] : []),
		...(restricted ? ["A cell that would use a restricted column says restricted."] : []),
	];
}

// reportRuleNotes say, of a report's schedule, what has changed on the tables it
// reads since, whichever sheet is showing. `now(table)` is that table as the
// workbook has it: { hidesSmallGroups, calculatedColumns }, or null.
export function reportRuleNotes(report, now) {
	const notes = [];
	for (const pivot of report?.pivots || []) {
		if (pivot.hideBelow) notes.push(`${pivot.sheet} hides small groups: its figures here are hidden as in the pivot.`);
	}
	for (const table of report?.tables || []) {
		const current = now(table);
		if (table.hidesSmallGroups || current?.hidesSmallGroups) notes.push(`A pivot of ${table.sheet} hides small groups: from this sheet only totals of all its rows and figures that pivot itself shows are given; its cells, lookups, lists and other totals by a condition read hidden.`);
		if (!current) continue;
		const definitions = (columns) => new Map((columns || []).map((column) => [column.key, JSON.stringify([column.expression, column.ranges || null])]));
		const before = definitions(table.calculatedColumns);
		const after = definitions(current.calculatedColumns);
		const changed = (table.calculatedColumns || []).filter((column) => before.get(column.key) !== after.get(column.key) && (table.columns || []).includes(column.key));
		if (changed.length) notes.push(`${changed.map((column) => column.name || column.key).join(", ")} on ${table.sheet} has changed since this was scheduled; runs still work it out as it was. Show the report sheet and choose Use this sheet.`);
	}
	return notes;
}
