// Comparing a pivot with a second table, such as its targets or budget: the
// other table's columns, fetched once each, and its values added to the
// pivot's result. The rules are in pivot-blend-model.js.
import { state } from "./state.js";
import { api } from "./globals.js";
import { blendResults, matchFields, otherRequest } from "./pivot-blend-model.js";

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

// blendPivot adds the compared table's values to a pivot's result. When a
// pivot field has no match in that table the result comes back as it is, with
// blendProblem saying why, and its values show as blank.
export async function blendPivot(result, request, signal) {
	const source = comparedSource(state.pivot);
	if (!source) return result;
	const name = otherTableName(source);
	const columns = await otherTableColumns(source, signal);
	const { matches, problem } = matchFields(state.pivot, state.availableColumns, columns, name);
	if (problem) return { ...result, blendProblem: problem };
	// Filters on a field both tables have narrow the other table too: West's sales, West's target.
	const filterMatches = [...matches];
	for (const column of state.availableColumns) {
		const other = columns.find((candidate) => candidate.key.toLowerCase() === column.key.toLowerCase() || candidate.label.toLowerCase() === column.label.toLowerCase());
		if (other && !filterMatches.some((match) => match.field === column.key)) filterMatches.push({ field: column.key, other: other.key });
	}
	const measures = state.pivot.measures.filter((measure) => measure.from === source);
	const other = await api("/api/v1/pivot", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(otherRequest(request, { source, measures }, filterMatches)),
		signal,
		fallbackMessage: `Could not read ${name}`,
	});
	return { ...blendResults(result, other, matches), blendedWith: source };
}
