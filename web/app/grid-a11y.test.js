import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ elements }, a11y] = await loadBrowserModules(["./elements.js", "./grid-a11y.js"]);

function fakeNode(tag, classes = [], children = []) {
	const node = {
		tagName: tag.toUpperCase(), attributes: {}, children, id: "",
		classList: { contains: (name) => classes.includes(name), [Symbol.iterator]: () => classes[Symbol.iterator]() },
		setAttribute(name, value) { this.attributes[name] = value; }, hasAttribute(name) { return name in this.attributes; },
		removeAttribute(name) { delete this.attributes[name]; if (name === "id") this.id = ""; },
	};
	for (const child of children) child.parentElement = node;
	return node;
}

test("every drawn row and cell gets its role, and spacers are hidden", () => {
	const header = fakeNode("tr", [], [fakeNode("th", ["row-number"]), fakeNode("th", ["sortable"])]);
	const row = fakeNode("tr", [], [fakeNode("td", ["row-number"]), fakeNode("td", ["number"]), fakeNode("td", ["calculated-add-cell"])]);
	const spacer = fakeNode("tr", ["virtual-spacer"], [fakeNode("td")]);
	fakeNode("thead", [], [header]);
	fakeNode("tbody", [], [row, spacer]);
	elements.dataGrid = { querySelectorAll: () => [header, row, spacer] };
	a11y.labelGridRoles();
	assert.deepEqual([header, row].map((item) => item.attributes.role), ["row", "row"]);
	assert.deepEqual(header.children.map((cell) => cell.attributes.role), ["columnheader", "columnheader"]);
	assert.deepEqual(row.children.map((cell) => cell.attributes.role), ["rowheader", "gridcell", "presentation"]);
	assert.equal(row.children[1].attributes["aria-selected"], "false");
	assert.equal(row.children[2].attributes["aria-hidden"], "true");
	assert.deepEqual([spacer.attributes.role, spacer.attributes["aria-hidden"]], ["presentation", "true"]);
});

test("the grid says its size, or -1 rows when that is not known, and names its active cell", () => {
	const grid = fakeNode("div");
	elements.grid = grid;
	a11y.describeGrid({ rows: null, columns: 9 });
	assert.deepEqual([grid.attributes["aria-rowcount"], grid.attributes["aria-colcount"], grid.attributes["aria-readonly"]], ["-1", "9", "false"]);
	a11y.describeGrid({ rows: 5_000_000, columns: 9, readOnly: true });
	assert.deepEqual([grid.attributes["aria-rowcount"], grid.attributes["aria-readonly"]], ["5000001", "true"]);
	const cell = fakeNode("td");
	a11y.pointAtActiveCell(cell);
	assert.deepEqual([cell.id, grid.attributes["aria-activedescendant"]], [a11y.activeCellId, a11y.activeCellId]);
	a11y.pointAtActiveCell(null);
	assert.equal("aria-activedescendant" in grid.attributes, false);
});
