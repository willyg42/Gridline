// Why a formula that reads another worksheet cannot: an error value (#REF!)
// with the reason beside it, for the formula bar and the cell's tooltip to
// say. Pure functions.
import { indexToLetters } from "./formula-columns.js";

// sheetError is the error a formula shows (`code`) with why: `summary` ends
// the sentence "This formula …", `detail` says what to do about it.
export function sheetError(code, { summary, detail = "", action = "" }) {
	return Object.assign(new Error(code), { reason: { code, summary, detail, ...(action ? { action } : {}) } });
}

// missingColumn is a reference to a column (by its `letters`) past the last
// one a worksheet shows. `keys` are its columns, A first.
export function missingColumn(sheet, letters, keys, labelOf = (key) => key) {
	const written = String(letters).replace(/[$\d]/g, "").toUpperCase();
	const last = keys.length ? `${indexToLetters(keys.length - 1)} (${labelOf(keys.at(-1))})` : "";
	return sheetError("#REF!", {
		summary: `reads column ${written} of ${sheet}, which has no column ${written}${last ? `: its last column is ${last}` : ""}.`,
		detail: "Columns are lettered as that worksheet shows them, hidden ones left out.",
	});
}

// missingSheet is a reference to a worksheet the workbook does not have.
export const missingSheet = (name) => sheetError("#REF!", name === "#REF!" ? {
	// What a removed pivot's readers are rewritten to (sheet-rename.js).
	summary: "read a pivot that has been removed.",
	detail: "Undo the removal to bring the formula back, or point it at another cell.",
} : {
	summary: `reads a worksheet named ${name}, which is not in this workbook.`,
	detail: "It may have been deleted. Check the name, or point the formula at another worksheet.",
});

// notSearched is a lookup that could not go through every row. It is not #N/A:
// the value may well be there.
export const notSearched = (why, sheet = "") => sheetError("#VALUE!", {
	summary: `could not be looked up across every row${sheet ? ` of ${sheet}` : ""}${why ? `: ${String(why).replace(/[.!?]$/, "")}` : ""}.`,
	detail: "The value may still be there. Press F2 then Enter to look again, or use a range of loaded rows.",
});

// lookedUp is a lookup's value as asked of Snowflake: a number as a number, as
// cells are compared.
export const lookedUp = (value) => (typeof value === "number" || (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) ? Number(value) : String(value ?? ""));

// withReasons wraps a formula's resolvers so that the reason of the error it
// ends in is not lost: the engine gives back only the error value.
// `reason(result)` is why the result is an error, or null.
export function withReasons(resolvers) {
	let caught = null;
	const wrap = (set) => Object.fromEntries(Object.entries(set).map(([name, resolve]) => [name, (...args) => {
		try {
			// Inside ALLROWS the formula has others of its own.
			return name === "everyRow" ? wrap(resolve(...args)) : resolve(...args);
		} catch (error) {
			if (error.reason) caught = error;
			throw error;
		}
	}]));
	return { resolvers: wrap(resolvers), reason: (result) => (caught && caught.message === result ? caught.reason : null) };
}
