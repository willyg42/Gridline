// When to ask before an action that reads every row of a very large table.
// Pure rules only; the dialog lives in scan-guard.js.
import { largeSourceRows } from "./pivot-draft.js";

// Counting the rows a search and filters keep, and listing a column's values
// (the filter's Is one of), as the question names them.
export const countingRead = "Counting the matching rows";
export const valuesRead = "Listing the column's values";
// Reading a date column's last day (data-end.js), one of a column's statistics.
export const findingEndRead = "Finding where the data ends";

// scanKind is the kind of read an action is, by how it is started: from a
// selected column (its statistics, Total all rows, the selection's summary),
// from whole-column formulas (=SUM(F:F), COUNTIF, XLOOKUP), from colour rules
// that rank, from Unique rows, from Count matches, or from a filter's list of
// values. Sorting and searching are not among them: they show a page, and say
// what they read in a line beside the control (quietScanNote). Agreeing to one kind does not agree to another.
export function scanKind(what) {
	const text = String(what);
	if (["Column statistics", findingEndRead, "Totalling a column", "Totalling the whole table", "Totalling the selection"].includes(text)) return "Columns";
	if (["Totalling whole columns", "Looking values up across the table", "Totalling another worksheet's columns", "Looking values up in another worksheet"].includes(text)) return "Formulas";
	if (text === "Building a pivot") return "Pivots";
	if (text === countingRead) return "Counts";
	if (text === valuesRead) return "Values";
	return text;
}

// scanScope is what agreeing to a kind of read covers, in words.
export function scanScope(what) {
	const kind = scanKind(what);
	if (kind === "Columns") return "column statistics and totals";
	if (kind === "Formulas") return "whole-column formulas";
	if (kind === "Pivots") return "pivots, and changes to them,";
	if (kind === "Counts") return "counts of matching rows";
	if (kind === "Values") return "lists of a column's values";
	return String(what).toLocaleLowerCase();
}

// storedApprovals reads the agreements kept for this browser tab, ignoring
// anything that is not a list of table and kind keys.
export function storedApprovals(text) {
	try {
		const list = JSON.parse(text || "[]");
		return new Set(Array.isArray(list) ? list.filter((key) => typeof key === "string" && key.includes("\u001f")).slice(0, 200) : []);
	} catch {
		return new Set();
	}
}

// scanApprovalKey is what one agreement covers: one kind of read of one table,
// or, with all, every kind of read of that table, for the rest of the session.
// Column statistics and totals agreed to over `rows` rows cover reads of up
// to that many: a total under a search does not agree to one of the whole
// table once the search is cleared.
// Over matching rows not yet counted, `rows` is the search and filters they
// match ("q:…"), and the agreement covers reads under those alone.
export function scanApprovalKey(source, what, all = false, rows = null) {
	if (all) return `${source}\u001f*`;
	const kind = scanKind(what);
	if (kind === "Columns" && typeof rows === "string" && rows.startsWith("q:")) return `${source}\u001f${kind}\u001f${rows}`;
	const count = Number(rows ?? Number.NaN);
	return kind === "Columns" && Number.isFinite(count) && count >= 0 ? `${source}\u001f${kind}\u001f${Math.ceil(count)}` : `${source}\u001f${kind}`;
}

// scanApprovedFor says whether a read of `what` over `source`, of `rows` rows
// when known, was agreed to.
export function scanApprovedFor(approved, source, what, rows = null) {
	if (approved?.has(scanApprovalKey(source, what, true)) || approved?.has(scanApprovalKey(source, what))) return true;
	if (scanKind(what) !== "Columns" || !approved) return false;
	if (typeof rows === "string") return approved.has(scanApprovalKey(source, what, false, rows));
	const count = Number(rows ?? Number.NaN);
	if (!Number.isFinite(count)) return false;
	const prefix = `${source}\u001f${scanKind(what)}\u001f`;
	return [...approved].some((key) => key.startsWith(prefix) && !key.startsWith(`${prefix}q:`) && Number(key.slice(prefix.length)) >= count);
}

// scanReadRows is what a read covers, for what an agreement to it covers: the
// matching rows when they are counted, the search and filters (`scope`) when
// they are not, else the whole table.
export function scanReadRows({ rows, what, narrowed = false, matching = null, scope = "" }) {
	const matched = Number(matching ?? Number.NaN);
	if (!narrowed || what === "Totalling the whole table") return Number(rows ?? Number.NaN);
	if (Number.isFinite(matched)) return matched;
	return scope ? `q:${scope}` : Number(rows ?? Number.NaN);
}

// warehouseNote names the warehouse a read runs on and what it costs to run,
// when the server reported them.
export function warehouseNote(warehouse, info) {
	const name = warehouse || info?.warehouse || "";
	const size = info?.warehouseSize || "";
	const rate = Number(info?.creditsPerHour) || 0;
	if (!name && !size) return "";
	const credits = rate > 0 ? `, ${rate.toLocaleString("en-US")} credit${rate === 1 ? "" : "s"} an hour while it runs` : "";
	return ` It runs on ${[name, size && `(${size}${credits})`].filter(Boolean).join(" ")}.`;
}

