// How a number reads as a pivot's label, wherever labels are written (rows,
// columns, charts, a drill's sheet name): a band by its edges, and a number of
// a column shown as money, as a percentage or in a format of its own as its
// cells on the sheet show it, $15,000.00 rather than 15000.
import { connectedTableForWorksheet, nameNumbersWith, normalizeCellFormat } from "./globals.js";
import { actions } from "./actions.js";
import { state } from "./state.js";
import { LightCell } from "./light-cell.js";
import { columnFormatKey } from "./cell-values.js";
import { bandText, splitDimension } from "./field-keys.js";
import { activeConnectedTable } from "./workbook-access.js";

// shownColumnFormat is a column's own number format: this sheet's, or that of
// the data sheet a pivot follows, where the column was formatted.
export function shownColumnFormat(key) {
	const formatKey = columnFormatKey(key);
	const followed = activeConnectedTable()?.followsWorksheetId;
	const origin = followed ? (state.worksheets || []).find((sheet) => sheet.id === followed) : null;
	const format = normalizeCellFormat(state.formats?.[formatKey]) || normalizeCellFormat(origin && connectedTableForWorksheet(origin)?.formats?.[formatKey]);
	return format && (format.numberFormat || format.decimals !== undefined) ? format : null;
}

// numberLabel is a label's text, or null to leave the value as it is: text, a
// date, and a plain number, which may be a code or a year.
export function numberLabel(value, dimension) {
	const { column: key, bucket } = splitDimension(String(dimension || ""));
	if (bucket) return bandText(value, bucket);
	if (typeof value === "boolean" || !Number.isFinite(Number(value))) return null;
	const column = (state.availableColumns || []).find((item) => item.key === key);
	if (!column || !["number", "currency", "percent"].includes(column.type)) return null;
	const format = shownColumnFormat(key);
	if (!format && column.type === "number") return null;
	const scratch = new LightCell("td");
	actions.setCellContent(scratch, value, column.type, column.format || "", format);
	return scratch.textContent || null;
}

export function registerNumberLabels() {
	nameNumbersWith(numberLabel);
}
