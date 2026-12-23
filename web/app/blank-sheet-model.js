// A blank sheet: a worksheet of empty cells to type into, such as a quota table
// or a budget, kept with the workbook and never read from or written to the
// warehouse. Its page is made here in the browser, so typing, formulas, formats,
// copy and paste work as on any worksheet. Pure functions over plain data.

// blankSheetSource marks a worksheet's table as a blank sheet. It is not a
// warehouse identifier (those are DATABASE.SCHEMA.TABLE), and is never sent.
export const blankSheetSource = "gridline:sheet";
export const blankSheetRowCount = 1000;
export const blankSheetColumnCount = 26;

export const isBlankSheetSource = (source) => source === blankSheetSource;

// columnLetter is the letter heading of a column: 0 is A, 25 is Z.
const columnLetter = (index) => String.fromCharCode(65 + index);

// blankSheetPage is the page a blank sheet shows: columns A to Z of a general
// type (a number is a number, anything else text) over empty rows, each row
// known by its number so what is typed stays in its cell.
export function blankSheetPage() {
	const columns = Array.from({ length: blankSheetColumnCount }, (_, index) => ({
		key: columnLetter(index), label: columnLetter(index), type: "general", width: 100, sortable: false,
	}));
	return {
		columns,
		availableColumns: columns,
		rows: Array.from({ length: blankSheetRowCount }, () => ({})),
		rowIds: Array.from({ length: blankSheetRowCount }, (_, index) => `sheet:${index + 1}`),
		source: { identifier: blankSheetSource, database: "", schema: "", table: "Blank sheet" },
		approximateRows: blankSheetRowCount,
		queryId: "",
		elapsedMs: 0,
		warehouse: "",
		countMode: "exact",
		supportsWarehouseFormulas: false,
	};
}

// generalValue is what a cell of a general column holds for typed text: a
// number when the text reads as one (1,250, $1,250.50, (40), 30%), otherwise
// the text itself.
export function generalValue(text) {
	let value = String(text ?? "").trim();
	if (!value) return String(text ?? "");
	let negative = false;
	if (/^\(.*\)$/.test(value)) { negative = true; value = value.slice(1, -1).trim(); }
	const percent = value.endsWith("%");
	if (percent) value = value.slice(0, -1).trim();
	value = value.replace(/^[-+]?\$/, (sign) => sign.replace("$", "")).replace(/,(?=\d{3}(\D|$))/g, "");
	if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(value)) return String(text);
	const number = Number(value) * (negative ? -1 : 1);
	return percent ? Number((number / 100).toPrecision(15)) : number;
}
