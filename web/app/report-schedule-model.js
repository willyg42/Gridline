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
export function reportFacts({ format = "xlsx", sheets = [], restricted = false } = {}) {
	return [
		`Every filled cell of this sheet, where it is, as ${format === "csv" ? "a CSV file" : "an Excel file"}, and in the email.`,
		`Each run works the formulas out again on the server, reading every row of ${sheets.join(" and ")} as it is then. Nothing this browser shows is copied.`,
		"Filters and searches on those worksheets are not followed: a formula on another sheet reads every row.",
		...(restricted ? ["A cell that would use a restricted column says restricted."] : []),
	];
}
