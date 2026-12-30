// A filter or search renumbers the rows of a sheet's table, so an address of
// another sheet written while it is narrowed (E14, B2:B9, INDEX(E:E,14)) names
// the row shown as 14 then: what was clicked or read off the screen. The formula
// keeps that filter with it (`shownThen`, by worksheet), so filtering later
// never changes what it says. Whole columns stay the whole sheet's, and an
// address written while the sheet was not narrowed counts every row.
import { connectedTableForWorksheet, tokenizeFormula } from "./globals.js";
import { coversEveryRow } from "./every-row-model.js";
import { describeFilter } from "./filter-model.js";
import { visibleColumnKeys } from "./sheet-totals.js";
import { uniqueRowsColumn } from "./unique-rows-model.js";

const isAt = (token, value) => token?.type === "punctuation" && token.value === value;

// addressedOn is the addresses a formula names on each other sheet, by the
// sheet's name as written: { "Worksheet 1": "C14 E2:E9" }.
export function addressedOn(expression, expand = (tokens) => tokens) {
	let tokens;
	try {
		tokens = expand(tokenizeFormula(String(expression || "").replace(/^=/, "")));
	} catch {
		return new Map();
	}
	const found = new Map();
	const add = (sheet, address) => found.set(sheet, [...(found.get(sheet) || []), address]);
	tokens.forEach((token, at) => {
		if (token.type === "sheetcell") add(token.sheet, token.value.replaceAll("$", "").toUpperCase());
		else if (token.type !== "sheetrange") return;
		else if (/\d/.test(token.start)) add(token.sheet, `${token.start}:${token.end}`);
		// A row number given to INDEX over whole columns is an address too.
		else if (isAt(tokens[at - 1], "(") && /^index$/i.test(tokens[at - 2]?.value || "") && isAt(tokens[at + 1], ",") && tokens[at + 2]?.type === "number") add(token.sheet, `${token.start}:${token.end}#${tokens[at + 2].value}`);
	});
	return new Map([...found].map(([sheet, addresses]) => [sheet, addresses.sort().join(" ")]));
}

// filtersShown is what narrows a worksheet's rows now, or null for nothing.
function filtersShown(worksheet, live) {
	const table = live ? live(worksheet) : connectedTableForWorksheet(worksheet);
	const shown = table?.runtime || table?.view || {};
	if (!shown.search && !shown.filters?.length && !shown.unique) return null;
	return {
		search: shown.search || "", searchColumns: [...(shown.searchColumns || [])], filters: structuredClone(shown.filters || []), unique: shown.unique === true,
		// Unique rows are of the columns shown, so those are kept too: showing
		// more of them later must not change which row is which.
		...(shown.unique ? { uniqueColumns: visibleColumnKeys(table).filter((key) => key !== uniqueRowsColumn) } : {}),
	};
}

// shownThenFor is what a new formula keeps of the other sheets' filters.
// `find` gives the worksheet of a name when it is a table's other than the
// formula's own, `live` its table as it is now. `from` is the record the text
// came from: a copy or a fill (`copied`) keeps what that one kept of a sheet,
// as does the same formula entered again, or one with the same addresses.
export function shownThenFor(expression, { find, live, expand, from = null, copied = false }) {
	if (coversEveryRow(expression)) return null;
	const before = from ? addressedOn(from.expression, expand) : new Map();
	const kept = {};
	for (const [sheet, addresses] of addressedOn(expression, expand)) {
		const worksheet = find(sheet);
		if (!worksheet) continue;
		const had = [...before].find(([name]) => find(name)?.id === worksheet.id);
		const shown = had && !coversEveryRow(from.expression) && (copied || had[1] === addresses) ? from.shownThen?.[worksheet.id] : filtersShown(worksheet, live);
		if (shown) kept[worksheet.id] = shown;
	}
	return Object.keys(kept).length ? kept : null;
}

// shownThenNote says which rows a formula's addresses of that sheet count.
export function shownThenNote(name, shown, columns = []) {
	const parts = (shown.filters || []).map((filter) => describeFilter(filter, columns.find((column) => column.key === filter.column)));
	if (shown.search) parts.push(`search “${shown.search}”`);
	if (shown.unique) parts.push("unique rows only");
	return `Counts ${name}'s rows as they were filtered when this formula was written (${parts.join(", ")}), so filtering ${name} now does not change it. Use every row counts them unfiltered`;
}
