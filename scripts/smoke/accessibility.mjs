// Smoke test: what a screen reader is given. It reads the browser's own
// accessibility tree, which is what assistive technology reads, and drives
// the grid with real key presses.
// Run on its own with: node scripts/smoke/accessibility.mjs
import { assert, fresh, runFeature, step } from "./harness.mjs";

export const name = "accessibility";

export async function run(page, baseUrl) {
	await fresh(page, baseUrl);
	await page.send("Accessibility.enable");
	await page.send("DOM.enable");
	// nodes lists the accessibility nodes with this role under an element.
	const nodes = async (role, selector = "#gridWrap") => {
		const { root } = await page.send("DOM.getDocument", { depth: 0 });
		const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector });
		const { nodes: found } = await page.send("Accessibility.queryAXTree", { nodeId, role });
		return found.filter((node) => !node.ignored).map((node) => node.name?.value ?? "");
	};
	const said = "$('gridAnnouncer').textContent";
	const active = "document.getElementById($('gridWrap').getAttribute('aria-activedescendant'))";

	await step("the grid is a grid of rows and cells named by their headings", async () => {
		await page.until("$('gridWrap').getAttribute('aria-rowcount') === '1248395173'", "the row count in the grid's size");
		const grids = await nodes("grid", "body");
		const table = await page.eval("$('connectedTableName').value");
		assert(grids.length === 1 && table && grids[0] === table, `one grid, named for its table ${table}: ${JSON.stringify(grids)}`);
		assert((await nodes("table")).length === 0 && (await nodes("cell")).length === 0, "no table semantics inside the grid");
		const headers = await nodes("columnheader");
		assert(headers.includes("Net sales, column E") && headers.includes("Order ID, column A"), `column headers by name and letter: ${JSON.stringify(headers.slice(0, 5))}`);
		const rowHeaders = await nodes("rowheader");
		assert(rowHeaders[0] === "1" && (await nodes("gridcell")).length > 20, `rows are headed by their number: ${rowHeaders.slice(0, 3)}`);
		assert(await page.eval("$('gridWrap').getAttribute('aria-colcount') === '9' && document.querySelector('#gridBody tr:not([aria-hidden])').getAttribute('aria-rowindex') === '2'"), "the size and row numbering");
	});

	await step("arrow keys move the active cell, which is named to the screen reader", async () => {
		await page.eval("smokePick(0, 0); $('gridWrap').focus(); true");
		await page.press("ArrowRight");
		await page.press("ArrowDown");
		await page.press("ArrowDown");
		const cell = await page.eval(`(() => { const cell = ${active}; return cell && { role: cell.getAttribute('role'), selected: cell.getAttribute('aria-selected'), column: cell.getAttribute('aria-colindex'), row: cell.closest('tr').getAttribute('aria-rowindex'), text: cell.textContent, focused: document.activeElement === $('gridWrap') }; })()`);
		assert(cell && cell.role === "gridcell" && cell.selected === "true" && cell.column === "3" && cell.row === "4" && cell.focused, `B3 is the active cell: ${JSON.stringify(cell)}`);
		const { root } = await page.send("DOM.getDocument", { depth: 0 });
		const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#gridActiveCell" });
		const { nodes: [node] } = await page.send("Accessibility.getPartialAXTree", { nodeId, fetchRelatives: false });
		assert(node.role.value === "gridcell" && node.name.value === cell.text, `its accessible name is its value: ${JSON.stringify(node.name)}`);
		await page.press("ArrowDown", { shift: true });
		assert(await page.eval("document.querySelectorAll('#gridBody [aria-selected=\"true\"]').length === 2"), "a range is selected cells");
	});

	await step("a jump lands on the row counted from the start of the table and says where", async () => {
		await page.eval("(async () => { const input = $('cellReference'); input.focus(); input.value = 'C1000000'; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true; })()");
		await page.until(`${said} === 'Now at C1000000' && ${active}?.closest('tr').getAttribute('aria-rowindex') === '1000001'`, "the jump to be announced");
		// The sticky header never covers the active cell.
		const clear = await page.eval(`(() => { const cell = ${active}.getBoundingClientRect(); const head = document.querySelector('#gridHead th[data-column]').getBoundingClientRect(); return cell.top >= head.bottom - 1; })()`);
		assert(clear, "the active cell is below the header");
	});

	await step("frozen columns never cover the cell scrolled to", async () => {
		await page.eval("$('columnsButton').click(); true");
		await page.until("!$('columnsPanel').hidden", "the columns panel");
		for (const key of ["order_id", "business_date"]) await page.eval(`document.querySelector('#columnList .column-list-item[data-column-key="${key}"] .column-pin-button').click(); true`);
		await page.eval("$('closeColumnsButton').click(); true");
		await page.until("document.querySelectorAll('#gridHead th.pinned-column').length === 2", "two frozen columns");
		await page.eval(`smokePick(Number(${active}.dataset.row), 2); $('gridWrap').focus(); true`);
		await page.press("End");
		await page.until(`${active}?.dataset.column === "7"`, "the last column");
		for (let step = 0; step < 5; step += 1) await page.press("ArrowLeft");
		const box = await page.eval(`(() => { const cell = ${active}.getBoundingClientRect(); const frozen = [...document.querySelectorAll('#gridHead th.pinned-column')].at(-1).getBoundingClientRect(); return { cell: cell.left, frozen: frozen.right, column: ${active}.dataset.column }; })()`);
		assert(box.column === "2" && box.cell >= box.frozen - 1, `the cell clears the frozen columns: ${JSON.stringify(box)}`);
		await page.eval("$('columnsButton').click(); true");
		await page.until("!$('columnsPanel').hidden", "the columns panel");
		await page.eval("$('unfreezeColumnsButton').click(); $('closeColumnsButton').click(); true");
		await page.until("document.querySelectorAll('#gridHead th.pinned-column').length === 0", "the columns unfrozen");
	});

	await step("Filter says whether its panel is open, and the panel is named", async () => {
		assert(await page.eval("$('filterButton').getAttribute('aria-expanded') === 'false' && $('filterButton').getAttribute('aria-controls') === 'filterPanel'"), "Filter starts closed and names its panel");
		await page.eval("$('filterButton').click(); true");
		await page.until("!$('filterPanel').hidden && $('filterButton').getAttribute('aria-expanded') === 'true'", "the filter panel open and said so");
		assert(await page.eval("$('filterPanel').getAttribute('role') === 'region' && $($('filterPanel').getAttribute('aria-labelledby')).textContent === 'Add filter'"), "the panel is a region named Add filter");
		await page.eval("$('closeFilterButton').click(); true");
		await page.until("$('filterPanel').hidden && $('filterButton').getAttribute('aria-expanded') === 'false'", "the filter panel closed and said so");
	});

	await step("sorting, a worked-out formula and a pivot are announced", async () => {
		await page.eval("sortColumn('Net sales')");
		await page.until(`/^Sorted by Net sales \\(smallest to largest\\): Rows 1/.test(${said})`, "the sort to be announced");
		assert(await page.eval("document.querySelector('#gridHead th[data-column-key=\"net_sales\"]').getAttribute('aria-sort') === 'ascending'"), "the heading says it is sorted");
		await page.eval("smokePick(2, 5); $('gridWrap').focus(); true");
		await page.eval("(() => { $('formulaValue').focus(); $('formulaValue').value = '=2+3'; fire($('formulaValue'), 'input'); $('formulaValue').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return true; })()");
		await page.until(`${said} === 'F3 is 5'`, "the result to be announced");
		await page.eval("(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); [...[...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click(); $('applyPivotButton').click(); return true; })()");
		await page.until(`/^Pivot ready: [\\d,]+ pivot cells?/.test(${said})`, "the pivot to be announced");
		// The field list is one Tab stop, and Row says whether the field is a row.
		const fields = await page.eval("(() => { const controls = [...$('pivotFields').querySelectorAll('[data-part]')]; const row = controls.find((c) => c.getAttribute('aria-label') === 'Region in rows'); return { stops: controls.filter((c) => c.tabIndex === 0).length, pressed: row && row.getAttribute('aria-pressed') }; })()");
		assert(fields.stops === 1 && fields.pressed === "true", `the field list is one Tab stop and Row shows pressed: ${JSON.stringify(fields)}`);
		// With the keyboard on the grid, the new pivot's top-left cell is the active
		// cell: never one left over from the table's grid.
		const active = await page.eval("(() => { const id = $('gridWrap').getAttribute('aria-activedescendant'); const cell = id && document.getElementById(id); return { readOnly: $('gridWrap').getAttribute('aria-readonly'), id, inPivot: !id || Boolean(cell?.closest('#gridBody') && cell.isConnected), text: cell?.textContent?.trim() || '' }; })()");
		assert(active.readOnly === "true" && active.inPivot, `the pivot is read-only and its active cell, if any, is one of its own: ${JSON.stringify(active)}`);
		// Sorting from the pivot's menu is said and shown on the heading; adding a
		// value leaves the keyboard on it, clear of the pinned Update button.
		await page.eval("(() => { const heading = [...document.querySelectorAll('#gridHead th')].at(-1); heading.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 200 })); [...document.querySelectorAll('[role=menuitem]')].find((item) => /largest to smallest/i.test(item.textContent) && item.getClientRects().length).click(); return true; })()");
		await page.until(`/^Rows sorted by .*, largest to smallest/.test(${said}) && Boolean(document.querySelector('#gridHead th[aria-sort="descending"]'))`, "the pivot's sort to be announced");
		await page.eval("$('addPivotMeasureButton').click(); true");
		await page.eval("document.querySelector('[role=menu][aria-label=\"Add a value\"] .menu-item').click(); true");
		await page.until("document.activeElement.classList.contains('pivot-measure-settings')", "focus on the new value");
		assert(await page.eval("document.activeElement.getBoundingClientRect().bottom <= document.querySelector('.pivot-panel-actions').getBoundingClientRect().top + 1"), "the new value is clear of the Update button");
		assert((await nodes("rowheader")).includes("Central") && (await nodes("columnheader")).length >= 2, "pivot labels are row headers");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});
}

runFeature(import.meta.url, { name, run });
