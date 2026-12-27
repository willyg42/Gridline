// Comparing a pivot with a second table, such as its targets or budget: the
// other table's columns, fetched once each, and its values added to the
// pivot's result. The rules are in pivot-blend-model.js.
import { state } from "./state.js";
import { aggregateKey, api } from "./globals.js";
import { heldAnswer } from "./pivot-scope.js";
import { oldestRead, stampReads } from "./pivot-timing.js";
import { blendResults, keptToOwnRows, matchFields, narrowedOnlyHere, otherRequest } from "./pivot-blend-model.js";

const columnCache = new Map();

// otherTableColumns are a table's columns, as the table picker lists them.
export async function otherTableColumns(source, signal) {
	if (!columnCache.has(source)) {
		const pending = api(`/api/v1/source-columns?${new URLSearchParams({ source })}`, { signal, fallbackMessage: "Could not read the other table's columns" })
			.then(({ columns = [] }) => columns)
			.catch((error) => { columnCache.delete(source); throw error; });
		columnCache.set(source, pending);
	}
	return columnCache.get(source);
}

// otherTableName is the short name of a table: SALES_TARGETS for DEMO.PUBLIC.SALES_TARGETS.
export const otherTableName = (source) => String(source || "").split(".").at(-1);

// comparedSource is the table a pivot takes values from besides its own, if any.
export const comparedSource = (pivot) => (pivot?.measures || []).find((measure) => measure.from)?.from || "";

// comparedPivot is what a pivot request needs from the table the pivot is
// compared with: that table's pivot request, its columns and how the fields
// match. null when the pivot compares with no table; { problem, columns }
// when a field has no match there. depth is how many of the leading row
// fields it matches, and missing names the first row field it has not.
// `own`, the pivot's own result, keeps the other table to its rows when the
// pivot's table is narrowed by more than the other can be (ownRowsOnly).
export async function comparedPivot(request, signal, own = null) {
	const source = comparedSource(state.pivot);
	if (!source) return null;
	const name = otherTableName(source);
	const columns = await otherTableColumns(source, signal);
	const { matches, problem, depth, missing, missingLabel } = matchFields(state.pivot, state.availableColumns, columns, name);
	if (problem) return { problem, columns };
	// Filters on a field both tables have narrow the other table too: West's sales, West's target.
	const filterMatches = [...matches];
	for (const column of state.availableColumns) {
		const other = columns.find((candidate) => candidate.key.toLowerCase() === column.key.toLowerCase() || candidate.label.toLowerCase() === column.label.toLowerCase());
		if (other && !filterMatches.some((match) => match.field === column.key)) filterMatches.push({ field: column.key, other: other.key });
	}
	// Each summary once, as for the pivot's own values.
	const seen = new Set();
	const measures = state.pivot.measures.filter((measure) => measure.from === source && !seen.has(aggregateKey(measure)) && seen.add(aggregateKey(measure)));
	const asked = otherRequest(request, { source, measures }, filterMatches);
	const ownRowsOnly = Boolean(own) && narrowedOnlyHere(request, filterMatches);
	if (ownRowsOnly) asked.filters = [...asked.filters, ...keptToOwnRows(own, request, matches)];
	return { source, name, columns, matches, depth, missing, missingLabel, ownRowsOnly, request: asked };
}

// blendPivot adds the compared table's values to a pivot's result. When a
// pivot field has no match in that table the result comes back as it is, with
// blendProblem saying why, and its values show as blank.
// `fresh` reads that table again too.
export async function blendPivot(result, request, signal, fresh = false) {
	const compared = await comparedPivot(request, signal, result);
	if (!compared) return result;
	if (compared.problem) return { ...result, blendProblem: compared.problem };
	const other = stampReads(heldAnswer(await api("/api/v1/pivot", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ ...compared.request, ...(fresh ? { fresh } : {}), ...(request.heldOnly ? { heldOnly: true } : {}) }),
		signal,
		fallbackMessage: `Could not read ${compared.name}`,
	})));
	// The read of the other table is a query of its own, for the Query history.
	const parts = [other?.leaf, other?.rowTotals, other?.columnTotals, other?.grandTotal].filter((part) => part && !part.cached && Number.isFinite(part.elapsedMs));
	return {
		...blendResults(result, other, compared.matches, compared.depth, { ownRowsOnly: compared.ownRowsOnly }),
		comparedRead: { name: compared.name, elapsedMs: parts.length ? parts.reduce((total, part) => total + part.elapsedMs, 0) : undefined, queryId: other?.leaf?.queryId || "", cached: !parts.length && Boolean(other?.leaf?.cached), readAt: oldestRead(other) },
		blendedWith: compared.source,
		...(compared.missing ? { blendMissing: { problem: compared.missing, label: compared.missingLabel } } : {}),
		...(compared.matches.some((match) => match.spread) ? { blendSpread: compared.matches.find((match) => match.spread).spread } : {}),
	};
}
