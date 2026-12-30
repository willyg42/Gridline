// The columns of a table no sheet has drawn since the page opened, so a
// formula over 'Worksheet 1'!E:E takes E's currency or percentage after a
// reload as it did before, without that worksheet being opened. Only names and
// types are asked for (metadata, never rows), once for each table, and nothing
// of them is kept in the workbook.
import { actions } from "./actions.js";
import { scopedFetchFor } from "./connection-scope.js";

// A table that could not be described (not signed in yet) is asked about
// again after this long, when a formula next needs it.
const retryMs = 15_000;
const described = new Map(); // connection and table -> { columns, failedAt }

// describedColumns is a table's columns by key, or null while they are on
// their way: what is on screen is drawn again when they arrive.
export function describedColumns(source, connection = "", now = Date.now()) {
	const key = JSON.stringify([connection, source]);
	const known = described.get(key);
	if (known && !(known.failedAt && now - known.failedAt >= retryMs)) return known.columns;
	const entry = { columns: null, failedAt: 0 };
	described.set(key, entry);
	entry.asked = ask(entry, source, connection);
	return null;
}

// describedSoFar is them when they have arrived, asking for nothing.
export const describedSoFar = (source, connection = "") => described.get(JSON.stringify([connection, source]))?.columns || null;

// columnsDescribed is the same once the columns have arrived, or null when the
// table could not be described.
export async function columnsDescribed(source, connection = "") {
	const known = describedColumns(source, connection);
	if (known) return known;
	const entry = described.get(JSON.stringify([connection, source]));
	await entry?.asked;
	return entry?.columns || null;
}

async function ask(entry, source, connection) {
	try {
		const response = await scopedFetchFor({ connection })(`/api/v1/source-columns?${new URLSearchParams({ source })}`);
		if (!response.ok) throw new Error("not described");
		const { columns } = await response.json();
		entry.columns = new Map((columns || []).map((column) => [column.key, column]));
		actions.renderVirtualRows?.(true);
	} catch {
		// Formats are a courtesy: without them the figure shows as it is.
		entry.failedAt = Date.now();
	}
}

export const forgetDescribedColumns = () => described.clear();
