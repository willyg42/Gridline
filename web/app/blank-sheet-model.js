// A blank sheet: a worksheet of empty cells to type into, such as a quota table
// or a budget, kept with the workbook and never read from or written to the
// warehouse. Its page is made here in the browser, so typing, formulas, formats,
// copy and paste work as on any worksheet. Pure functions over plain data.

// blankSheetSource marks a worksheet's table as a blank sheet. It is not a
// warehouse identifier (those are DATABASE.SCHEMA.TABLE), and is never sent.
export const blankSheetSource = "gridline:sheet";
export const blankSheetRowCount = 1000;
export const blankSheetColumnCount = 26;
// A paste makes the sheet longer or wider, up to these: twice the rows the
// largest paste holds, and columns A to ZZ.
export const maximumBlankSheetRows = 200_000;
export const maximumBlankSheetColumns = 702;
// Empty rows kept below the last one in use, to go on typing in.
const spareRows = 100;

export const isBlankSheetSource = (source) => source === blankSheetSource;

// columnLetter is the letter heading of a column: 0 is A, 25 is Z, 26 is AA.
export const columnLetter = (index) => (index < 26 ? "" : String.fromCharCode(64 + Math.floor(index / 26))) + String.fromCharCode(65 + (index % 26));

// placeOf is the row (from 1) and column (from 0) of a cell's key, or null.
export function placeOf(key) {
	const match = /^sheet:(\d+)\u001f([A-Z]{1,2})$/.exec(key);
	if (!match) return null;
	return { row: Number(match[1]), column: match[2].length === 1 ? match[2].charCodeAt(0) - 65 : (match[2].charCodeAt(0) - 64) * 26 + match[2].charCodeAt(1) - 65 };
}

// lastPlace is the last row and the last column among these cells' keys.
function lastPlace(keys, used = () => true) {
	const last = { row: 0, column: -1 };
	for (const key of keys) {
		const place = used(key) ? placeOf(key) : null;
		if (!place) continue;
		if (place.row > last.row) last.row = place.row;
		if (place.column > last.column) last.column = place.column;
	}
	return last;
}

// lastUsedCell is where a blank sheet's content ends, for Ctrl+End: the last
// row and the last column with a value or a formula. { row: 0, column: -1 }
// when it is empty.
export function lastUsedCell({ values = {}, formulas = {} }) {
	const typed = lastPlace(Object.keys(values), (key) => values[key] !== "");
	const worked = lastPlace(Object.keys(formulas));
	return { row: Math.max(typed.row, worked.row), column: Math.max(typed.column, worked.column) };
}

// blankSheetSize is how large a sheet that holds these cells is shown: A to Z
// over a thousand rows, or as far as its cells go, with a few rows to spare.
export function blankSheetSize(keys) {
	const { row, column } = lastPlace(keys);
	return {
		rows: Math.min(maximumBlankSheetRows, row > blankSheetRowCount - spareRows ? Math.max(row, blankSheetRowCount) + spareRows : blankSheetRowCount),
		columns: Math.min(maximumBlankSheetColumns, Math.max(blankSheetColumnCount, column + 1)),
	};
}

// sizeOfSheet is that size for a sheet as it is kept, with its formats and notes.
export const sizeOfSheet = (table) => blankSheetSize([table?.values, table?.formulas, table?.formats, table?.notes].flatMap((store) => Object.keys(store || {})));

// blankSheetPage is the page a blank sheet shows: columns A to Z (or as many
// as its cells take) of a general type (a number is a number, anything else text) over empty rows, each row
// known by its number so what is typed stays in its cell.
export function blankSheetPage({ rows: rowCount, columns: columnCount } = { rows: blankSheetRowCount, columns: blankSheetColumnCount }) {
	const columns = Array.from({ length: columnCount }, (_, index) => ({
		key: columnLetter(index), label: columnLetter(index), type: "general", width: 100, sortable: false,
	}));
	return {
		columns,
		availableColumns: columns,
		rows: Array.from({ length: rowCount }, () => ({})),
		rowIds: Array.from({ length: rowCount }, (_, index) => `sheet:${index + 1}`),
		source: { identifier: blankSheetSource, database: "", schema: "", table: "Blank sheet" },
		approximateRows: rowCount,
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
