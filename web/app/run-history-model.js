// The session's run history, apart from the DOM: each run is the definition a
// result was read with and what came back (when, how long, how many, the
// Snowflake query ID). Results themselves are never kept, only definitions,
// so the list stays small and returning to a run asks Snowflake again.
import { describeSort } from "./sort-model.js";
import { describeFilter } from "./filter-model.js";

export const runHistoryLimit = 50;

// runKey is what makes two runs the same view.
export function runKey(run) {
	return JSON.stringify([run.kind, run.definition, run.pivot || null]);
}

// withRun puts a run at the top. Running the same view again (a refresh)
// updates the top entry instead of adding one, and counts the repeat.
export function withRun(list, run, limit = runHistoryLimit) {
	const [latest, ...rest] = list;
	if (latest && runKey(latest) === runKey(run)) {
		return [{ ...latest, ...run, rows: run.rows ?? latest.rows, repeats: (latest.repeats || 1) + 1 }, ...rest];
	}
	return [{ ...run, repeats: 1 }, ...list].slice(0, limit);
}

// withRows notes the row count of the latest run once it is known (the exact
// count arrives after the rows), when the latest run is still the view shown.
export function withRows(list, key, rows) {
	const [latest, ...rest] = list;
	if (!latest || runKey(latest) !== key || latest.rows === rows) return list;
	return [{ ...latest, rows }, ...rest];
}

// describeRun names a run the way the chips above the grid do.
export function describeRun(run, labelFor, columnFor = () => null) {
	const { definition = {} } = run;
	const parts = [];
	if (run.kind === "pivot") {
		const rows = (run.pivot?.rows || []).map(labelFor).join(", ");
		const columns = (run.pivot?.columns || []).map(labelFor).join(", ");
		const values = run.pivot?.measures?.length || 0;
		parts.push(`Pivot${rows ? ` by ${rows}` : ""}${columns ? ` across ${columns}` : ""}${values ? ` · ${values} value${values === 1 ? "" : "s"}` : ""}`);
		for (const filter of run.pivot?.filters || []) parts.push(describeFilter(filter, columnFor(filter.column)));
	}
	const sort = describeSort(definition, labelFor);
	if (sort && run.kind !== "pivot") parts.push(`Sorted by ${sort}`);
	for (const filter of definition.filters || []) parts.push(describeFilter(filter, columnFor(filter.column)));
	if (definition.search) parts.push(`Search "${definition.search}"`);
	return parts.join(" · ") || "All rows";
}

const clock = (at) => {
	const date = new Date(at);
	return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
};

// runFacts are the short facts shown under a run's name.
export function runFacts(run) {
	const facts = [clock(run.at)];
	if (run.cached) facts.push("from the page cache");
	else if (Number.isFinite(run.elapsedMs)) facts.push(`${run.elapsedMs.toLocaleString("en-US")} ms`);
	if (Number.isFinite(run.rows)) facts.push(run.kind === "pivot" ? `${run.rows.toLocaleString("en-US")} leaf cells` : `${run.rows.toLocaleString("en-US")} rows`);
	if (run.repeats > 1) facts.push(`run ${run.repeats} times`);
	return facts.filter(Boolean);
}
