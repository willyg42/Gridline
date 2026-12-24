// Unique rows: each combination of the visible columns once, with how many
// rows it stands for. Snowflake does the grouping; these are the rules the
// toggle follows. Pure functions over plain data.

// uniqueRowsColumn is the key of the count column a unique-rows page ends with.
export const uniqueRowsColumn = "GRIDLINE_ROWS";

// uniqueRowsChange is what turning unique rows on or off changes in the view.
// Turned on, a sort on a column that is not shown would group by it unseen,
// so the view sorts by the count instead, most rows first. Turned off, sorts
// and filters on the count no longer have a column to apply to.
export function uniqueRowsChange({ unique, sort, direction, thenBy = [], filters = [], visibleKeys = [] }) {
	const turningOn = !unique;
	const shown = new Set([...visibleKeys, uniqueRowsColumn]);
	if (turningOn) {
		const keep = !sort || shown.has(sort);
		return {
			unique: true,
			sort: keep && sort ? sort : uniqueRowsColumn,
			direction: keep && sort ? direction : "desc",
			thenBy: keep ? thenBy.filter((key) => shown.has(key.column)) : [],
			filters,
		};
	}
	const keep = sort !== uniqueRowsColumn;
	return {
		unique: false,
		sort: keep ? sort : "",
		direction: keep ? direction : "asc",
		thenBy: keep ? thenBy.filter((key) => key.column !== uniqueRowsColumn) : [],
		filters: filters.filter((filter) => filter.column !== uniqueRowsColumn),
	};
}

// uniqueRowsLabel is the toggle's state and the Columns button's note.
export function uniqueRowsLabel(unique) {
	return unique
		? { checked: true, columnsTitle: "Showing unique rows: one per combination of the shown columns" }
		: { checked: false, columnsTitle: "" };
}

// alreadyUniqueOn names the columns of the table's verified key when the view
// shows them all, so each row is already one of its kind and grouping would
// read the table for nothing: ["Order ID"]. Null otherwise.
export function alreadyUniqueOn(uniqueKey, columns) {
	if (!uniqueKey?.length) return null;
	const shown = uniqueKey.map((key) => (columns || []).find((column) => column.key === key));
	return shown.every(Boolean) ? shown.map((column) => column.label || column.key) : null;
}

// uniqueRowsNote says when turning unique rows on found no duplicates: sorted
// by their count, most first, a first row that stands for one row means every
// row is already unique on the shown columns. Null otherwise, or when the
// sort does not tell.
export function uniqueRowsNote({ sort, direction, rows = [] }) {
	if (sort !== uniqueRowsColumn || direction !== "desc" || !rows.length) return null;
	const most = Number(rows[0]?.[uniqueRowsColumn]);
	return most === 1 ? "No duplicates: every row is already unique on the shown columns" : null;
}
