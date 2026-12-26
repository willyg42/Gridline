// When to ask before an action that reads every row of a very large table.
// Pure rules only; the dialog lives in scan-guard.js.
import { largeSourceRows } from "./pivot-draft.js";

// scanKind is the kind of read an action is, by how it is started: from a
// selected column (its statistics, Total all rows, the selection's summary),
// from whole-column formulas (=SUM(F:F), COUNTIF, XLOOKUP), from colour rules
// that rank, or from Unique rows. Agreeing to one kind does not agree to another.
export function scanKind(what) {
	const text = String(what);
	if (["Column statistics", "Totalling a column", "Totalling the whole table", "Totalling the selection"].includes(text)) return "Columns";
	if (["Totalling whole columns", "Looking values up across the table"].includes(text)) return "Formulas";
	if (text === "Building a pivot") return "Pivots";
	return text;
}

// scanScope is what agreeing to a kind of read covers, in words.
export function scanScope(what) {
	const kind = scanKind(what);
	if (kind === "Columns") return "column statistics and totals";
	if (kind === "Formulas") return "whole-column formulas";
	if (kind === "Pivots") return "pivots, and changes to them,";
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
export function scanApprovalKey(source, what, all = false) {
	return all ? `${source}\u001f*` : `${source}\u001f${scanKind(what)}`;
}

// scanApprovedFor says whether a read of `what` over `source` was agreed to.
export function scanApprovedFor(approved, source, what) {
	return Boolean(approved?.has(scanApprovalKey(source, what, true)) || approved?.has(scanApprovalKey(source, what)));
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
export function scanConfirmation({ rows, what, approved, warehouse = "", info = null, narrowed = false, matching = null, wholeTable = false }) {
	const count = Number(rows);
	if (!Number.isFinite(count) || count < largeSourceRows || approved) return null;
	// A total of the whole table, for comparing, leaves the filters aside.
	if (what === "Totalling the whole table") narrowed = false;
	const size = rowsInWords(count);
	const matched = Number.isFinite(Number(matching)) && matching !== null ? Number(matching) : null;
	const first = !narrowed
		? `${what} reads about ${size} rows in Snowflake.`
		: `${what} works over ${matched === null ? "the rows that match the filters and search" : `the ${rowsInWords(matched)} row${matched === 1 ? "" : "s"} that match the filters and search`}, which Snowflake finds by reading up to ${size} rows.`;
	const scope = !narrowed ? (wholeTable ? " It reads every row, whatever the search and filters, each time the sheet loads a page." : " A filter or search narrows what it works over.") : "";
	// How long Continue lasts is said up front, so a later read that is not
	// asked about again is not a surprise.
	const lasts = `Continue covers ${scanScope(what)} on this table until this tab is closed.`;
	const rerun = " They run again by themselves when the data or the formulas change.";
	const covers = ` ${lasts.slice(0, -1)}; they then run again by themselves when the data or the formulas change.`;
	return {
		title: narrowed ? "Read the matching rows?" : "Read the whole table?",
		text: `${first} It can take a while and uses warehouse credits.${warehouseNote(warehouse, info)}${scope}${covers}`,
		// The dialog shows the read and its cost in one line, the rest folded away.
		lead: `${first} ${costLine(warehouse, info)} ${lasts}`,
		details: `It can take a while.${scope}${rerun}`,
		confirm: "Continue",
		what,
	};
}
