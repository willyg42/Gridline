// Smoke test: search, hiding, pinning, reordering and resizing columns, and side panels.
// Run on its own with: node scripts/smoke/columns.mjs
import { assert, billReads, fresh, helpers, runFeature, step } from "./harness.mjs";

export const name = "columns";

export async function run(page, baseUrl) {
	await fresh(page, baseUrl);

	await step("searches across the visible data", async () => {
		try {
			await page.eval("$('searchInput').value = 'Midwest'; fire($('searchInput'), 'input'); true");
			await page.until("dataRows().length > 3 && dataRows().every((tr) => tr.textContent.includes('Midwest'))", "only Midwest rows");
		} finally {
			await page.eval("$('searchInput').value = ''; fire($('searchInput'), 'input'); true");
		}
		await page.until("new Set(dataRows().map((tr) => tr.querySelector('td[data-column-key=region]').textContent)).size > 1", "the search to clear");
	});

	await step("hides and shows a column from the column panel", async () => {
		await page.eval("$('columnsButton').click(); true");
		await page.until("!$('columnsPanel').hidden", "the columns panel");
		const toggle = "document.querySelector('#columnList [data-column-key=restaurant] input[type=checkbox]')";
		await page.eval(`${toggle}.click(); true`);
		await page.until("![...document.querySelectorAll('#gridHead th')].some((th) => th.textContent.includes('Restaurant'))", "the column to hide");
		await page.eval(`${toggle}.click(); true`);
		await page.until("[...document.querySelectorAll('#gridHead th')].some((th) => th.textContent.includes('Restaurant'))", "the column to return");
		await page.eval("$('closeColumnsButton').click(); true");
	});

	await step("marks where a column is hidden, counts it, and shows it again from the marker", async () => {
		await page.eval("$('columnsButton').click(); true");
		await page.until("!$('columnsPanel').hidden", "the columns panel");
		await page.eval("document.querySelector('#columnList [data-column-key=restaurant] input[type=checkbox]').click(); $('closeColumnsButton').click(); true");
		await page.until("document.querySelector('#gridHead th[data-column-key=net_sales] .hidden-columns-before')", "a hidden marker on the next heading");
		const marker = await page.eval("({ title: document.querySelector('#gridHead .hidden-columns-marker').title, count: $('activeColumnCount').textContent })");
		assert(marker.title.startsWith("1 hidden: Restaurant") && /1 hidden/.test(marker.count), `the marker and the count name it: ${JSON.stringify(marker)}`);
		await page.eval("document.querySelector('#gridHead .hidden-columns-marker').click(); true");
		await page.until("[...document.querySelectorAll('#gridHead th')].some((th) => th.textContent.includes('Restaurant')) && !document.querySelector('#gridHead .hidden-columns-marker') && !/hidden/.test($('activeColumnCount').textContent)", "the column to return from the marker");
		const numeric = await page.eval("getComputedStyle(document.querySelector('#gridHead th[data-column-key=net_sales] .column-label')).textAlign");
		assert(numeric === "right", `a number heading is right-aligned: ${numeric}`);
	});

	await step("Ctrl+click selects columns and cells apart, and hiding and Delete take all of them", async () => {
		const press = (target, ctrl = true) => page.eval(`document.querySelector(${JSON.stringify(target)}).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, ctrlKey: ${ctrl} })); document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); true`);
		const heading = (key) => `#gridHead th[data-column-key=${key}] .column-select-handle`;
		const cell = (row, key) => `#gridBody td[data-row="${row}"][data-column-key=${key}]`;
		const selectedHeads = "[...document.querySelectorAll('#gridHead th.header-selected[data-column-key]')].map((th) => th.dataset.columnKey).join()";
		await press(heading("region"), false);
		await press(heading("net_sales"));
		await page.until(`${selectedHeads} === 'region,net_sales' && /^2 areas/.test($('selectionSummary').textContent)`, "both headings selected and counted");
		const marked = await page.eval("[...new Set([...document.querySelectorAll('#gridBody td[aria-selected=true]')].map((td) => td.dataset.columnKey))].join()");
		assert(marked === "region,net_sales", `a screen reader hears both columns selected: ${marked}`);
		await page.eval("(async () => { const { hideColumns, selectedTogether } = await import('/app/columns-panel.js'); hideColumns(selectedTogether('region')); })(); true");
		await page.until("!document.querySelector('#gridHead th[data-column-key=region]') && !document.querySelector('#gridHead th[data-column-key=net_sales]') && document.querySelector('#gridHead th[data-column-key=restaurant]')", "both hidden, not the one between");
		await page.eval("$('gridWrap').focus(); true");
		await page.press("Z", { ctrl: true });
		await page.until("document.querySelector('#gridHead th[data-column-key=region]') && document.querySelector('#gridHead th[data-column-key=net_sales]')", "both back with one undo");
		await press(cell(1, "region"), false);
		await press(cell(3, "net_sales"));
		await page.press("Delete");
		await page.until("cellText(1, 2) === '' && cellText(3, 4) === '' && cellText(2, 3) !== ''", "both cells cleared");
		await page.press("Z", { ctrl: true });
		await page.until("cellText(1, 2) !== '' && cellText(3, 4) !== ''", "both restored");
		await page.eval("smokePick(1, 2); $('gridWrap').focus(); true");
		await page.press("F8", { shift: true });
		await page.press("ArrowRight");
		await page.press("ArrowRight");
		await page.until("$('cellReference').value === 'E2' && document.querySelectorAll('#gridBody td[aria-selected=true]').length === 2", "Shift+F8 adds a cell from the keyboard");
		await page.press("Escape");
		await page.press("ArrowDown");
		await page.until("$('cellReference').value === 'E3' && document.querySelectorAll('#gridBody td[aria-selected=true]').length === 1", "an arrow key goes back to one cell");
	});

	await step("groups columns with Alt+Shift+Right, collapses and expands them from the outline, and keeps the groups after a reload", async () => {
		const heads = "[...document.querySelectorAll('#gridHead th[data-column-key]')].map((th) => th.dataset.columnKey).join()";
		const select = (key, shift) => page.eval(`document.querySelector('#gridHead th[data-column-key=${key}] .column-select-handle').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, shiftKey: ${shift} })); document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); true`);
		await select("restaurant", false);
		await select("transactions", true);
		await page.eval("$('gridWrap').focus(); pressKey('ArrowRight', { altKey: true, shiftKey: true }); true");
		await page.until("document.querySelectorAll('#gridHead .column-outline-bar').length === 3 && document.querySelectorAll('#gridHead .outline-level-button').length === 2", "a group drawn over three headings, with level buttons");
		await page.eval("document.querySelector('#gridHead th[data-column-key=transactions] .column-outline-toggle').click(); true");
		await page.until(`${heads}.includes('region,labor_pct') && document.querySelector('#gridHead th[data-column-key=labor_pct] .column-outline-toggle')?.textContent === '+' && !document.querySelector('#gridHead .hidden-columns-marker')`, "the group collapsed to a +, without a hidden marker");
		await page.reload();
		await page.eval(helpers);
		await page.until(`dataRows().length > 3 && ${heads}.includes('region,labor_pct')`, "the group still collapsed after a reload");
		await page.eval("document.querySelectorAll('#gridHead .outline-level-button')[1].click(); true");
		await page.until(`${heads}.includes('region,restaurant,net_sales,transactions,labor_pct')`, "level 2 expanding every group");
		await select("net_sales", false);
		await page.eval("$('gridWrap').focus(); pressKey('ArrowLeft', { altKey: true, shiftKey: true }); true");
		await page.until("document.querySelectorAll('#gridHead .column-outline-bar').length === 2 && document.querySelectorAll('#gridHead .column-outline-toggle').length === 2", "ungrouping the middle column splits the group in two");
		// The − answers Enter from the keyboard.
		await page.eval("const minus = document.querySelector('#gridHead th[data-column-key=transactions] .column-outline-toggle'); minus.focus(); minus.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); minus.click(); true");
		await page.until(`!${heads}.includes('transactions')`, "the group collapsed from its button");
		await page.eval("document.querySelector('#gridHead .column-outline-toggle[aria-expanded=false]').click(); true");
		await page.until(`${heads}.includes('transactions')`, "the group expanded from its +");
		await page.eval("(async () => { const { clearColumnGroups } = await import('/app/columns-panel.js'); clearColumnGroups(); })(); true");
		await page.until("!document.querySelector('#gridHead .column-outline') && !document.querySelector('#gridHead .outline-levels')", "the outline gone");
	});

	await step("arranges columns: pin, unfreeze, drag to reorder, freeze, resize, hide, search, reload, reset", async () => {
		const order = "[...document.querySelectorAll('#gridHead th[data-column-key]')].map((th) => th.dataset.columnKey)";
		const pinned = "[...document.querySelectorAll('#gridHead th.pinned-column')].map((th) => th.dataset.columnKey)";
		const item = (key) => `document.querySelector('#columnList .column-list-item[data-column-key="${key}"]')`;
		// The width the app sets, not the rendered box: the browser may make a header
		// wider than that to fit its contents, by an amount that depends on the platform's fonts.
		const widthOf = (key) => `parseFloat(document.querySelector('#gridHead th[data-column-key="${key}"]').style.width)`;
		const expectOrder = (keys, what) => page.until(`JSON.stringify(${order}).startsWith(${JSON.stringify(JSON.stringify(keys).slice(0, -1))})`, what);
		const defaultOrder = ["order_id", "business_date", "region", "restaurant", "net_sales", "transactions", "labor_pct", "status"];

		await page.eval("$('columnsButton').click(); true");
		await page.until("!$('columnsPanel').hidden && document.querySelectorAll('#columnList .column-list-item').length === 8 && $('columnsPanelSummary').textContent === '8 of 8 visible'", "the columns panel");
		assert(await page.eval("isOff($('unfreezeColumnsButton'))"), "nothing is pinned yet, so Unfreeze should be off");

		// Pinning moves a column to the front, and pinned columns keep their order.
		await page.eval(`${item("region")}.querySelector('.column-pin-button').click(); true`);
		await expectOrder(["region", "order_id", "business_date"], "Region pinned to the front");
		assert(JSON.stringify(await page.eval(pinned)) === '["region"]', `pinned headers: ${await page.eval(pinned)}`);
		assert(await page.eval(`${item("region")}.querySelector('.column-pin-button').title === 'Unpin Region'`), "the pin button should offer to unpin");
		await page.eval(`${item("net_sales")}.querySelector('.column-pin-button').click(); true`);
		await expectOrder(["region", "net_sales", "order_id"], "Net sales pinned after Region");
		assert(JSON.stringify(await page.eval(pinned)) === '["region","net_sales"]', `pinned headers: ${await page.eval(pinned)}`);
		assert(await page.eval("!isOff($('unfreezeColumnsButton'))"), "Unfreeze should be on while columns are pinned");

		// Unfreeze clears the pins but keeps the order.
		await page.eval("$('unfreezeColumnsButton').click(); true");
		await page.until(`${pinned}.length === 0 && isOff($('unfreezeColumnsButton'))`, "everything unpinned");
		await expectOrder(["region", "net_sales", "order_id"], "the order to be kept after unfreezing");

		// Drag one column onto another to reorder.
		await page.eval(`(() => {
			const data = new DataTransfer();
			const source = ${item("status")}; const target = ${item("region")};
			source.dispatchEvent(new DragEvent('dragstart', { dataTransfer: data, bubbles: true }));
			target.dispatchEvent(new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true }));
			target.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
			return true;
		})()`);
		await expectOrder(["status", "region", "net_sales"], "Status dragged to the front");

		// Freeze the first column, then freeze through the selected column.
		await page.eval("$('freezeFirstColumnButton').click(); true");
		await page.until(`JSON.stringify(${pinned}) === '["status"]'`, "the first column frozen");
		// supply (round 24): with a column frozen, the grid scrolled to its
		// right end was rounded back to a column's start, hiding the last column.
		// supply (round 25): left there, the column at the frozen edge was cut;
		// it may come back whole when the last column still fits.
		const end = await page.eval(`(async () => {
			const grid = document.querySelector('#gridWrap, .grid-wrap') || $('grid');
			const max = grid.scrollWidth - grid.clientWidth;
			grid.scrollLeft = max;
			grid.dispatchEvent(new Event('scroll'));
			await new Promise((resolve) => setTimeout(resolve, 700));
			const left = grid.scrollLeft;
			const viewRight = grid.getBoundingClientRect().left + grid.clientWidth;
			const heads = [...document.querySelectorAll('#gridHead th[data-column]')];
			const last = heads.reduce((best, th) => (Number(th.dataset.column) > Number(best?.dataset.column ?? -1) ? th : best), null);
			const lastWhole = !last || last.getBoundingClientRect().right <= viewRight + 1;
			grid.scrollLeft = 0;
			return { max, left, lastWhole };
		})()`);
		assert(end.max <= 0 || (end.lastWhole && (Math.abs(end.left - end.max) <= 1 || end.left < end.max)), `the last column stays whole at the right end: ${JSON.stringify(end)}`);
		// The label is worked out when the panel draws, so reopen it after changing the selection.
		await page.eval("smokePick(0, 2); $('columnsButton').click(); true");
		await page.until("$('columnsPanel').hidden", "the panel to close");
		await page.eval("$('columnsButton').click(); true");
		await page.until("!$('columnsPanel').hidden && /^Freeze through C$/.test($('freezeToSelectionButton').textContent)", "the freeze button naming the selected column");
		await page.eval("$('freezeToSelectionButton').click(); true");
		await page.until(`JSON.stringify(${pinned}) === '["status","region","net_sales"]'`, "the first three columns frozen");

		// Resize a column by dragging its edge.
		const before = await page.eval(widthOf("region"));
		await page.eval(`(() => {
			const handle = document.querySelector('#gridHead th[data-column-key="region"] .column-resizer');
			handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 500, cancelable: true }));
			document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 560 }));
			document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 560 }));
			return true;
		})()`);
		await page.until(`${widthOf("region")} !== ${before}`, "the column width to change");
		const resized = await page.eval(widthOf("region"));
		assert(Math.abs(resized - before - 60) <= 0.5, `dragging the edge 60px should widen the column by about 60px: ${before} -> ${resized}`);
		// It must be saved the moment the drag ends, not merely by some later save.
		const savedWidth = await page.eval(`(async () => {
			await new Promise((resolve) => setTimeout(resolve, 100));
			const saved = JSON.parse(await GridlineWorkbookStore.getItem("snowflake-spreadsheet:workbook-v2"));
			return saved.worksheets[0].objects.find((object) => object.type === "connectedTable").columnLayout.widths.region;
		})()`);
		assert(Math.abs(savedWidth - resized) <= 1, `the new width should be saved when the drag ends, saved ${savedWidth} for ${resized}`);

		// Narrowed until its values are cut short, a double-click on the edge fits the column to them.
		const cut = "[...document.querySelectorAll('#gridBody td[data-column-key=\"order_id\"]')].filter((td) => td.scrollWidth > td.clientWidth + 1).length";
		await page.eval(`(() => {
			const handle = document.querySelector('#gridHead th[data-column-key="order_id"] .column-resizer');
			handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 500, cancelable: true }));
			document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 500 - ${await page.eval(widthOf("order_id"))} + 60 }));
			document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 500 - ${await page.eval(widthOf("order_id"))} + 60 }));
			return true;
		})()`);
		await page.until(`${widthOf("order_id")} < 100 && ${cut} > 0`, "the column narrowed until its values are cut short");
		// A real double-click, pressed twice where the edge is: the header is drawn
		// again between the clicks, so this is what a person's double-click does.
		const edge = await page.eval("(() => { const box = document.querySelector('#gridHead th[data-column-key=\"order_id\"] .column-resizer').getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; })()");
		for (const clickCount of [1, 2]) {
			await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: edge.x, y: edge.y, button: "left", clickCount });
			await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: edge.x, y: edge.y, button: "left", clickCount });
		}
		await page.until(`${widthOf("order_id")} > 100 && ${cut} === 0`, "the column fitted to its values");
		const fitted = await page.eval(widthOf("order_id"));
		await page.eval("$('gridWrap').focus(); true");
		await page.press("z", { ctrl: true });
		await page.until(`${widthOf("order_id")} < 100`, "Ctrl+Z to put the narrow width back");
		await page.press("y", { ctrl: true });
		await page.until(`${widthOf("order_id")} === ${fitted}`, "Ctrl+Y to fit it again");

		// Hiding a pinned column also unpins it.
		await page.eval(`${item("net_sales")}.querySelector('input[type=checkbox]').click(); true`);
		await page.until(`!${order}.includes('net_sales') && JSON.stringify(${pinned}) === '["status","region"]'`, "Net sales hidden and no longer pinned");
		assert(await page.eval(`${item("net_sales")}.querySelector('.column-pin-button').getAttribute('aria-disabled') === 'true'`), "a hidden column cannot be pinned");
		await page.eval(`${item("net_sales")}.querySelector('input[type=checkbox]').click(); true`);
		await page.until(`${order}.includes('net_sales') && JSON.stringify(${pinned}) === '["status","region"]'`, "Net sales shown again, still not pinned");

		// Searching the list narrows it without changing the layout.
		await page.eval("$('columnSearchInput').value = 'sale'; fire($('columnSearchInput'), 'input'); true");
		await page.until("document.querySelectorAll('#columnList .column-list-item').length === 1", "only the matching column listed");
		await page.eval("$('columnSearchInput').value = 'zzz'; fire($('columnSearchInput'), 'input'); true");
		await page.until("document.querySelector('#columnList .column-list-empty')?.textContent === 'No matching columns'", "the empty-search message");
		await page.eval("$('columnSearchInput').value = ''; fire($('columnSearchInput'), 'input'); true");
		await page.until("document.querySelectorAll('#columnList .column-list-item').length === 8", "the full list again");

		// The layout is saved with the workbook.
		const layout = JSON.stringify(await page.eval(order));
		await page.reload();
		await page.eval(helpers);
		await page.until(`dataRows().length > 5 && JSON.stringify(${order}) === ${JSON.stringify(layout)} && JSON.stringify(${pinned}) === '["status","region"]' && Math.abs(${widthOf("region")} - ${resized}) <= 1`, "the order, pins, and width to survive a reload");

		// Reset restores the default layout.
		await page.eval("$('columnsButton').click(); true");
		await page.until("!$('columnsPanel').hidden", "the columns panel after the reload");
		await page.eval("$('resetColumnsButton').click(); true");
		await page.until(`JSON.stringify(${order}) === ${JSON.stringify(JSON.stringify(defaultOrder))} && ${pinned}.length === 0 && Math.abs(${widthOf("region")} - ${before}) <= 1`, "the default layout, with no pins and the original width");
		await page.eval("$('closeColumnsButton').click(); true");
		await page.until("$('columnsPanel').hidden && $('columnsButton').classList.contains('active') === false", "the panel to close");
	});

	await step("shows statistics for a whole column, computed over the current filters", async () => {
		const pickColumn = (key, shift = false) => page.eval(`document.querySelector('#gridHead th[data-column-key="${key}"] .column-select-handle').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, shiftKey: ${shift} })); true`);
		const summary = "Object.fromEntries([...document.querySelectorAll('#columnStatsSummary div')].map((row) => [row.querySelector('dt').textContent, row.querySelector('dd').textContent]))";
		await billReads(page);
		await page.eval("smokePick(0, 0); true");
		await page.until("$('columnStatsButton').hidden", "no statistics button for a single cell");
		await pickColumn("region");
		await page.until("!$('columnStatsButton').hidden", "the statistics button for a whole column");
		// Before the person agrees to read the billion-row table, the summary
		// keeps to the loaded rows and asks nothing of Snowflake.
		await page.until("/^Loaded rows only \\([0-9,]+\\)  ·/.test($('selectionSummary').textContent)", "a summary of the loaded rows only");
		await page.eval("$('columnStatsButton').click(); true");
		// The table has over a billion rows, so on an account the first read asks first.
		await page.until("$('scanDialog').open", "the question before reading a very large table");
		await page.eval("$('scanDialogConfirm').click(); true");
		await page.until("!$('columnStatsPanel').hidden && $('columnStatsTitle').textContent === 'Region' && document.querySelectorAll('#columnStatsBars .column-stats-bar').length === 6", "the six regions as most common values");
		const regions = await page.eval(summary);
		assert(regions.Rows === "1,248,395,172" && regions.Blank === "0 (0%)" && regions["Distinct values"] === "6" && regions.Minimum === "Central" && regions.Maximum === "West", `region statistics: ${JSON.stringify(regions)}`);

		// A number column gets a ten-bar histogram, and Escape closes the panel.
		await pickColumn("transactions");
		// Agreed once, a selected column is totalled over every row.
		await page.until("/^All 1,248,395,172 rows  ·  Count 1,248,395,172  ·  Sum [0-9,.]+  ·  Average [0-9,.]+  ·  Min 820  ·  Max 3,219$/.test($('selectionSummary').textContent)", "the summary over every row of the column", 20000);
		await page.until("/Not computed for this column/.test($('columnStatsStatus').textContent) && $('columnStatsSummary').children.length === 0", "the panel waiting to compute the newly selected column");
		await page.eval("$('refreshColumnStatsButton').click(); true");
		await page.until("$('columnStatsTitle').textContent === 'Transactions' && document.querySelectorAll('#columnStatsBars .column-stats-bar').length === 10", "a ten-bar histogram");

		// A number column can be checked against a figure typed from another system.
		const typeFigure = (text) => page.eval(`(() => { const box = $('controlExpected'); box.value = ${JSON.stringify(text)}; box.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
		await page.until("!$('controlTotal').hidden", "the control total section for a number column");
		const total = (await page.eval(summary)).Sum;
		await typeFigure(total);
		await page.until("$('controlResult').className === 'match' && /Matches the sum/.test($('controlResult').textContent)", "the typed total to match the sum");
		await typeFigure("1");
		await page.until("$('controlResult').className === 'differs' && /from your figure/.test($('controlResult').textContent)", "a different figure to show a difference");
		await typeFigure("lots");
		await page.until("$('controlResult').className === 'invalid'", "a word to be refused as a figure");
		await typeFigure("");
		await page.until("/Type a figure/.test($('controlResult').textContent)", "the hint when nothing is typed");

		// A filter changes the scope; the old numbers are withdrawn until recomputed.
		try {
			await page.eval("$('searchInput').value = 'Midwest'; fire($('searchInput'), 'input'); true");
			await page.until("dataRows().length > 3 && dataRows().every((tr) => tr.textContent.includes('Midwest'))", "only Midwest rows");
			await pickColumn("region");
			await page.until("!$('columnStatsButton').hidden", "the statistics button after the search");
			await page.eval("$('columnStatsButton').click(); true");
			await page.until("/matching the search/.test($('columnStatsStatus').textContent) && document.querySelectorAll('#columnStatsBars .column-stats-bar').length === 1", "only Midwest counted");
			assert((await page.eval(summary))["Distinct values"] === "1", "one region matches the search");
			// With a search on, the whole table can be totalled as well, for comparing.
			await pickColumn("transactions");
			await page.eval("$('refreshColumnStatsButton').click(); true");
			await page.until("!$('controlTotal').hidden && !$('controlTableButton').hidden", "the whole-table button while a search is on");
			const matchingSum = (await page.eval(summary)).Sum;
			await page.eval("$('controlTableButton').click(); true");
			if (await page.eval("$('scanDialog').open")) {
				assert(await page.eval("$('scanDialogTitle').textContent") === "Read the whole table?", "a whole-table total asks about the whole table, search or not");
				await page.eval("$('scanDialogConfirm').click(); true");
			}
			await page.until("/Whole table sum: /.test($('controlTableTotal').textContent) && $('controlTableButton').hidden", "the whole-table total");
			const tableSum = (await page.eval("$('controlTableTotal').textContent")).match(/Whole table sum: ([^ ·]+)/)[1];
			assert(tableSum !== matchingSum, `the whole table (${tableSum}) holds more than the Midwest rows (${matchingSum})`);
			await typeFigure(tableSum);
			await page.until("/Matches the whole-table sum/.test($('controlTableTotal').textContent) && /sum of the matching rows is/.test($('controlResult').textContent)", "the figure to match the whole table and differ from the matching rows");
			await typeFigure("");
		} finally {
			await page.eval("$('searchInput').value = ''; fire($('searchInput'), 'input'); true");
		}
		await page.until("/changed/.test($('columnStatsStatus').textContent) && $('refreshColumnStatsButton').textContent === 'Compute'", "the stale statistics withdrawn after the search clears");
		await page.eval("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true");
		await page.until("$('columnStatsPanel').hidden", "Escape to close the panel");
	});

	await step("opening one panel closes the others", async () => {
		const open = (id, panel) => page.eval(`$('${id}').click(); true`).then(() => page.until(`!$('${panel}').hidden`, `the ${panel}`));
		const hidden = (panel) => page.eval(`$('${panel}').hidden`);
		await open("columnsButton", "columnsPanel");
		await open("filterButton", "filterPanel");
		assert(await hidden("columnsPanel"), "opening Filter should close Columns");
		await open("pivotButton", "pivotPanel");
		assert((await hidden("filterPanel")) && (await hidden("columnsPanel")), "opening Pivot should close the rest");
		await open("columnsButton", "columnsPanel");
		assert((await hidden("pivotPanel")) && (await hidden("filterPanel")), "opening Columns should close the rest");
		// A second click on the same button closes its panel.
		await page.eval("$('columnsButton').click(); true");
		await page.until("$('columnsPanel').hidden", "the Columns button to toggle its panel closed");
	});

	await step("Unique rows, in the Columns panel, show each combination of the visible columns once, with its row count", async () => {
		await page.eval("$('columnsButton').click(); true");
		await page.until("!$('columnsPanel').hidden", "the columns panel");
		// With Order ID, the table's key, shown every row is already its own: it
		// says so at once, without asking to read the table, and offers to hide it.
		await page.eval("$('uniqueRowsToggle').click(); true");
		await page.until("/No duplicates: every row has its own Order ID/.test($('toast').textContent) && [...$('toast').querySelectorAll('button')].some((b) => b.textContent === 'Hide Order ID')", "already unique, said at once");
		assert(await page.eval("!$('scanDialog').open && !$('uniqueRowsToggle').checked && !document.querySelector('#gridHead th[data-column-key=GRIDLINE_ROWS]')"), "no question and no grouping");
		for (const key of ["order_id", "business_date", "restaurant", "net_sales", "transactions", "labor_pct"]) {
			await page.eval(`document.querySelector('#columnList [data-column-key=${key}] input[type=checkbox]').click(); true`);
			await page.until(`!document.querySelector('#gridHead th[data-column-key=${key}]')`, `${key} to hide`);
		}
		await page.eval("$('uniqueRowsToggle').click(); true");
		if (await page.until("$('scanDialog').open || $('uniqueRowsToggle').checked", "the question or the toggle").then(() => page.eval("$('scanDialog').open"))) {
			await page.eval("$('scanDialogConfirm').click(); true");
		}
		// Region and status take turns together every 6 rows, so there are 6 combinations of a sixth each.
		await page.until("dataRows().length === 6 && dataRows().every((tr) => tr.querySelector('td[data-column-key=GRIDLINE_ROWS]')?.textContent.replace(/,/g, '') === '208065862')", "six combinations of 208,065,862 rows", 15000);
		const shown = await page.eval("({ pressed: String($('uniqueRowsToggle').checked && $('columnsButton').classList.contains('unique-rows')), heads: [...document.querySelectorAll('#gridHead th[data-column-key]')].map((th) => th.dataset.columnKey), tile: $('matchingLabel').textContent })");
		assert(shown.pressed === "true" && shown.heads.join() === "region,status,GRIDLINE_ROWS" && shown.tile === "Unique rows", `the toggle, columns and tile: ${JSON.stringify(shown)}`);
		// The unique rows can be counted: how many combinations there are.
		await page.eval("$('matchingCountButton').click(); true");
		await page.until("$('matchingCount').textContent === '6'", "six unique rows counted", 30000);
		// A filter on a source column picks the rows before they are grouped.
		await page.eval(`(async () => {
			$('filterButton').click(); await wait(200);
			$('filterColumn').value = 'labor_pct'; fire($('filterColumn'), 'change'); await wait(200);
			$('filterOperator').value = 'less_than'; fire($('filterOperator'), 'change');
			$('filterValue').value = '22%'; fire($('filterValue'), 'input');
			$('applyFilterButton').click(); await wait(50); $('closeFilterButton').click(); return true;
		})()`);
		await page.until("$('filterChips').textContent.includes('Labor') && document.querySelector('#loadError').hidden && dataRows().length > 0 && dataRows().every((tr) => Number(tr.querySelector('td[data-column-key=GRIDLINE_ROWS]')?.textContent.replace(/,/g, '')) < 208065862)", "fewer rows in each combination, and no error", 15000);
		// A pivot from here reads every row: it leaves the sort on the row count behind.
		await page.eval("$('pivotPanel').hidden && $('pivotButton').click(); true");
		await page.until("$('sheetTabs').children.length === 2 && !$('pivotPanel').hidden", "a pivot worksheet with its panel open", 20000);
		const pivotView = await page.eval("({ error: $('loadError').hidden ? '' : $('loadError').textContent, chips: $('filterChips').textContent })");
		assert(!pivotView.error && pivotView.chips.includes('Labor') && !/Rows/.test(pivotView.chips), `the pivot worksheet keeps the Labor filter but not the row-count sort: ${JSON.stringify(pivotView)}`);
		await page.eval("$('closePivotButton').click(); $('sheetTabs').children[0].click(); true");
		await page.until("$('sheetTabs').children[0].classList.contains('active') && $('uniqueRowsToggle').checked", "back on the unique rows");
		await page.eval("dropExtraSheets()");
		await page.eval("$('columnsButton').click(); true");
		await page.until("!$('columnsPanel').hidden", "the columns panel again");
		await page.eval("$('clearAllFiltersButton').click(); true");
		await page.until("!$('filterChips').textContent.includes('Labor') && dataRows().length === 6 && dataRows().every((tr) => tr.querySelector('td[data-column-key=GRIDLINE_ROWS]')?.textContent.replace(/,/g, '') === '208065862')", "the six combinations again");
		await page.eval("$('uniqueRowsToggle').click(); true");
		await page.until("!$('uniqueRowsToggle').checked && dataRows().length > 6 && !document.querySelector('#gridHead th[data-column-key=GRIDLINE_ROWS]')", "every row again");
		await page.eval("$('resetColumnsButton').click(); $('closeColumnsButton').click(); true");
		await page.until("document.querySelector('#gridHead th[data-column-key=order_id]')", "the columns back");
	});

	// steward (round 24): a schedule made before a restriction kept sending the column.
	await step("restricting a column offers to take it out of a schedule that still sends it", async () => {
		await page.eval(`(async () => {
			const { currentExportDefinition } = await import('/app/export.js');
			const definition = await currentExportDefinition('csv');
			const response = await fetch('/api/v1/export-schedules', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Smoke restrict', every: 'day', at: '07:00', export: definition }) });
			if (!response.ok) throw new Error(await response.text());
			(await import('/app/restrict-column.js')).askToRestrict('status');
			return true;
		})()`);
		await page.until("!$('restrictSchedules').hidden && $('restrictSchedulesLabel').textContent.includes('Smoke restrict') && $('restrictSchedulesCheck').checked", "the dialog names the schedule, with taking it out ticked");
		await page.eval("$('confirmRestrictColumnButton').click(); true");
		await page.until("$('toast').textContent.includes('out of Smoke restrict')", "a toast says it was taken out");
		assert(await page.eval("(async () => { const { state } = await import('/app/state.js'); const count = state.searchColumns.length; return count > 0 && !state.searchColumns.includes('status') && $('searchInput').placeholder === (count === 1 ? 'Search 1 column' : 'Search ' + count + ' columns'); })()"), "the search leaves the column out, and its box says how many it covers");
		const left = await page.eval(`(async () => {
			const list = (await (await fetch('/api/v1/export-schedules')).json()).schedules.filter((each) => each.name === 'Smoke restrict');
			const sends = list.some((each) => each.request.columns.includes('status'));
			for (const each of list) await fetch('/api/v1/export-schedules/' + each.id, { method: 'DELETE' });
			const { askToRestrict } = await import('/app/restrict-column.js');
			askToRestrict('status');
			$('confirmRestrictColumnButton').click();
			return sends;
		})()`);
		assert(!left, "the schedule no longer sends Status");
	});
}

runFeature(import.meta.url, { name, run });
