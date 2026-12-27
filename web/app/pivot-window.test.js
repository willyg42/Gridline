import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ cellsDrawnWhole, drawsWindow, groupsInPlan, pivotRowWindow, revealingScrollTop, widestRows }, { pivotRowPlan }] = await loadBrowserModules(["./pivot-window.js", "./pivot-rows.js"]);

const view = { rowHeight: 28, headerHeight: 36, viewportHeight: 636 };

test("a small pivot is drawn whole and a large one by its rows near the view", () => {
	assert.equal(drawsWindow(30, 500), false, "few rows, however wide");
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
