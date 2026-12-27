import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ columnPlace, drawAcross, drawHeadings, headingCells, holdWideColumns, pivotColumnWindow, widePivot }, { elements }] = await loadBrowserModules(["./pivot-columns.js", "./elements.js"]);

// A pivot of two label columns, the first pinned, and a year of days.
const days = 365;
const columns = [{ width: 240, label: true, pinned: true }, { width: 150, label: true, pinned: false }, ...Array.from({ length: days }, (_, index) => ({ width: index % 7 ? 150 : 180, label: false, pinned: false }))];
const drawn = { gutter: 52, columns };
const total = columns.slice(2).reduce((sum, column) => sum + column.width, 0);

test("only the columns near the view are drawn, and the spacers have the room of the rest", () => {
	for (const scrollLeft of [0, 149, 150, 5000, 30_001, total]) {
		const { start, end, left, right } = pivotColumnWindow(drawn, { scrollLeft, viewportWidth: 1000 });
		const width = columns.slice(start, end).reduce((sum, column) => sum + column.width, 0);
		assert.equal(left + width + right, total, "the pivot scrolls as far as when whole");
		assert.ok(end - start <= 13, `${end - start} columns at ${scrollLeft}`);
		// The second label scrolls away under the first.
		const from = Math.min(scrollLeft, total + 150 - (1000 - 52 - 240)) - 150;
		assert.ok(left <= Math.max(0, from), "nothing blank at the left");
		assert.ok(left + width >= Math.min(total, from + 1000 - 52 - 240), "nor at the right");
	}
});

test("a group of columns under one name is drawn whole", () => {
	const starts = Array.from({ length: Math.ceil(days / 5) }, (_, index) => 2 + (index * 5));
	const { start, end } = pivotColumnWindow(drawn, { scrollLeft: 9000, viewportWidth: 1000, starts });
	assert.ok(starts.includes(start) && starts.includes(end), `${start} to ${end}`);
	const last = pivotColumnWindow(drawn, { scrollLeft: total, viewportWidth: 1000, starts });
	assert.equal(last.end, columns.length);
});

// Enough of an element for a row and its cells.
class FakeNode {
	constructor(name = "") { Object.assign(this, { name, children: [], parentElement: null, style: {}, attributes: {}, className: name, colSpan: 1 }); }
	setAttribute(name, value) { this.attributes[name] = value; }
	getAttribute(name) { return this.attributes[name] ?? null; }
	get classList() { return { contains: (name) => this.className === name }; }
	get at() { return this.parentElement.children.indexOf(this); }
	get nextSibling() { return this.parentElement.children[this.at + 1] || null; }
	get previousSibling() { return this.parentElement.children[this.at - 1] || null; }
	remove() { if (this.parentElement) this.parentElement.children.splice(this.at, 1); this.parentElement = null; }
	insert(at, nodes) { nodes.forEach((node, index) => { node.remove(); this.children.splice(at + index, 0, node); node.parentElement = this; }); }
	append(...nodes) { this.insert(this.children.length, nodes); }
	after(...nodes) { this.parentElement.insert(this.at + 1, nodes); }
	before(...nodes) { this.parentElement.insert(this.at, nodes); }
	replaceChildren(...nodes) { for (const child of [...this.children]) child.remove(); this.append(...nodes); }
	querySelectorAll() { return this.children; }
}

const shownIn = (row) => row.children.map(({ name }) => name).filter(Boolean).join(" ");

function withFakeNodes(t) {
	const { createElement } = globalThis.document;
	const { head } = elements;
	globalThis.document.createElement = () => new FakeNode();
	elements.head = new FakeNode();
	t.after(() => {
		globalThis.document.createElement = createElement;
		elements.head = head;
	});
}

test("a sideways scroll keeps the cells that stay in view and draws only the new ones", (t) => {
	withFakeNodes(t);
	const row = new FakeNode();
	row.append(new FakeNode("#"), new FakeNode("label"));
	const made = [];
	const cellsIn = (start, end) => Array.from({ length: end - start }, (_, index) => { made.push(start + index); return new FakeNode(`c${start + index}`); });
	const show = (start, end) => { made.length = 0; drawAcross(row, 2, { start, end, left: start > 1 ? 10 : 0, right: 10 }, cellsIn); return shownIn(row); };
	assert.equal(show(1, 5), "# label c1 c2 c3 c4");
	const kept = row.children.find(({ name }) => name === "c3");
	assert.equal(show(3, 7), "# label c3 c4 c5 c6");
	assert.deepEqual(made, [5, 6]);
	assert.equal(row.children.find(({ name }) => name === "c3"), kept, "a cell in view is not replaced under the pointer");
	assert.equal(show(2, 5), "# label c2 c3 c4");
	assert.deepEqual(made, [2]);
	assert.equal(show(20, 22), "# label c20 c21", "a jump past them all");
	assert.equal(show(1, 3), "# label c1 c2");
	assert.equal(row.children[2].style.display, "none", "no room at the left, but the spacer keeps its place");
	assert.equal(row.children.length, 6);
});

test("every heading is there to read, drawn or not, and says its place to a screen reader", (t) => {
	withFakeNodes(t);
	const row = new FakeNode();
	const names = ["#", "Region", ...Array.from({ length: 50 }, (_, index) => `Day ${index + 1}`)];
	row.append(...names.map((name) => new FakeNode(name)));
	const band = { row: new FakeNode(), cells: Array.from({ length: 25 }, (_, index) => Object.assign(new FakeNode(`Group ${index + 1}`), { colSpan: 2 })) };
	band.row.append(new FakeNode("#"), new FakeNode(""), ...band.cells);
	elements.head.append(band.row, row);
	const held = holdWideColumns({ row, labels: 1, band });
	assert.deepEqual(held.starts.slice(0, 3), [1, 3, 5]);
	drawHeadings(held, { start: 11, end: 15, left: 1500, right: 5400 });
	assert.equal(shownIn(row), "# Region Day 11 Day 12 Day 13 Day 14");
	assert.equal(shownIn(band.row), "# Group 6 Group 7");
	assert.equal(row.children[2].style.width, "1500px");
	assert.deepEqual(headingCells().map(({ name }) => name), names);
	assert.equal(headingCells()[12].getAttribute("aria-colindex"), "13", "Day 11, after the row numbers and Region");
	assert.deepEqual([columnPlace(0), columnPlace(11), row.children[columnPlace(11) - 1].name], [2, 4, "Day 11"], "a style rule finds it");
	elements.head.replaceChildren();
	assert.equal(widePivot(), null, "another pivot, or none, is not read by these");
	assert.equal(columnPlace(11), 13);
});
