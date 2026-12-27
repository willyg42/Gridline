import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ elements }, band] = await loadBrowserModules(["./elements.js", "./pivot-band.js"]);

test("the band names each group once across its values, blank over the row labels", () => {
	const { row, cells } = band.headingBand(2, [{ label: "Week of Aug 17, 2026", span: 2 }, { label: "Total", span: 2, total: true }]);
	assert.equal(row.className, "pivot-band");
	assert.equal(row.children.length, 5, "row numbers, two labels, two groups");
	assert.deepEqual(cells.map((cell) => [cell.title, cell.colSpan]), [["Week of Aug 17, 2026", 2], ["Total", 2]]);
	assert.match(cells[1].className, /pivot-total-cell/);
});

test("the band is not a heading row, so cell addresses do not shift", (t) => {
	const kept = elements.head;
	t.after(() => { elements.head = kept; });
	const bandRow = { classList: { contains: (name) => name === "pivot-band" } };
	const headings = { classList: { contains: () => false } };
	elements.head = { querySelectorAll: () => [bandRow, headings] };
	assert.deepEqual(band.headingRows(), [headings]);
});
