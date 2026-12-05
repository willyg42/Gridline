(function initializePivotModel(root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlinePivot = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function pivotModelFactory() {
	"use strict";

	function aggregateKey(measure) {
		return `__aggregate__${String(measure.function || "").toLowerCase()}__${measure.column || "rows"}`;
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
		return {
			rowFields,
			columnFields,
			measures,
			rows: buildRowTree([...rowTupleMap.values()], rowFields),
			columns,
			cells,
			rowTotals,
			columnTotals,
			grandTotal: result?.grandTotal?.rows?.[0] || {},
			aggregateKey,
		};
	}

	return { aggregateKey, buildPivotMatrix, labelFor, tupleKey };
});
