// Turning text typed or pasted into a cell into a value overlay. Formulas are
// handled by the caller (they need the worksheet's references); this covers
// plain values, which depend on the column's type.

import { generalValue } from "./blank-sheet-model.js";

// valueOverlayFromText returns { kind: "value", value } or, for blank input when
// blankAsValue is false, null (meaning "no change").
export function valueOverlayFromText(text, column, blankAsValue = true) {
	if (!blankAsValue && text === "") return null;
	if (text === "") return { kind: "value", value: "" };
	// A blank sheet's columns take a number as a number and anything else as text.
	if (column.type === "general") return { kind: "value", value: generalValue(text) };
	if (["number", "currency"].includes(column.type)) {
		const numeric = Number(text.replaceAll(",", "").replace(/^\$/, "").trim());
		if (!Number.isFinite(numeric)) throw new Error(`${column.label} requires a numeric value`);
		return { kind: "value", value: numeric };
	}
	if (column.type === "percent") {
		const percentText = text.replaceAll(",", "").trim();
		const numeric = Number(percentText.replace(/%$/, ""));
		if (!Number.isFinite(numeric)) throw new Error(`${column.label} requires a percentage value`);
		return { kind: "value", value: percentText.endsWith("%") ? numeric / 100 : numeric };
	}
	if (column.type === "date") {
		const day = typedDate(text);
		if (!day) throw new Error(`${column.label} requires a date, such as 2026-10-27 or 10/27/2026`);
		return { kind: "value", value: day };
	}
	return { kind: "value", value: text };
}

// typedFormat is the number format that typed text brings to a cell with none of
// its own, as in a spreadsheet: $1,200 is currency and 10% a percentage, with
// two places when any were typed. Null for anything else, and in a table's
// columns, which have a format already.
export function typedFormat(input, column) {
	const text = String(input ?? "").trim();
	if (column?.type !== "general" || typeof generalValue(text) !== "number") return null;
	const numberFormat = text.includes("%") ? "percent" : text.includes("$") ? "currency" : "";
	return numberFormat ? { numberFormat, decimals: text.includes(".") ? 2 : 0 } : null;
}

const monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// typedDate reads a date typed into a date column, as a spreadsheet does:
// 2026-10-27, 10/27/2026 (month first) or 10/27/26, Oct 27, 2026 or
// 27 October 2026. It gives the date as the warehouse writes one,
// "2026-10-27", or "" when the text is not a real date.
export function typedDate(input) {
	const text = String(input ?? "").trim().replace(/\s+/g, " ");
	let year, month, day;
	let match;
	if ((match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text))) [, year, month, day] = match.map(Number);
	else if ((match = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(text))) [, month, day, year] = match.map(Number);
	else if ((match = /^([a-z]{3,9})\.? (\d{1,2}),? (\d{4})$/i.exec(text))) {
		month = monthNames.indexOf(match[1].slice(0, 3).toLowerCase()) + 1;
		[day, year] = [Number(match[2]), Number(match[3])];
	} else if ((match = /^(\d{1,2}) ([a-z]{3,9})\.?,? (\d{4})$/i.exec(text))) {
		month = monthNames.indexOf(match[2].slice(0, 3).toLowerCase()) + 1;
		[day, year] = [Number(match[1]), Number(match[3])];
	} else return "";
	// A two-digit year is this century up to 29, as a spreadsheet reads it.
	if (year < 100) year += year < 30 ? 2000 : 1900;
	const date = new Date(Date.UTC(year, month - 1, day));
	if (!month || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "";
	return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
