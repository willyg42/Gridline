(function initializePivotModel(root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlinePivot = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function pivotModelFactory() {
	"use strict";

	function aggregateKey(measure) {
		let key = `__aggregate__${String(measure.function || "").toLowerCase()}__${measure.column || "rows"}`;
		// A value limited to rows that meet a condition has its own key, the same one the server uses.
		const when = measure.when;
		if (when && when.column && when.operator) {
			key += `__if__${when.column}__${when.operator}`;
			if (!["is_blank", "is_not_blank", "today", "this_week"].includes(when.operator)) {
				key += `__${when.value ?? ""}`;
				if (when.operator === "between" || when.operator === "not_between") key += `__${when.valueTo ?? ""}`;
			}
		}
		return key;
	}

	function tupleKey(values) {
		return JSON.stringify(values.map((value) => value ?? null));
	}

	function pathFor(fields, row) {
		return fields.map((field) => ({ dimension: field, value: row[field] ?? null }));
	}

	function labelFor(path) {
		return path.map(({ value }) => value === null || value === "" ? "Blank" : String(value)).join(" · ");
	}

	function buildRowTree(rowTuples, fields) {
		// With no row fields (columns only) there is one row holding the totals.
		if (!fields.length) return [{ key: tupleKey([]), level: 0, label: "Total", path: [], children: [], leaf: true }];
		const roots = [];
		for (const tuple of rowTuples) {
			let siblings = roots;
			const path = [];
			for (let level = 0; level < fields.length; level += 1) {
				path.push({ dimension: fields[level], value: tuple[level] });
				const key = tupleKey(path.map(({ value }) => value));
				let node = siblings.find((candidate) => candidate.key === key);
				if (!node) {
					node = { key, level, label: tuple[level] === null || tuple[level] === "" ? "Blank" : String(tuple[level]), path: path.map((part) => ({ ...part })), children: [], leaf: level === fields.length - 1 };
					siblings.push(node);
				}
				siblings = node.children;
			}
		}
		return roots;
	}

	function leafKeys(node) {
		return node.children.length ? node.children.flatMap(leafKeys) : [node.key];
	}

	// rollup combines the values of child rows for a parent row. Counts and sums
	// add up, minimum and maximum take the extreme; an average cannot be rebuilt
	// from averages, so it is left blank rather than shown wrong.
	function rollup(rows, measures) {
		const totals = {};
		for (const measure of measures) {
			const key = aggregateKey(measure);
			const values = rows.map((row) => Number(row?.[key])).filter(Number.isFinite);
			if (!values.length) continue;
			switch (String(measure.function).toLowerCase()) {
			case "count":
			case "sum": totals[key] = values.reduce((total, value) => total + value, 0); break;
			case "min": totals[key] = Math.min(...values); break;
			case "max": totals[key] = Math.max(...values); break;
			}
		}
		return totals;
	}

	// showAsFraction turns a value into its share of a total, for "show values as":
	// "percentOfGrand", "percentOfRow" or "percentOfColumn". The totals are the
	// grand total, the row's total and the column's total of the same value.
	// It returns null when the share is undefined (no total, or a total of zero).
	function showAsFraction(kind, value, totals) {
		const denominator = Number({ percentOfGrand: totals?.grand, percentOfRow: totals?.row, percentOfColumn: totals?.column }[kind]);
		const number = Number(value);
		if (!Number.isFinite(number) || !Number.isFinite(denominator) || denominator === 0) return null;
		return number / denominator;
	}

	// varianceKinds are the "show values as" choices that compare a value with another one:
	// with a second value in the same cell, or with the same value in the column before.
	const varianceKinds = ["diffFromValue", "percentDiffFromValue", "diffFromPreviousColumn", "percentDiffFromPreviousColumn"];

	// varianceOf compares a value with a base. amount is the difference, or the difference as
	// a share of the base's size for a percent kind. favourable says whether the change is
	// good: a rise is good when higher is better (the default, like revenue), a fall is good
	// when lower is better (like cost); no change is neither. flagged is true when the change
	// is at least flagAbove percent of the base. It returns null when there is nothing to
	// compare, or when a percentage has a base of zero.
	function varianceOf(kind, value, base, { direction = "higher", flagAbove = null } = {}) {
		const blank = (item) => item === null || item === undefined || item === "";
		if (blank(value) || blank(base)) return null;
		const current = Number(value);
		const reference = Number(base);
		if (!Number.isFinite(current) || !Number.isFinite(reference)) return null;
		const difference = current - reference;
		const percent = kind.startsWith("percent");
		if (percent && reference === 0) return null;
		const change = reference === 0 ? (difference === 0 ? 0 : Infinity) : Math.abs(difference / reference);
		return {
			amount: percent ? difference / Math.abs(reference) : difference,
			favourable: difference === 0 ? null : direction === "lower" ? difference < 0 : difference > 0,
			flagged: Number.isFinite(Number(flagAbove)) && flagAbove !== null && change * 100 >= Number(flagAbove) && difference !== 0,
		};
	}

	// sortRowNodes orders the row hierarchy by label at every level ("asc" or
	// "desc"); any other direction keeps the server's order. Blank sorts last.
	function sortRowNodes(nodes, direction) {
		if (direction !== "asc" && direction !== "desc") return nodes;
		const sign = direction === "asc" ? 1 : -1;
		const blank = (node) => node.label === "Blank";
		return [...nodes].sort((a, b) => {
			if (blank(a) !== blank(b)) return blank(a) ? 1 : -1;
			return sign * a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" });
		}).map((node) => (node.children.length ? { ...node, children: sortRowNodes(node.children, direction) } : node));
	}

	function buildPivotMatrix(result, config) {
		const rowFields = Array.isArray(config?.rows) ? config.rows : [];
		const columnFields = Array.isArray(config?.columns) ? config.columns : [];
		const measures = Array.isArray(config?.measures) ? config.measures : [];
		const leafRows = Array.isArray(result?.leaf?.rows) ? result.leaf.rows : [];
		const rowTupleMap = new Map();
		const columnTupleMap = new Map();
		const cells = new Map();
		for (const row of result?.rowTotals?.rows || []) {
			const tuple = rowFields.map((field) => row[field] ?? null);
			rowTupleMap.set(tupleKey(tuple), tuple);
		}
		for (const row of result?.columnTotals?.rows || []) {
			const tuple = columnFields.map((field) => row[field] ?? null);
			columnTupleMap.set(tupleKey(tuple), tuple);
		}
		for (const row of leafRows) {
			const rowTuple = rowFields.map((field) => row[field] ?? null);
			const columnTuple = columnFields.map((field) => row[field] ?? null);
			const rowKey = tupleKey(rowTuple);
			const columnKey = tupleKey(columnTuple);
			if (!rowTupleMap.has(rowKey)) rowTupleMap.set(rowKey, rowTuple);
			if (!columnTupleMap.has(columnKey)) columnTupleMap.set(columnKey, columnTuple);
			cells.set(`${rowKey}\u001f${columnKey}`, row);
		}
		const rowTotals = new Map((result?.rowTotals?.rows || []).map((row) => [tupleKey(rowFields.map((field) => row[field] ?? null)), row]));
		const columnTotals = new Map((result?.columnTotals?.rows || []).map((row) => [tupleKey(columnFields.map((field) => row[field] ?? null)), row]));
		const columns = [...columnTupleMap.entries()].map(([key, tuple]) => ({ key, tuple, path: columnFields.map((field, index) => ({ dimension: field, value: tuple[index] })), label: columnFields.length ? labelFor(pathFor(columnFields, Object.fromEntries(columnFields.map((field, index) => [field, tuple[index]])))) : "Total" }));
		const rows = buildRowTree([...rowTupleMap.values()], rowFields);
		// Parent rows (the outer levels of an outline) show the rolled-up values of
		// their children, unless the result was cut short and would add up wrong.
		const complete = !result?.leaf?.truncated && !result?.rowTotals?.truncated;
		const parentTotals = new Map();
		const parentCells = new Map();
		const summarize = (nodes) => {
			for (const node of nodes) {
				if (!node.children.length) continue;
				summarize(node.children);
				if (!complete) continue;
				const keys = leafKeys(node);
				parentTotals.set(node.key, rollup(keys.map((key) => rowTotals.get(key)), measures));
				for (const column of columns) parentCells.set(`${node.key}\u001f${column.key}`, rollup(keys.map((key) => cells.get(`${key}\u001f${column.key}`)), measures));
			}
		};
		summarize(rows);
		return {
			rowFields,
			columnFields,
			measures,
			rows,
			parentTotals,
			parentCells,
			columns,
			cells,
			rowTotals,
			columnTotals,
			grandTotal: result?.grandTotal?.rows?.[0] || {},
			aggregateKey,
		};
	}

	return { aggregateKey, buildPivotMatrix, labelFor, showAsFraction, sortRowNodes, tupleKey, varianceKinds, varianceOf };
});
