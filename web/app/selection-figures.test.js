import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadBrowserModules } from "./test-env.js";

const [{ elements }, { figureParts, figuresThatFit, registerSelectionFigures }] = await loadBrowserModules(["./elements.js", "./selection-figures.js"]);

const whole = "All 5,000 rows  ·  Count 5,000  ·  Sum 60  ·  Average 20  ·  Min 10  ·  Max 30";
const parts = figureParts(whole);
const names = (kept) => kept.map((index) => parts[index].split(" ")[0]);

test("the summary is split into its figures", () => {
	assert.deepEqual(parts, ["All 5,000 rows", "Count 5,000", "Sum 60", "Average 20", "Min 10", "Max 30"]);
	assert.deepEqual(figureParts("Pivot table · select cells to copy them"), ["Pivot table · select cells to copy them"]);
	assert.deepEqual(figureParts(""), []);
});

test("figures that do not fit on two lines give way, the sum last", () => {
	const widths = [100, 100, 100, 100, 100, 100];
	assert.deepEqual(names(figuresThatFit(parts, widths, 310, 5)), ["All", "Count", "Sum", "Average", "Min", "Max"], "three to a line");
	assert.deepEqual(names(figuresThatFit(parts, widths, 300, 5)), ["All", "Count", "Sum", "Average"], "two to a line");
	assert.deepEqual(names(figuresThatFit(parts, widths, 150, 5)), ["All", "Sum"], "one to a line");
	assert.deepEqual(names(figuresThatFit(parts, widths, 50, 5)), ["All"], "one is always shown, cut short");
	assert.deepEqual(figuresThatFit([], [], 100), []);
});

// Five reviewers (round 30): a selected column squeezed the sheet tabs to half
// their size, and cut off Min and Max with no way to read them.
test("cut figures keep the whole text in a tooltip and a list that opens by keyboard and closes on Escape", (t) => {
	const node = (extra = {}) => ({
		hidden: false, title: "", children: [], attributes: {}, listeners: {}, style: {},
		setAttribute(name, value) { this.attributes[name] = value; },
		getAttribute(name) { return this.attributes[name] ?? null; },
		addEventListener(type, handler) { this.listeners[type] = handler; },
		replaceChildren(...children) { this.children = children; },
		contains(other) { return other === this; },
		getBoundingClientRect: () => ({ width: 100, right: 500, top: 800 }),
		focus() { document.activeElement = this; },
		...extra,
	});
	const kept = { ...elements };
	const globals = ["MutationObserver", "ResizeObserver", "getComputedStyle"].map((name) => [name, globalThis[name]]);
	const { createElement } = document;
	t.after(() => {
		Object.assign(elements, kept);
		for (const [name, value] of globals) globalThis[name] = value;
		document.createElement = createElement;
		delete document.activeElement;
	});
	const redraw = [];
	globalThis.MutationObserver = class { constructor(run) { redraw.push(run); } observe() {} };
	globalThis.ResizeObserver = class { observe() {} };
	globalThis.getComputedStyle = () => ({ columnGap: "5px" });
	document.createElement = () => node({ scrollWidth: 100 });
	let open = false;
	Object.assign(elements, {
		selectionSummary: { textContent: whole }, selectionFigures: node({ clientWidth: 210 }), selectionMore: node({ hidden: true }), selectionListItems: node(),
		selectionList: node({ showPopover() { open = true; }, hidePopover() { open = false; }, offsetWidth: 80, offsetHeight: 90 }),
		grid: node(),
	});
	registerSelectionFigures();
	const { selectionFigures: figures, selectionMore: more, selectionList: list } = elements;
	assert.deepEqual(figures.children.filter((span) => !span.hidden).map((span) => span.textContent), ["All 5,000 rows", "Count 5,000", "Sum 60", "Average 20"]);
	assert.equal(more.hidden, false);
	assert.equal(figures.title, whole);
	more.listeners.click();
	assert.ok(open);
	assert.equal(more.getAttribute("aria-expanded"), "true");
	assert.equal(document.activeElement, list);
	assert.deepEqual(elements.selectionListItems.children.map((item) => item.textContent), parts);
	let stopped = 0;
	list.listeners.keydown({ key: "Escape", preventDefault() {}, stopPropagation() { stopped += 1; } });
	assert.equal(open, false);
	assert.equal(stopped, 1, "the panel beside the grid stays open");
	assert.equal(document.activeElement, more);
	elements.selectionSummary.textContent = "Count 1";
	redraw[0]();
	assert.equal(more.hidden, true, "nothing is cut, so there is nothing more");
	assert.equal(figures.title, "");
});

test("the sheet tabs' room does not depend on the figures' length", () => {
	const styles = fs.readFileSync(new URL("../styles.css", import.meta.url), "utf8");
	// A basis of 0 and a fixed least width: the text never asks for room.
	assert.match(styles, /\.selection-area \{ flex: 1 1 0; min-width: \d+px;/);
	assert.match(styles, /\.selection-figures \{ flex: 1 1 0; min-width: 0;/);
});

test("the note about typed values is short in the bar and is kept next to the sum", async () => {
	const { figuresThatFit, shortFigure } = await import("./selection-figures.js");
	assert.equal(shortFigure("Snowflake values: 1 typed value on this sheet not included"), "Excludes 1 typed value");
	const parts = ["All 9 rows", "Snowflake values: 1 typed value on this sheet not included", "Count 9", "Sum 40"];
	assert.deepEqual(figuresThatFit(parts, [60, 250, 60, 60], 200, 0, 1), [0, 3]);
	assert.deepEqual(figuresThatFit(parts, [60, 150, 60, 60], 300, 0, 1), [0, 1, 3], "before the count");
});
