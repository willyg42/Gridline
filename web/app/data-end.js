// Where a table's data ends, for a grid whose date filter found no rows. It is
// known once a pivot has read the whole table; otherwise it is read with the
// date column's statistics, which reads the table: by itself for a table that
// is not large, or whose statistics were agreed to, and else when asked.
import { api } from "./globals.js";
import { state } from "./state.js";
import { calculatedColumnSpecs } from "./calculated-specs.js";
import { wholeTableDefinition } from "./column-stats-model.js";
import { knownTableSpans, noteTableSpan, spanOfStatistics } from "./partial-periods.js";
import { largeSourceRows } from "./pivot-draft.js";
import { agreedLargeScan, askLargeScan, largeScanQuestion } from "./scan-guard.js";
import { findingEndRead } from "./scan-rules.js";
import { tableReadKey } from "./workbook-access.js";

const what = findingEndRead;
// The reads under way or failed, by table and column.
const reads = new Map();
const readKey = (column) => `${tableReadKey(null)}\u001f${column}`;

export const knownSpans = () => knownTableSpans(tableReadKey(null));

// dataEndState says where the search for a date column's last day stands:
// "known", "reading", "failed", "read" (it may be read now, without asking) or
// "ask" (it reads a table that is very large, or of unknown size).
export function dataEndState(column) {
	if (knownSpans().some((span) => span.column === column)) return "known";
	const read = reads.get(readKey(column));
	if (read) return read;
	const rows = Number(state.exactCount ?? (state.page?.approximateRows || Number.NaN));
	return (rows >= 0 && rows < largeSourceRows) || agreedLargeScan(what, { wholeTable: true }) ? "read" : "ask";
}

// readDataEnd reads a date column's first and last day over the whole table,
// asking first when the table is very large, and calls `done` as that starts
// and ends.
export async function readDataEnd(column, done) {
	const question = largeScanQuestion(what, { wholeTable: true });
	if (question && !(await askLargeScan(question))) return;
	const key = readKey(column);
	const table = tableReadKey(null);
	if (reads.get(key) === "reading") return;
	reads.set(key, "reading");
	done();
	try {
		const result = await api("/api/v1/column-statistics", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(wholeTableDefinition({ ...state, calculatedColumns: calculatedColumnSpecs(state.calculatedColumns, state.worksheets) }, { key: column })),
			fallbackMessage: "Could not find where the data ends",
		});
		reads.delete(key);
		const span = spanOfStatistics(column, result);
		if (span) noteTableSpan(table, span);
		else reads.set(key, "failed");
	} catch {
		reads.set(key, "failed");
	}
	done();
}
