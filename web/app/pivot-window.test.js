import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ cellsDrawnWhole, drawsWindow, groupsInPlan, longestCells, pivotRowWindow, revealingScrollTop, rowsToRead, widestRows }, { pivotRowPlan }] = await loadBrowserModules(["./pivot-window.js", "./pivot-rows.js"]);

const view = { rowHeight: 28, headerHeight: 36, viewportHeight: 636 };

test("a small pivot is drawn whole and a large one by its rows near the view", () => {
	assert.equal(drawsWindow(30, 80), false, "few cells");
	assert.equal(drawsWindow(30, 500), true, "few rows, but wide: its columns are what is many");
	assert.equal(drawsWindow(500, 4), false, "few cells");
	assert.equal(drawsWindow(61, cellsDrawnWhole), true);
	assert.equal(drawsWindow(5005, 15), true);
});

test("the rows drawn stay few wherever a large pivot is scrolled, and cover the view", () => {
	const rows = 5006;
	const height = view.headerHeight + (rows * view.rowHeight);
	for (const scrollTop of [0, 1, 27, 28, 5000, 70_123, height - view.viewportHeight]) {
		const { start, end, topSpacer, bottomSpacer } = pivotRowWindow({ ...view, rows, columns: 15, scrollTop });
		assert.ok(end - start <= 23 + 24, `${end - start} rows at ${scrollTop}`);
		assert.ok(topSpacer <= scrollTop, "nothing blank at the top");
		assert.ok(topSpacer + ((end - start) * view.rowHeight) >= Math.min(rows * view.rowHeight, scrollTop + view.viewportHeight - view.headerHeight), "nor at the bottom");
		assert.equal(topSpacer + ((end - start) * view.rowHeight) + bottomSpacer, rows * view.rowHeight, "the scroll bar covers every row");
	}
});

test("a scroll position past the end, as after a collapse, still draws the last rows", () => {
	const { start, end } = pivotRowWindow({ ...view, rows: 100, columns: 15, scrollTop: 140_000 });
	assert.equal(end, 100);
	assert.ok(start < 80 && start > 50);
});

test("a very wide pivot draws fewer rows out of view", () => {
	const wide = pivotRowWindow({ ...view, rows: 1000, columns: 400, scrollTop: 14_000 });
	const narrow = pivotRowWindow({ ...view, rows: 1000, columns: 15, scrollTop: 14_000 });
	assert.equal((narrow.end - narrow.start) - (wide.end - wide.start), 16);
});

test("a row is brought into view with the least scrolling, clear of the headings", () => {
	assert.equal(revealingScrollTop(5, { ...view, scrollTop: 0 }), 0, "already in view");
	assert.equal(revealingScrollTop(5, { ...view, scrollTop: 1000 }), 140, "above the view: just under the headings");
	assert.equal(revealingScrollTop(100, { ...view, scrollTop: 0 }), 36 + 2800 + 28 - 636, "below the view: at its foot");
	assert.equal(revealingScrollTop(3, { ...view, viewportHeight: 40, scrollTop: 0 }), 84, "a view shorter than a row shows its top");
});

test("columns are measured by the longest text of each look", () => {
	const cell = (textContent, className = "") => ({ textContent, className });
	const lines = [[cell("West"), cell("10")], [cell("Southwest"), cell("7")], [cell("East"), cell("1,000,000")], [cell("Total"), cell("12", "partial")]];
	assert.deepEqual(widestRows(lines), [1, 2, 3], "row 3 for its own look");
	assert.deepEqual(widestRows([lines[0], lines[1]], (row) => (row ? "bold" : "")), [0, 1]);
});

test("every group of a large pivot can be closed or opened, drawn or not", () => {
	const node = (key, label, children = []) => ({ key, label, children });
	const nodes = [node("w", "West", [node("w1", "A"), node("w2", "B")]), node("e", "East", [node("e1", "C")])];
	const collapsed = new Set(["w"]);
	const found = (options) => groupsInPlan(pivotRowPlan(nodes, { collapsed, depth: 2, ...options }), collapsed).map(({ group, shut, row }) => [group.key, shut, row]);
	assert.deepEqual(found({}), [["w", true, 0], ["e", false, 1]]);
	assert.deepEqual(found({ tabular: true, atBottom: true }), [["w", true, 0], ["e", false, 1]], "on the group's first row when it has none of its own");
});

// scale (round 32): a year of days across froze the page for three seconds as
// whole rows of it were laid out to measure the columns.
test("a wide pivot's columns are measured by a few cells, one for each shape of text", () => {
	const cell = (textContent, className = "pivot-value") => ({ textContent, className });
	const line = (label, amounts, className) => [cell(label, "pivot-row-label"), ...amounts.map((amount) => cell(amount, className))];
	const days = 400;
	const lines = [
		line("West", Array.from({ length: days }, (_, index) => `$${100 + (index % 800)}`)),
		line("Southwest", Array.from({ length: days }, (_, index) => (index === 7 ? "$1,234,567" : "—"))),
		line("Total", Array.from({ length: days }, () => "$9,999")),
	];
	const samples = longestCells(lines, 1, (row) => (row === 2 ? "pivot-total-row" : ""));
	assert.ok(samples.length <= 6, `${samples.length} cells measured of ${3 * (days + 1)}`);
	const standsFor = (column) => samples.filter(({ columns }) => columns.includes(column)).map(({ row, column: at }) => lines[row][at].textContent);
	assert.deepEqual(standsFor(8), ["$1,234,567", "$9,999"], "its own longest of each look");
	assert.deepEqual(standsFor(20), ["$100", "$9,999"], "another column's of the same shape");
	assert.deepEqual(standsFor(0), ["Southwest", "Total"], "labels each stand for themselves");
});

test("a large pivot is first read by a bounded number of its rows, with its totals", () => {
	const read = rowsToRead(9300, 9301, 366, 10_000);
	assert.ok(read.length * 366 <= 11_000, `${read.length} rows`);
	assert.ok(read.includes(0) && read.includes(9300) && read.some((row) => row > 8000), "the first, the last and some between");
	assert.deepEqual(rowsToRead(5, 6, 10), [0, 1, 2, 3, 4, 5], "all of a small one");
	assert.deepEqual(rowsToRead(5, 6, 10, Infinity), [0, 1, 2, 3, 4, 5]);
	assert.ok(rowsToRead(9300, 9301, 5000).length <= 6);
});