// costLine is what a read costs, as briefly as it can be said: the warehouse's
// rate while the read runs, when the server reported it.
export function costLine(warehouse, info) {
	const name = warehouse || info?.warehouse || "";
	const size = info?.warehouseSize || "";
	const rate = Number(info?.creditsPerHour) || 0;
	const where = [name, size && `(${size})`].filter(Boolean).join(" ");
	if (rate > 0) return `It uses warehouse credits: ${rate.toLocaleString("en-US")} credit${rate === 1 ? "" : "s"} an hour${where ? ` on ${where}` : ""} while it runs.`;
	return `It uses warehouse credits${where ? ` on ${where}` : ""}.`;
}

// rowsInWords is a large row count as a person says it: 1.2 billion, 17.5 million.
export function rowsInWords(count) {
	if (count >= 1_000_000_000) return `${(count / 1_000_000_000).toFixed(1).replace(/\.0$/, "")} billion`;
	if (count >= 100_000_000) return `${Math.round(count / 1_000_000).toLocaleString("en-US")} million`;
	if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")} million`;
	return Math.round(count).toLocaleString("en-US");
}

// scanConfirmation is the question to ask before `what` runs over a table of
// `rows` rows, or null when no question is needed: the table is not large (or
// its size is unknown), or the person already agreed to this read this session.
// With a filter or search on (`narrowed`), it says how many rows match when
// that is known (`matching`): the work is over those, though Snowflake may
// read the whole table to find them.
// wholeTable is a read of every row that no filter or search narrows.
// On demo data (`info.sample`, or `demo`) nothing is charged, and the
// question says so in place of the warehouse's cost, and agreeing covers
// every kind of read of the table.
export const demoCostLine = "This is demo data: nothing is charged.";

// readDetails is what else to know, under Details, of a read that the
// question's own words do not say.
const readDetails = {
	Counts: " It reads the columns the search and filters use, not whole rows, and you can stop it from the same place. Once you agree, a new search or filter on this table is counted by itself.",
	Values: " It reads this one column, not whole rows, and counts how many rows have each value. The list is kept, so opening it again, or typing to narrow a complete one, reads nothing more.",
};

// quietScanNote is one line beside a control whose action reads a very large
// table but shows only a page of it (a sort, a search). It is said, not asked:
// neither changes anything or runs again by itself. Filters let Snowflake skip
// much of the table, so nothing is said under them.
export function quietScanNote(what, { rows, narrowed = false, sample = false }) {
	const count = Number(rows ?? Number.NaN);
	if (!(count >= largeSourceRows) || narrowed) return "";
	return `${what} can read about ${rowsInWords(count)} rows${sample ? " (free on demo data)" : ", using warehouse credits"}.`;
}

// One agreement on demo data covers every kind of read of the table (scan-guard.js).
export const demoCovers = "Continue covers every read of this table until this tab is closed";

export function scanConfirmation({ rows, what, approved, warehouse = "", info = null, narrowed = false, matching = null, wholeTable = false, scope: matchingScope = "", demo = false }) {
	const count = Number(rows);
	if (!Number.isFinite(count) || count < largeSourceRows || approved) return null;
	// A total of the whole table, for comparing, leaves the filters aside; a
	// count of the matching rows reads the table to find them.
	const readsAll = what === "Totalling the whole table" || scanKind(what) === "Counts";
	if (readsAll) narrowed = false;
	const size = rowsInWords(count);
	const matched = Number.isFinite(Number(matching)) && matching !== null ? Number(matching) : null;
	const first = !narrowed
		? `${what} reads about ${size} rows in Snowflake.`
		: `${what} works over ${matched === null ? "the rows that match the filters and search" : `the ${rowsInWords(matched)} row${matched === 1 ? "" : "s"} that match the filters and search`}, which Snowflake finds by reading up to ${size} rows.`;
	const scope = !narrowed && !readsAll ? (wholeTable ? " It reads every row, whatever the search and filters, each time the sheet loads a page." : " A filter or search narrows what it works over.") : "";
	// How long Continue lasts is said up front, so a later read that is not
	// asked about again is not a surprise.
	const reads = scanReadRows({ rows: count, what, narrowed, matching: matched, scope: matchingScope });
	const bounded = scanKind(what) === "Columns" && narrowed;
	const sample = demo || info?.sample === true;
	const lasts = sample ? `${demoCovers}.` : !bounded
		? `Continue covers ${scanScope(what)} on this table until this tab is closed.`
		: typeof reads === "string"
			? `Continue covers ${scanScope(what)} under this search and these filters until this tab is closed; other rows ask again.`
			: `Continue covers ${scanScope(what)} on this table, over up to ${rowsInWords(reads)} rows, until this tab is closed; a larger read, such as the whole table, asks again.`;
	// Counts and lists of values wait to be asked for the first time.
	const asked = ["Counts", "Values"].includes(scanKind(what));
	const rerun = asked ? "" : " They run again by themselves when the data or the formulas change.";
	const covers = asked ? ` ${lasts}` : ` ${lasts.slice(0, -1)}; they then run again by themselves when the data or the formulas change.`;
	return {
		title: narrowed ? "Read the matching rows?" : "Read the whole table?",
		text: sample ? `${first} It can take a while. ${demoCostLine}${scope}${covers}` : `${first} It can take a while and uses warehouse credits.${warehouseNote(warehouse, info)}${scope}${covers}`,
		// The dialog shows the read and its cost in one line, the rest folded away.
		lead: `${first} ${sample ? demoCostLine : costLine(warehouse, info)} ${lasts}`,
		details: `It can take a while.${scope}${rerun}${readDetails[scanKind(what)] || ""}`,
		confirm: "Continue",
		what,
		reads,
	};
}
