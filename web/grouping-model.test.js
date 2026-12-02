const test = require("node:test");
const assert = require("node:assert/strict");
const { aggregateKey, buildGroupedNodes } = require("./grouping-model.js");

const measures = [
	{ function: "count", column: "" },
	{ function: "sum", column: "sales" },
	{ function: "average", column: "sales" },
];

test("builds hierarchy rows with safe parent summaries", () => {
	const rows = [
		{ region: "Central", status: "Open", [aggregateKey(measures[0])]: 2, [aggregateKey(measures[1])]: 20, [aggregateKey(measures[2])]: 10 },
		{ region: "Central", status: "Closed", [aggregateKey(measures[0])]: 3, [aggregateKey(measures[1])]: 45, [aggregateKey(measures[2])]: 15 },
	];
	const roots = buildGroupedNodes(rows, ["region", "status"], measures);
	assert.equal(roots.length, 1);
	assert.equal(roots[0].children.length, 2);
	assert.deepEqual(roots[0].children[0].path, [{ dimension: "region", value: "Central" }, { dimension: "status", value: "Open" }]);
	assert.equal(roots[0].values[aggregateKey(measures[0])], 5);
	assert.equal(roots[0].values[aggregateKey(measures[1])], 65);
	assert.equal(roots[0].values[aggregateKey(measures[2])], undefined);
	assert.equal(roots[0].children[0].values[aggregateKey(measures[2])], 10);
});

test("suppresses partial parent summaries when leaf groups are truncated", () => {
	const rows = [{ region: "Central", status: "Open", [aggregateKey(measures[0])]: 2 }];
	const roots = buildGroupedNodes(rows, ["region", "status"], measures, { allowParentSummaries: false });
	assert.deepEqual(roots[0].values, {});
	assert.equal(roots[0].children[0].values[aggregateKey(measures[0])], 2);
});
