// How many decimals a column left on Automatic shows. Its numbers all show as
// many as the one that needs the most (0.90 beside 0.92), so they line up and
// are read at one precision. Zeros are only ever added: no digit is rounded
// away, and a number with more decimals than the rest still shows them.
import { state } from "./state.js";
import { calculatedDecimals } from "./format.js";

// Past this many decimals a column is left as its numbers came: zeros to the
// tenth place would claim a precision nobody measured.
export const mostEvenDecimals = 6;

// decimalsOf is how many decimals a number needs, as text ("0.920" needs two)
// or as a number, whose 15 reliable digits count.
export function decimalsOf(value) {
	if (value === null || value === undefined || value === "" || typeof value === "boolean") return 0;
	const text = typeof value === "string" ? value.trim() : String(Number(Number(value).toPrecision(15)));
	const small = /^-?\d(?:\.(\d+))?e-(\d+)$/i.exec(text);
	if (small) return (small[1]?.length || 0) + Number(small[2]);
	return /^-?\d+\.(\d*?)0*$/.exec(text)?.[1].length || 0;
}

// evenDecimals is the number of decimals these values share: the most any of
// them needs, or 0 when that is past what zeros are added for.
export function evenDecimals(values) {
	let most = 0;
	for (const value of values) {
		// A large pivot has a hundred thousand of these, and most need no more
		// decimals than those before them: that is told without writing them out.
		if (typeof value === "number" && Math.abs(value) < 1e9 && Math.round(value * 10 ** most) / 10 ** most === value) continue;
		most = Math.max(most, decimalsOf(value));
	}
	return most > mostEvenDecimals ? 0 : most;
}

// The most decimals seen in each column, so that rows scrolled to later never
// make the ones already seen show fewer. Runtime only.
const seen = new Map();
let counted = new WeakMap();

// columnDecimals is the least number of decimals a column's cells show on
// Automatic, from the rows loaded so far. A calculated column rounds to its
// usual places, so it shows them all as soon as one of its numbers has any.
export function columnDecimals(column) {
	if (column?.type !== "number" || !state.page?.rows) return 0;
	let page = counted.get(state.page.rows);
	if (!page) counted.set(state.page.rows, page = new Map());
	if (page.has(column.key)) return page.get(column.key);
	const key = JSON.stringify([state.activeWorksheetId, state.source, column.key, column.expression || ""]);
	let most = seen.get(key) || 0;
	for (const row of state.page.rows) most = Math.max(most, decimalsOf(row[column.key]));
	seen.set(key, most);
	const shown = column.calculated ? (most ? calculatedDecimals : 0) : most > mostEvenDecimals ? 0 : most;
	page.set(column.key, shown);
	return shown;
}

export function forgetColumnDecimals() {
	seen.clear();
	counted = new WeakMap();
}
