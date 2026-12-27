// The partial periods of a pivot's cells when each cell is a month of its own
// (months of the year beside the years). Rows of thousands of restaurants hold
// the same few months, so each month and year is worked out once.
import { partialSteps } from "./partial-periods.js";

// cellPartials gives, for a row and a column of the pivot, the partial periods
// of the cell where they meet.
export function cellPartials(spans) {
	const dates = new WeakMap();
	const known = new Map();
	return (node, column) => {
		let row = dates.get(node);
		if (!row) {
			const path = node.path.filter((step) => String(step.dimension).includes("@"));
			row = { path, key: JSON.stringify(path) };
			dates.set(node, row);
		}
		const key = `${row.key}\u001f${column.key}`;
		if (!known.has(key)) known.set(key, partialSteps([...row.path, ...column.path], spans));
		return known.get(key);
	};
}

// partialMonths are the months covered only in part among a pivot's values,
// each once, in the order the rows and columns show them. `plan` is its rows,
// so a large pivot's are all here though few are drawn.
export function partialMonths(plan, columns, partialsOf) {
	const months = new Map();
	for (const { node, values } of plan) {
		if (!values) continue;
		for (const column of columns) {
			for (const note of partialsOf(node, column)) if (note.period === "month" && !months.has(note.range)) months.set(note.range, note);
		}
	}
	return [...months.values()];
}
