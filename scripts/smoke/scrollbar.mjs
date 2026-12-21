// Smoke test: the whole-table scrollbar, dragged with real mouse events.
// Run on its own with: node scripts/smoke/scrollbar.mjs
import { assert, fresh, runFeature, step } from "./harness.mjs";

export const name = "scrollbar";

const total = 1_248_395_172;

export async function run(page, baseUrl) {
	await fresh(page, baseUrl);
	await page.until("!$('scrollRail').hidden", "the scrollbar for the whole table");

	const mouse = (type, x, y) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
	const boxes = () => page.eval("(() => { const box = (id) => { const { left, right, top, bottom, width, height } = $(id).getBoundingClientRect(); return { left, right, top, bottom, width, height }; }; return { rail: box('scrollRail'), thumb: box('scrollRailThumb'), grid: box('gridWrap'), area: { client: $('gridWrap').clientWidth, bar: $('gridWrap').offsetHeight - $('gridWrap').clientHeight } }; })()");
	const grab = async () => {
		const { rail, thumb } = await boxes();
		const x = rail.left + rail.width / 2;
		await mouse("mousePressed", x, thumb.top + thumb.height / 2);
		return { x, rail, thumb, to: (y) => mouse("mouseMoved", x, y), drop: (y) => mouse("mouseReleased", x, y) };
	};
	const settled = "$('scrollRailLabel').hidden && !document.querySelector('.is-loading')";
	const firstRow = "Number($('gridBody').querySelector('.row-number').textContent.replace(/\\D/g, ''))";
	const rowInView = (row) => `[...document.querySelectorAll('#gridBody .row-number')].some((cell) => { const box = cell.getBoundingClientRect(); const grid = $('gridWrap').getBoundingClientRect(); return Number(cell.textContent.replace(/\\D/g, '')) === ${row} && box.top >= grid.top && box.bottom <= grid.bottom; })`;

	await step("one scrollbar stands for the whole table and covers no data", async () => {
		const { rail, thumb, grid, area } = await boxes();
		assert(Math.abs(rail.right - Math.max(grid.right, grid.left + area.client + rail.width)) <= 1, `the rail sits where the grid's scrollbar is: ${JSON.stringify({ rail, grid, area })}`);
		assert(rail.left >= grid.left + area.client - 1, "it covers no cells");
		assert(rail.bottom <= grid.bottom - area.bar + 1, "it leaves the sideways scrollbar clear");
		assert(thumb.top - rail.top < 2 && thumb.height >= 28 && thumb.height < 60, `the thumb is at the top: ${JSON.stringify(thumb)}`);
	});

	await step("dragging to the middle says the row, reads it once and lands on it", async () => {
		await page.eval("performance.clearResourceTimings(); true");
		const thumb = await grab();
		for (const share of [0.1, 0.2, 0.35, 0.5]) await thumb.to(thumb.rail.top + thumb.rail.height * share);
		const label = await page.eval("$('scrollRailLabel').hidden ? '' : $('scrollRailLabel').textContent");
		const row = Number((label.match(/^Row ([\d,]+) of 1,248,395,172$/)?.[1] || "").replaceAll(",", ""));
		assert(row > total * 0.45 && row < total * 0.55, `the label gives the row: ${label}`);
		assert(await page.eval("performance.getEntriesByType('resource').filter((entry) => /[?&]row=/.test(entry.name)).length") === 0, "nothing is read while dragging");
		await thumb.drop(thumb.rail.top + thumb.rail.height * 0.5);
		await page.until(`${settled} && ${rowInView(row)}`, `row ${row} in view`);
		assert(await page.eval("performance.getEntriesByType('resource').filter((entry) => /[?&]row=/.test(entry.name)).length") === 1, "one read for the whole drag");
		assert(await page.eval(`$('cellReference').value === 'A${row}'`), "the row is selected");
		const { rail, thumb: after } = await boxes();
		assert(Math.abs((after.top + after.height / 2 - rail.top) / rail.height - 0.5) < 0.02, "the thumb stays where it was dropped");
	});

	await step("the bottom of the track is the table's last row, and the top its first", async () => {
		let thumb = await grab();
		await thumb.to(thumb.rail.bottom + 40);
		await thumb.drop(thumb.rail.bottom + 40);
		await page.until(`${settled} && ${rowInView(total)}`, "the last row in view");
		thumb = await grab();
		await thumb.to(thumb.rail.top - 40);
		await thumb.drop(thumb.rail.top - 40);
		await page.until(`${settled} && ${rowInView(1)} && ${firstRow} === 1`, "the first row in view");
	});

	await step("clicking the track goes there, and Escape abandons a drag", async () => {
		const { rail } = await boxes();
		await mouse("mousePressed", rail.left + 5, rail.top + rail.height * 0.75);
		await mouse("mouseReleased", rail.left + 5, rail.top + rail.height * 0.75);
		await page.until(`${settled} && ${firstRow} > ${total * 0.7} && ${firstRow} < ${total * 0.8}`, "the rows three quarters down");
		// The neighbouring pages load after a jump; they must not move the thumb.
		const landed = (await boxes()).thumb.top;
		await page.until("(async () => { const text = () => $('visibleRows').textContent + document.querySelectorAll('.virtual-loading-row').length; const first = text(); await wait(400); return first === text() && !document.querySelector('.virtual-loading-row'); })()", "the neighbouring pages to load");
		const quiet = (await boxes()).thumb.top;
		assert(Math.abs(quiet - landed) < 1, `loading the neighbouring pages leaves the thumb alone: ${landed} then ${quiet}`);
		const before = await page.eval(firstRow);
		const thumb = await grab();
		await thumb.to(thumb.rail.top + 60);
		await page.press("Escape");
		await thumb.drop(thumb.rail.top + 60);
		assert(await page.eval(`${settled} && ${firstRow} === ${before}`), "the rows are as they were");
		const back = await boxes();
		assert(Math.abs(back.thumb.top - thumb.thumb.top) < 1, `and so is the thumb: ${back.thumb.top} after, ${thumb.thumb.top} before, ${JSON.stringify(await page.eval("({ held: !$('scrollRailLabel').hidden, pending: document.querySelectorAll('.virtual-loading-row').length, numbers: $('visibleRows').textContent })"))}`);
	});

	await step("Ctrl+End reads the last row of all and Ctrl+Home the first", async () => {
		await page.eval("$('gridWrap').focus(); true");
		await page.press("End", { ctrl: true });
		await page.until(`${settled} && ${rowInView(total)} && $('cellReference').value === 'H${total}'`, "the last cell of the table");
		const { rail, thumb } = await boxes();
		assert(rail.bottom - thumb.bottom < 2, "the thumb is at the bottom");
		await page.press("Home", { ctrl: true });
		await page.until(`${settled} && ${rowInView(1)} && $('cellReference').value === 'A1'`, "the first cell");
	});

	await step("a filtered result of unknown size keeps the grid's own scrollbar", async () => {
		await page.eval("$('searchInput').value = 'Southeast'; fire($('searchInput'), 'input'); true");
		await page.until("$('scrollRail').hidden && !document.querySelector('.has-scroll-rail') && dataRows().length > 3", "the grid's own scrollbar");
		await page.eval("$('searchInput').value = ''; fire($('searchInput'), 'input'); true");
		await page.until("!$('scrollRail').hidden", "the whole-table scrollbar again");
	});
}

runFeature(import.meta.url, { name, run });
