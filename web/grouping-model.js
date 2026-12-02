(function initializeGroupingModel(root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlineGrouping = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function groupingModelFactory() {
	"use strict";

	function aggregateKey(measure) {
		return `__aggregate__${String(measure.function || "").toLowerCase()}__${measure.column || "rows"}`;
	}

	function buildGroupedNodes(rows, dimensions, measures, options = {}) {
		const allowParentSummaries = options.allowParentSummaries !== false;
		const roots = [];
		const childrenByKey = new Map([["", roots]]);
		for (const row of rows || []) {
			let parentKey = "";
			let parentPath = [];
			for (let level = 0; level < dimensions.length; level += 1) {
				const value = row[dimensions[level]];
				const key = `${parentKey}\u001f${String(value)}`;
				const path = [...parentPath, { dimension: dimensions[level], value }];
				const children = childrenByKey.get(parentKey);
				let node = children.find((candidate) => candidate.key === key);
				if (!node) {
					node = { key, label: value === null || value === undefined || value === "" ? "(Blank)" : String(value), path, children: [], leaves: [], values: {} };
					children.push(node);
					childrenByKey.set(key, node.children);
				}
				node.leaves.push(row);
				parentKey = key;
				parentPath = path;
			}
		}
		const summarize = (node) => {
			node.children.forEach(summarize);
			if (node.children.length && !allowParentSummaries) return;
			for (const measure of measures || []) {
				const key = aggregateKey(measure);
				const values = node.leaves.map((row) => Number(row[key])).filter(Number.isFinite);
				if (!values.length) continue;
				switch (String(measure.function).toLowerCase()) {
				case "count":
				case "sum": node.values[key] = values.reduce((total, value) => total + value, 0); break;
				case "min": node.values[key] = Math.min(...values); break;
				case "max": node.values[key] = Math.max(...values); break;
				case "average": if (!node.children.length) node.values[key] = values[0]; break;
				}
			}
		};
		roots.forEach(summarize);
		return roots;
	}

	return { aggregateKey, buildGroupedNodes };
});
