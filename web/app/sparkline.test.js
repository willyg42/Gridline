import test from "node:test";
import assert from "node:assert/strict";

// A small stand-in for the page: elements with attributes, classes and children.
const page = { createElementNS: (_, name) => new FakeElement(name) };
class FakeElement {
	constructor(name) {
		this.ownerDocument = page;
		this.name = name;
		this.attributes = {};
		this.children = [];
		this.classes = new Set();
		this.classList = { add: (name) => this.classes.add(name) };
		this.text = "";
		this.title = "";
	}
	setAttribute(name, value) { this.attributes[name] = value; }
	getAttribute(name) { return this.attributes[name]; }
	append(...children) { this.children.push(...children); }
	replaceChildren(...children) { this.children = children; this.text = ""; }
	set textContent(value) { this.text = value; this.children = []; }
	get textContent() { return this.text; }
}
const { fillSparkline, fillSparklineNote } = await import("./sparkline.js");

const markers = (svg) => svg.children.filter((child) => child.name === "circle" && String(child.attributes.class).includes("marker")).map((child) => child.attributes.class.replace("sparkline-marker ", ""));

test("a rising line keeps its high mark on top of the last point, and the svg is hidden from screen readers", () => {
	const cell = new FakeElement("td");
	fillSparkline(cell, [1, 2, 5], ["Jan", "Feb", "Mar"], "line", (value) => `$${value}`);
	const [svg] = cell.children;
	assert.equal(svg.attributes["aria-hidden"], "true");
	assert.deepEqual(markers(svg), ["last", "low", "high"], "the last point is drawn first, under the high and low");
	assert.equal(cell.getAttribute("aria-label"), "From $1 (Jan) to $5 (Mar); high $5 (Mar), low $1 (Jan)");
	assert.equal(cell.title, cell.getAttribute("aria-label"));
});

test("a level line marks only its last point", () => {
	const cell = new FakeElement("td");
	fillSparkline(cell, [3, 3, 3], ["A", "B", "C"], "line");
	assert.deepEqual(markers(cell.children[0]), ["last"]);
});

test("columns colour their highest and lowest, and draw a zero line under negatives", () => {
	const cell = new FakeElement("td");
	fillSparkline(cell, [2, -1, 4], ["A", "B", "C"], "column");
	const [svg] = cell.children;
	assert.equal(svg.children[0].name, "line", "a zero line when a value is negative");
	const bars = svg.children.filter((child) => child.name === "rect").map((child) => child.attributes.class);
	assert.deepEqual(bars, ["sparkline-bar", "sparkline-bar negative low", "sparkline-bar high"]);
	const positive = new FakeElement("td");
	fillSparkline(positive, [2, 4], ["A", "B"], "column");
	assert.ok(!positive.children[0].children.some((child) => child.name === "line"), "no zero line without negatives");
});

test("too few values, or a reason, show a dash that says why", () => {
	const cell = new FakeElement("td");
	fillSparkline(cell, [null, 7], ["A", "B"], "line");
	assert.equal(cell.textContent, "—");
	assert.equal(cell.getAttribute("aria-label"), "B: 7");
	const note = new FakeElement("td");
	fillSparklineNote(note, "A trend needs two or more columns to run across");
	assert.equal(note.textContent, "—");
	assert.equal(note.title, "A trend needs two or more columns to run across");
	assert.ok(note.classes.has("sparkline-cell"));
});
