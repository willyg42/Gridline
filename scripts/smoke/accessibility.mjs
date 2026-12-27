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
		await page.until(`/^Pivot ready: [\\d,]+ values?, not counting totals/.test(${said})`, "the pivot to be announced");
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

	await step("a filter value that is refused is said, and tied to its box", async () => {
		await fresh(page, baseUrl);
		await page.eval("smokePick(0, 4); $('gridWrap').focus(); true");
		await page.press("ArrowDown", { alt: true });
		await page.until("!$('filterPanel').hidden && document.activeElement === $('filterValue')", "the filter on Net sales");
		for (const key of "abc") await page.press(key);
		await page.press("Enter");
		await page.until("/is not a number/.test($('filterValueStatus').textContent)", "why it was refused");
		const box = await page.eval("({ invalid: $('filterValue').getAttribute('aria-invalid'), described: $('filterValue').getAttribute('aria-describedby').split(' ').includes('filterValueStatus'), live: $('filterValueStatus').getAttribute('role'), focused: document.activeElement === $('filterValue') })");
		assert(box.invalid === "true" && box.described && box.live === "status" && box.focused, `the box is invalid and described by a live message: ${JSON.stringify(box)}`);
		await page.press("Backspace");
		assert(await page.eval("$('filterValue').getAttribute('aria-invalid')") === "false", "typing starts afresh");
		await page.press("Escape");
		await page.until("$('filterPanel').hidden", "the panel to close");
	});

	await step("a calculated column being typed is kept when another panel opens, and Escape's warning is said", async () => {
		const addColumn = "[...document.querySelectorAll('#gridHead button')].find((b) => /Add calculated column/.test(b.textContent + b.title + b.getAttribute('aria-label'))).click()";
		await page.eval(`${addColumn}; true`);
		await page.until("$('calculatedColumnDialog').open", "the calculated column panel");
		await page.eval("$('calculatedColumnName').value = 'Ratio'; fire($('calculatedColumnName'), 'input'); $('calculatedColumnFormula').value = '=E1/F1'; fire($('calculatedColumnFormula'), 'input'); true");
		await page.eval("$('filterButton').click(); true");
		await page.until("!$('filterPanel').hidden && !$('calculatedColumnDialog').open && /is kept/.test($('toast').textContent)", "the draft to be kept, and said");
		await page.eval(`$('closeFilterButton').click(); ${addColumn}; true`);
		await page.until("$('calculatedColumnDialog').open && $('calculatedColumnName').value === 'Ratio' && $('calculatedColumnFormula').value === '=E1/F1'", "the draft to be back");
		await page.eval("$('calculatedColumnName').focus(); true");
		await page.press("Escape");
		await page.until(`$('calculatedColumnDialog').open && /^Press Esc again to discard/.test(${said})`, "the warning to be spoken");
		await page.press("Escape");
		await page.until("!$('calculatedColumnDialog').open", "the second Escape to discard it");
	});

	await step("scheduled exports keep the keyboard on the schedule, never on Run now", async () => {
		// The server's schedules are stood in for, so none is made and no file written.
		await page.eval(`(() => {
			const real = window.fetch;
			const made = (id, name) => ({ id, name, every: 'week', weekday: 1, at: '07:30', request: { format: 'csv', source: 'T' }, emailTo: [], runs: [] });
			let list = [made('a', 'Alpha'), made('b', 'Beta')];
			const answer = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
			window.scheduleCalls = [];
			window.mailCalls = [];
			window.restoreFetch = () => { window.fetch = real; };
			window.fetch = async (url, options = {}) => {
				const path = String(url);
				if (path.includes('/api/v1/mail-server')) window.mailCalls.push(options.method || 'GET');
				if (path.includes('/api/v1/mail-server')) return answer({ configured: true, host: '127.0.0.1', from: 'reports@example.com' });
				if (!path.includes('/api/v1/export-schedules')) return real(url, options);
				const id = path.split('/')[4];
				window.scheduleCalls.push((options.method || 'GET') + ' ' + path);
				await new Promise((done) => setTimeout(done, 50));
				if (options.method === 'PUT') { list = list.map((item) => item.id === id ? { ...item, emailTo: JSON.parse(options.body).to } : item); return answer(list.find((item) => item.id === id)); }
				if (options.method === 'DELETE') { list = list.filter((item) => item.id !== id); return answer({}); }
				return answer({ schedules: list, folder: 'C:/Scheduled exports' });
			};
			fileMenu('#scheduledExportsButton');
			return true;
		})()`);
		await page.until("$('scheduledExportsDialog').open && $('scheduledExportsList').children.length === 2", "two schedules");
		const button = (row, words) => `[...$('scheduledExportsList').children[${row}].querySelectorAll('button')].find((b) => b.textContent === '${words}')`;
		await page.eval(`${button(0, "Email…")}.focus(); true`);
		await page.press("Enter");
		await page.until("document.activeElement.classList.contains('schedule-email-edit')", "the addresses to edit");
		await page.eval(`document.activeElement.value = 'ana@example.com'; ${button(0, "Save")}.focus(); true`);
		await page.press("Enter");
		await page.until("/emails each file to ana@example.com/.test($('scheduledExportsStatus').textContent)", "the addresses saved");
		await page.until("document.activeElement.getAttribute('aria-label') === 'Email…: Alpha'", "focus back on Email…");
		await page.eval(`${button(0, "Delete")}.focus(); true`);
		await page.press("Enter");
		await page.press("Tab");
		await page.press("Enter");
		await page.until("$('scheduledExportsList').children.length === 1 && document.activeElement.getAttribute('aria-label') === 'Edit…: Beta'", "focus on the next schedule's Edit…");
		assert(!(await page.eval("window.scheduleCalls.some((call) => /run$/.test(call))")), "nothing was run");
		// A delete question left open is not still waiting when the dialog comes back.
		await page.eval(`${button(0, "Delete")}.click(); true`);
		await page.until("$('scheduledExportsList').textContent.includes('Delete this schedule?')", "the question");
		await page.eval("$('scheduledExportsDialog').close(); fileMenu('#scheduledExportsButton'); true");
		await page.until("$('scheduledExportsDialog').open && $('scheduledExportsList').children.length === 1 && !$('scheduledExportsList').textContent.includes('Delete this schedule?')", "the schedule without the question");
		// Enter in the test's address sends the test, and leaves the settings open.
		await page.eval("$('mailSettingsButton').click(); true");
		await page.until("$('mailSettingsDialog').open && document.activeElement === $('mailTestTo')", "the email settings");
		await page.eval("$('mailTestTo').value = 'ana@example.com'; true");
		await page.press("Enter");
		await page.until("/^Sent a test to ana@example.com/.test($('mailSettingsStatus').textContent)", "the test sent");
		assert(await page.eval("$('mailSettingsDialog').open && window.mailCalls.at(-1) === 'POST' && !window.mailCalls.includes('PUT')"), `sent, not saved: ${await page.eval("window.mailCalls.join()")}`);
		await page.eval("window.restoreFetch(); $('mailSettingsDialog').close(); $('scheduledExportsDialog').close(); true");
	});

	await step("an out-of-date pivot keeps its contrast, says so, and F6 or Alt+F5 reaches Update", async () => {
		await fresh(page, baseUrl);
		await page.eval("(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); [...[...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click(); $('applyPivotButton').click(); return true; })()");
		await page.until(`/^Pivot ready: /.test(${said})`, "the pivot");
		await page.eval("$('closePivotButton')?.click(); $('gridWrap').focus(); true");
		// A search of the pivot's own leaves it out of date on a table this large.
		await page.eval("$('searchInput').value = 'R1001'; fire($('searchInput'), 'input'); true");
		await page.until("!$('pivotStaleButton').hidden && document.querySelector('.connected-table-frame').classList.contains('pivot-stale')", "the pivot to be out of date", 20000);
		assert(await page.eval("[$('gridBody'), ...$('gridBody').querySelectorAll('td, th')].every((cell) => getComputedStyle(cell).opacity === '1')"), "its figures are not faded");
		assert(/^Out of date/.test(await page.eval("$('pivotBanner').innerText.trim()")), "the bar says it is out of date");
		await page.eval("$('gridWrap').focus(); true");
		await page.press("F6", { shift: true });
		await page.press("F6", { shift: true });
		assert(await page.eval("document.activeElement.id") === "pivotStaleButton", "Shift+F6 twice from the grid reaches Update");
		await page.eval("$('gridWrap').focus(); true");
		await page.press("F5", { alt: true });
		await page.until("$('pivotStaleButton').hidden && !document.querySelector('.connected-table-frame').classList.contains('pivot-stale')", "Alt+F5 to update it", 20000);
		assert(await page.eval("document.activeElement.id") === "gridWrap", "the keyboard stays on the pivot");
	});

	await step("on a pivot Tab goes from cell to cell, Space closes and opens a group, and a filter added is said", async () => {
		await fresh(page, baseUrl);
		await page.eval("(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); for (const name of ['Region', 'Status']) { [...[...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name).querySelectorAll('button')].find((b) => b.textContent === 'Row').click(); await wait(50); } $('applyPivotButton').click(); return true; })()");
		await page.until(`/^Pivot ready: /.test(${said}) && document.querySelectorAll('#gridBody button[data-group]').length > 2`, "the pivot with its groups");
		await page.eval("$('closePivotButton').click(); $('gridWrap').focus(); true");
		assert(await page.eval("[...document.querySelectorAll('#gridWrap button')].every((button) => button.tabIndex < 0)"), "nothing in the grid is a Tab stop of its own");
		await page.press("Home", { ctrl: true });
		const at = "$('cellReference').value";
		const first = await page.eval(at);
		await page.press("Tab");
		assert(await page.eval(`document.activeElement === $('gridWrap') && ${at}`) === first.replace("A", "B"), `Tab goes to the next cell, got ${await page.eval(at)}`);
		await page.press("Tab", { shift: true });
		assert(await page.eval(at) === first, "Shift+Tab goes back");
		const rows = await page.eval("document.querySelectorAll('#gridBody tr').length");
		const label = await page.eval(`${active}.getAttribute('aria-label')`);
		assert(await page.eval(`${active}.getAttribute('aria-expanded') === 'true' && ${active}.getAttribute('aria-keyshortcuts') === 'Space'`), "the group's cell says it is open, and its key");
		await page.press(" ");
		await page.until(`document.querySelectorAll('#gridBody tr').length < ${rows} && ${said} === '${label} collapsed' && ${active}.getAttribute('aria-expanded') === 'false'`, "the group closed, and said");
		await page.press(" ");
		await page.until(`document.querySelectorAll('#gridBody tr').length === ${rows} && ${said} === '${label} expanded' && ${at} === '${first}' && document.activeElement === $('gridWrap')`, "the group open again, on the same cell");
		await page.press("ArrowDown", { alt: true });
		await page.until("document.activeElement === $('pivotFilterValue')", "the filter on Region");
		await page.eval("$('pivotFilterValue').value = 'Central'; true");
		await page.press("Enter");
		await page.until(`${said} === 'Filter Region Equals Central added'`, "the filter to be said");
	});

	await step("a filter's list of values is one Tab stop, moved through with the arrows and by typing", async () => {
		await fresh(page, baseUrl);
		await page.eval("smokePick(3, 2); $('gridWrap').focus(); true");
		await page.press("ArrowDown", { alt: true });
		await page.until("document.querySelectorAll('#filterPickList input').length === 6 && document.activeElement === $('filterValue')", "the regions");
		const focused = "document.activeElement.closest('label')?.textContent";
		await page.press("Tab");
		assert(/^Select all/.test(await page.eval(focused)), "Tab reaches the list");
		await page.press("Tab");
		assert(await page.eval("!$('filterPick').contains(document.activeElement)"), "and the next Tab leaves it");
		await page.eval("$('filterValue').focus(); true");
		await page.press("ArrowDown");
		await page.press("ArrowDown");
		assert(/^Central/.test(await page.eval(focused)), `the arrows go into it, got ${await page.eval(focused)}`);
		await page.press("w");
		assert(/^West/.test(await page.eval(focused)), "a letter goes to the value it starts");
		await page.press(" ");
		assert(await page.eval("document.querySelectorAll('#filterPickList input:checked').length === 1 && document.activeElement.checked"), "Space ticks it");
		await page.press("Enter");
		await page.until("$('filterPanel').hidden && $('filterChips').textContent.includes('West')", "Enter to apply it");
	});

	await step("a filter with no rows undone goes back to the cell, a new column undone is named, and a range's formula says its one cell", async () => {
		await fresh(page, baseUrl);
		await page.eval("smokePick(3, 4); $('gridWrap').focus(); true");
		await page.eval("$('searchInput').value = 'no such row'; fire($('searchInput'), 'input'); true");
		await page.until("!$('noRows').hidden", "no rows", 20000);
		await page.eval("$('gridWrap').focus(); true");
		await page.press("z", { ctrl: true });
		await page.until("$('noRows').hidden && dataRows().length > 5 && $('cellReference').value === 'E4'", "E4 again", 20000);
		// E1:E3 selected, a formula fills E1 alone.
		await page.eval("smokePick(0, 4); $('gridWrap').focus(); true");
		await page.press("ArrowDown", { shift: true });
		await page.press("ArrowDown", { shift: true });
		for (const key of "=5+6") await page.press(key);
		await page.press("Enter");
		await page.until(`/^E1 is \\$?11(\\.00)?\\. Only E1 was filled, not the rest of the selection$/.test(${said})`, "the one cell filled");
		await page.eval("(async () => { const { addCalculatedColumns } = await import('/app/calculated-columns.js'); addCalculatedColumns([{ name: 'Twice', expression: '=[Net sales]*2', type: 'number' }]); return true; })()");
		await page.until("Boolean(document.querySelector('#gridHead [data-calculated-column-key]'))", "the new column", 20000);
		await page.eval("$('gridWrap').focus(); true");
		await page.press("z", { ctrl: true });
		await page.until(`/^Undid the calculated column: Rows/.test(${said})`, "the undo to be named", 20000);
	});
}

runFeature(import.meta.url, { name, run });
