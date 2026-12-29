// Smoke test: adding, renaming, switching and deleting worksheets.
// Run on its own with: node scripts/smoke/worksheets.mjs
import { assert, fresh, helpers, runFeature, step } from "./harness.mjs";

export const name = "worksheets";

export async function run(page, baseUrl) {
	await fresh(page, baseUrl, { edits: true });

	await step("manages worksheets: add, rename, switch, delete", async () => {
		// Escape on a new sheet's picker takes it away again and goes back.
		await page.eval("$('addSheetButton').click(); true");
		await page.until("!$('sourceSetup').hidden && !$('cancelNewWorksheetButton').hidden && $('sheetTabs').children.length === 2", "a new worksheet that can be cancelled");
		// Focus moves to the table search, and a real Escape key straight away cancels.
		assert(await page.eval("document.activeElement === $('sourceSearchInput')"), "the new worksheet's table search has focus");
		await page.press("Escape");
		await page.until("$('sourceSetup').hidden && $('sheetTabs').children.length === 1 && cellText(1, 3) === 'Edited'", "Escape to remove the new worksheet and show Worksheet 1 again");
		await page.eval("$('addSheetButton').click(); true");
		await page.until("!$('sourceSetup').hidden", "the new worksheet's source picker");
		// With no table chosen nothing pretends there is one: no made-up name, no
		// empty tiles, and no figures left over from the previous worksheet.
		const empty = JSON.parse(await page.eval("JSON.stringify({ title: $('connectedTableName').value, placeholder: $('connectedTableName').placeholder, strip: $('datasetMetrics').hidden, rows: $('visibleRows').textContent, summary: $('selectionSummary').textContent })"));
		assert(empty.title === "" && empty.placeholder === "No table chosen" && empty.strip && empty.rows === "" && empty.summary === "", `an empty worksheet shows no placeholders: ${JSON.stringify(empty)}`);
		// The button stays disabled until the table's columns have loaded.
		await page.until("!isOff($('openWorksheetButton')) && document.querySelectorAll('#sourceColumnList input').length > 0", "the picker to finish loading columns");
		await page.eval("$('openWorksheetButton').click(); true");
		await page.until("$('sourceSetup').hidden && dataRows().length > 5 && $('sheetTabs').children.length === 2", "the second worksheet");
		await page.eval("$('renameSheetButton').click(); true");
		await page.eval("$('sheetNameInput').value = 'Renamed'; $('sheetNameInput').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); true");
		await page.until("[...$('sheetTabs').children].some((tab) => tab.textContent.includes('Renamed'))", "the rename");
		await page.eval("[...$('sheetTabs').querySelectorAll('button')].find((b) => b.textContent.includes('Worksheet 1')).click(); true");
		await page.until("cellText(1, 3) === 'Edited'", "worksheet 1 to keep its edit");
		await page.eval("[...$('sheetTabs').querySelectorAll('button')].find((b) => b.textContent.includes('Renamed')).click(); true");
		await page.until("dataRows().length > 5 && cellText(1, 3) !== 'Edited'", "the renamed worksheet to show its own data");
		// The tabs are a tab list: one Tab stop, arrows move along them, Enter
		// opens one, and Ctrl+Page Up and Down open the previous and next sheet.
		assert(await page.eval("document.title === 'Renamed - Gridline' && $('sheetTabs').getAttribute('role') === 'tablist' && [...$('sheetTabs').children].filter((tab) => tab.tabIndex === 0).length === 1"), "the title names the sheet, and the tabs take one Tab stop");
		await page.eval("document.querySelector('#sheetTabs [aria-selected=\"true\"]').focus(); pressKey('ArrowLeft'); true");
		assert(await page.eval("document.activeElement.textContent === 'Worksheet 1' && document.title === 'Renamed - Gridline'"), "an arrow moves focus along the tabs without opening one");
		await page.eval("pressKey('ArrowRight'); pressKey('PageUp', { ctrlKey: true }); true");
		await page.until("document.title === 'Worksheet 1 - Gridline' && cellText(1, 3) === 'Edited' && document.activeElement.getAttribute('aria-selected') === 'true'", "Ctrl+Page Up to open the previous sheet, focus on its tab");
		await page.eval("pressKey('PageDown', { ctrlKey: true }); true");
		await page.until("document.title === 'Renamed - Gridline' && dataRows().length > 5 && cellText(1, 3) !== 'Edited'", "Ctrl+Page Down back to the renamed sheet");
		await page.eval("$('deleteSheetButton').click(); true");
		await page.until("$('deleteWorksheetDialog').open", "the delete confirmation");
		await page.eval("$('confirmDeleteWorksheetButton').click(); true");
		await page.until("$('sheetTabs').children.length === 1", "the worksheet to be deleted");
	});

	// Round 30: selecting a column halved the tabs' room and cut Min and Max off.
	await step("selecting a column leaves the sheet tabs their room, with every figure under More", async () => {
		const strip = "JSON.stringify([...document.querySelectorAll('.sheet-tabs, .zoom-control, .pagination')].map((part) => [part.getBoundingClientRect().left, part.getBoundingClientRect().right]))";
		await page.eval("smokePick(1, 1); true");
		const before = await page.eval(strip);
		await page.eval("document.querySelector('#gridHead th[data-column-key=\"net_sales\"] .column-select-handle').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); true");
		await page.until("/Max/.test($('selectionSummary').textContent)", "the column's figures");
		const after = await page.eval(strip);
		assert(after === before, `the tabs, zoom and paging stay where they are: ${before} then ${after}`);
		const cut = await page.eval("(async () => { await wait(200); const all = $('selectionSummary').textContent.split('  ·  '); const shown = [...$('selectionFigures').children].filter((part) => !part.hidden).length; return { all: all.length, shown, more: !$('selectionMoreButton').hidden, listed: $('selectionListItems').children.length }; })()");
		assert(cut.listed === cut.all && cut.more === (cut.shown < cut.all), `figures that do not fit are under More: ${JSON.stringify(cut)}`);
		await page.eval("smokePick(0, 0); true");
	});

	await step("keeps each worksheet's own filter, sort, and page size when switching", async () => {
		const tab = (name) => `[...$('sheetTabs').querySelectorAll('button')].find((b) => b.textContent.includes(${JSON.stringify(name)}))`;
		const netSalesColumn = "[...document.querySelectorAll('#gridBody td[data-column-key=net_sales]')].filter((td) => td.textContent.trim()).map((td) => Number(td.textContent.replace(/[^0-9.]/g, '')))";

		// Worksheet 1: filter to Central and sort net sales descending.
		await page.eval(`(async () => {
			$('filterButton').click(); await wait(200);
			$('filterColumn').value = 'region'; fire($('filterColumn'), 'change'); await wait(200);
			$('filterOperator').value = 'equals'; fire($('filterOperator'), 'change');
			$('filterValue').value = 'Central'; fire($('filterValue'), 'input');
			$('applyFilterButton').click(); await wait(200); $('closeFilterButton').click(); return true;
		})()`);
		await page.until("dataRows().length > 3 && dataRows().every((tr) => tr.querySelector('td[data-column-key=region]').textContent === 'Central')", "worksheet 1 filtered to Central");
		await page.eval("sortColumn('Net sales')");
		await page.until("/Net sales ↑/.test(sortLabel('Net sales')?.textContent || '')", "ascending sort");
		await page.eval("sortColumn('Net sales')");
		await page.until(`(() => { const v = ${netSalesColumn}; return v.length > 3 && v[0] > 40000 && v.every((x, i) => i === 0 || v[i - 1] >= x); })()`, "descending net sales on worksheet 1");

		// A new worksheet starts clean, with its own page size.
		await page.eval("$('addSheetButton').click(); true");
		await page.until("!$('sourceSetup').hidden && !isOff($('openWorksheetButton')) && document.querySelectorAll('#sourceColumnList input').length > 0 && $('filterChips').hidden && $('filterChips').textContent.trim() === ''", "the new worksheet's picker, without the previous worksheet's filter chips");
		await page.eval("$('openWorksheetButton').click(); true");
		// The previous worksheet's rows stay on screen until the new worksheet's first
		// page arrives, so wait for the settled state.
		await page.until("$('sourceSetup').hidden && dataRows().length > 5 && $('filterChips').textContent.trim() === '' && cellText(0, 0) === 'ORD-0000000001' && !/[\u2191\u2193]/.test([...document.querySelectorAll('#gridHead th .column-label')].map((l) => l.textContent).join(''))", "worksheet 2 to load with its own clean view (no filter, default order, no sort arrow)");
		await page.eval("$('pageSize').value = '100'; fire($('pageSize'), 'change'); true");
		await page.until("$('pageSize').value === '100' && /Page 1/.test($('visibleRows').textContent)", "worksheet 2 at 100 rows per page");

		// Back to worksheet 1: its filter, sort, and page size are intact.
		await page.eval(`${tab("Worksheet 1")}.click(); true`);
		await page.until(`$('filterChips').textContent.includes('Central') && $('pageSize').value === '250' && (() => { const v = ${netSalesColumn}; return v.length > 3 && v[0] > 40000 && v.every((x, i) => i === 0 || v[i - 1] >= x); })() && dataRows().every((tr) => tr.querySelector('td[data-column-key=region]').textContent === 'Central')`, "worksheet 1 to come back exactly as it was");
		assert(/Net sales ↓/.test(await page.eval("sortLabel('Net sales').textContent")), "worksheet 1 should still show its sort arrow");

		// And worksheet 2 kept its own.
		await page.eval(`${tab("Worksheet 2")}.click(); true`);
		await page.until("$('filterChips').textContent.trim() === '' && $('pageSize').value === '100' && dataRows().length > 5", "worksheet 2 to come back exactly as it was");

		// A reload keeps only what is saved with the workbook. Each worksheet must come back
		// with its own view, which proves the view is saved, not just remembered in memory.
		await page.reload();
		await page.eval(helpers);
		await page.until("dataRows().length > 5 && $('sheetTabs').children.length === 2 && $('filterChips').textContent.trim() === '' && $('pageSize').value === '100'", "worksheet 2 to reload with its own view");
		await page.eval(`${tab("Worksheet 1")}.click(); true`);
		await page.until(`$('filterChips').textContent.includes('Central') && $('pageSize').value === '250' && /Net sales \u2193/.test(sortLabel('Net sales')?.textContent || '') && dataRows().length > 3 && dataRows().every((tr) => tr.querySelector('td[data-column-key=region]').textContent === 'Central')`, "worksheet 1 to reload with its filter, sort, and page size");
		await page.eval(`${tab("Worksheet 2")}.click(); true`);
		await page.until("$('filterChips').textContent.trim() === '' && $('pageSize').value === '100' && dataRows().length > 5", "worksheet 2 to be active again");

		// Clean up: delete worksheet 2, then return worksheet 1 to the default view.
		await page.eval("$('deleteSheetButton').click(); true");
		await page.until("$('deleteWorksheetDialog').open", "the delete confirmation");
		await page.eval("$('confirmDeleteWorksheetButton').click(); true");
		await page.until("$('sheetTabs').children.length === 1 && $('filterChips').textContent.includes('Central')", "worksheet 1 to be active again");
		await page.eval("$('clearAllFiltersButton').click(); true");
		await page.until("!$('filterChips').textContent.includes('Central') && document.querySelector('#filterChips .sort-chip')", "the filter to clear, leaving the sort chip");
		// The sort is removed from its chip, which returns the default order.
		await page.eval("document.querySelector('#filterChips .sort-chip button[title=\"Remove from the sort\"]').click(); true");
		await page.until("$('filterChips').hidden && cellText(0, 0) === 'ORD-0000000001' && cellText(1, 0) === 'ORD-0000000002' && cellText(1, 3) === 'Edited'", "the default view, with its edit, to return");
	});

	await step("protects a worksheet from changes from its tab, and unprotects it", async () => {
		const tabMenu = (label) => `(() => { const tab = [...$('sheetTabs').children].find((t) => t.classList.contains('active')); const box = tab.getBoundingClientRect(); tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 5, clientY: box.top + 5 })); const item = [...document.querySelectorAll('.context-menu .menu-item')].find((b) => b.textContent === ${JSON.stringify(label)}); item?.click(); return Boolean(item); })()`;
		assert(await page.eval(tabMenu("Protect sheet…")), "the tab's menu offers Protect sheet");
		await page.until("$('protectDialog').open", "the protect dialog");
		await page.eval("$('protectSubmitButton').click(); true");
		await page.until("!$('protectDialog').open && [...$('sheetTabs').children].find((t) => t.classList.contains('active')).classList.contains('protected') && $('formulaValue').readOnly", "a locked tab and a read-only formula bar");
		const before = await page.eval("cellText(2, 3)");
		await page.eval("smokePick(2, 3); document.activeElement?.blur(); $('gridWrap').focus(); $('gridWrap').dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })); true");
		await page.until("/is protected, so its cells can't be changed/.test($('toast')?.textContent || document.querySelector('.toast')?.textContent || '')", "Delete to be refused with how to unprotect");
		assert(await page.eval("cellText(2, 3)") === before, "the cell keeps its value");
		await page.eval("(async () => { await (await import('/app/workbook-persistence.js')).workbookWritten(); return true; })()");
		await page.reload();
		await page.eval(helpers);
		await page.until("dataRows().length > 3 && [...$('sheetTabs').children].find((t) => t.classList.contains('active'))?.classList.contains('protected') && $('formulaValue').readOnly", "protection to survive a reload");
		assert(await page.eval(tabMenu("Unprotect sheet")), "a protected tab's menu offers Unprotect sheet");
		await page.until("!$('formulaValue').readOnly && ![...$('sheetTabs').children].some((t) => t.classList.contains('protected'))", "the worksheet unprotected");
	});

	await step("starts a blank sheet to type into, kept with the workbook", async () => {
		await page.eval("$('addSheetButton').click(); true");
		await page.until("!$('sourceSetup').hidden && !$('blankSheetButton').hidden", "the new worksheet's picker with Blank sheet");
		await page.eval("$('blankSheetButton').click(); true");
		await page.until("$('sourceSetup').hidden && document.querySelectorAll('#gridHead th .column-label').length > 5", "a blank sheet's letter columns");
		// It has no table to be named after: the heading reads as its tab does.
		const named = await page.eval("({ heading: $('connectedTableName').value, tab: document.querySelector('#sheetTabs .sheet-tab.active').textContent })");
		assert(named.heading === named.tab && /^Worksheet \d+$/.test(named.tab), `the heading is the tab's name: ${JSON.stringify(named)}`);
		// Each heading shows its letter once, not "A A".
		const headings = await page.eval("[...document.querySelectorAll('#gridHead th .column-heading')].slice(0, 3).map((heading) => heading.textContent.replace(/[^A-Z]/g, ''))");
		assert(headings.join() === "A,B,C", `one letter per heading: ${JSON.stringify(headings)}`);
		// The first drawing fills the grid, not the size it had behind the picker.
		await page.until("document.querySelectorAll('#gridBody tr:not(.virtual-spacer)').length * 28 >= $('gridWrap').clientHeight - 60", "rows down to the bottom of the grid on first open");
		// The keyboard is on A1 straight away: typing starts an entry there.
		await page.until("document.activeElement === $('gridWrap') && $('cellReference').value === 'A1'", "the keyboard on A1 of the new sheet");
		const enter = (row, column, input) => page.eval(`(async () => {
			smokePick(${row}, ${column}); await wait(80);
			const bar = $('formulaValue'); bar.focus(); bar.value = ${JSON.stringify(input)};
			bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(80); return true;
		})()`);
		await enter(0, 0, "Rep");
		await enter(0, 1, "Quota");
		await enter(1, 0, "Avery");
		await enter(1, 1, "$120,000");
		await enter(2, 1, "95000");
		await enter(3, 1, "=SUM(B2:B3)");
		await page.until("cellText(0, 0) === 'Rep' && cellText(1, 1) === '$120,000' && cellText(2, 1) === '95,000' && cellText(3, 1) === '$215,000'", "typed text, an amount as it was typed, a number and their SUM");
		const shown = JSON.parse(await page.eval("JSON.stringify({ right: cell(1, 1).classList.contains('number'), left: !cell(1, 0).classList.contains('number'), pivot: isOff($('pivotButton')), filter: isOff($('filterButton')), strip: getComputedStyle($('datasetMetrics')).display, rows: $('visibleRows').textContent })"));
		assert(shown.right && shown.left, `numbers right-aligned and text left: ${JSON.stringify(shown)}`);
		assert(shown.pivot && shown.filter && shown.strip === "none" && /of 1,000$/.test(shown.rows), `the warehouse controls are unavailable and the rows are not paged: ${JSON.stringify(shown)}`);
		// Typing across a row with Tab, Enter goes to the next row under its first cell.
		const typedRow = await page.eval(`(async () => {
			smokePick(5, 6); await wait(80);
			const bar = $('formulaValue');
			for (const [text, key] of [["Region", "Tab"], ["Quota", "Enter"]]) {
				bar.focus(); bar.value = text;
				bar.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); await wait(80);
			}
			return $('cellReference').value;
		})()`);
		assert(typedRow === "G7", `Enter after Tab returns to the column the row began in: ${typedRow}`);
		// The whole column adds up here, with nothing asked of Snowflake.
		await page.eval("document.querySelector('#gridHead th[data-column-key=\"B\"] .column-select-handle').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); true");
		await page.until("/^Count 4  ·  Sum 430,000/.test($('selectionSummary').textContent)", "the whole column's count and sum");
		await page.eval("(async () => { await (await import('/app/workbook-persistence.js')).workbookWritten(); return true; })()");
		await page.reload();
		await page.eval(helpers);
		await page.until("/^Worksheet \\d+$/.test($('connectedTableName').value) && cellText(1, 1) === '$120,000' && cellText(3, 1) === '$215,000' && cellText(1, 0) === 'Avery'", "the blank sheet and its cells after a reload");
		// Another worksheet reads the blank sheet's cells by its name.
		await page.eval("$('renameSheetButton').click(); true");
		await page.eval("$('sheetNameInput').value = 'Quotas'; $('sheetNameInput').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); true");
		await page.until("[...$('sheetTabs').children].some((tab) => tab.textContent.includes('Quotas')) && $('connectedTableName').value === 'Quotas'", "the blank sheet and its heading renamed Quotas");
		await page.eval("[...$('sheetTabs').querySelectorAll('button')].find((b) => b.textContent.includes('Worksheet 1')).click(); true");
		await page.until("dataRows().length > 5 && cellText(1, 3) === 'Edited'", "worksheet 1 again");
		await enter(8, 4, "=Quotas!B4*2");
		await page.until("money(cellText(8, 4)) === 430000", "a formula reading Quotas!B4 from worksheet 1");
		await enter(9, 4, "=SUM(Quotas!B2:B3)+'Quotas'!B2");
		await page.until("money(cellText(9, 4)) === 335000", "a range and a quoted name on another sheet");
		await page.eval("(async () => { for (const _ of [1, 2]) { $('gridWrap').focus(); pressKey('z', { ctrlKey: true }); await wait(120); } return true; })()");
		await page.until("money(cellText(8, 4)) !== 430000 && money(cellText(9, 4)) !== 335000", "both formulas undone");
		// A calculated column looks up in the sheet, and follows it when it changes.
		const tab = (name) => page.eval(`[...$('sheetTabs').querySelectorAll('button')].find((b) => b.textContent.includes(${JSON.stringify(name)})).click(); true`);
		await tab("Quotas");
		await page.until("$('connectedTableName').value === 'Quotas'", "the Quotas sheet");
		await enter(0, 3, "Central");
		await enter(0, 4, "500");
		await enter(1, 3, "West");
		await enter(1, 4, "700");
		await page.until("cellText(0, 4) === '500' && cellText(1, 4) === '700'", "a quota per region");
		await tab("Worksheet 1");
		await page.until("dataRows().length > 5 && cellText(1, 3) === 'Edited'", "worksheet 1 again");
		await page.eval("document.querySelector('.calculated-add-header button').click(); true");
		await page.until("$('calculatedColumnDialog').open", "the calculated column dialog");
		await page.eval(`(async () => { $('calculatedColumnName').value = 'Quota'; const input = $('calculatedColumnFormula'); input.focus(); input.value = '=XLOOKUP([Region], Quotas!D:D, Quotas!E:E, 0)'; fire(input, 'input'); await wait(120); return true; })()`);
		await page.until("/^Valid/.test($('calculatedColumnHint').textContent)", "the lookup into Quotas to be valid");
		await page.eval("$('calculatedColumnType').value = 'number'; $('calculatedColumnForm').requestSubmit(); true");
		const quotas = "(() => { const key = document.querySelector('#gridHead [data-calculated-column-key]')?.dataset.calculatedColumnKey; return [...document.querySelectorAll('#gridBody tr')].map((tr) => [tr.querySelector('td[data-column=\"2\"]')?.textContent, tr.querySelector('td[data-column-key=\"' + key + '\"]')?.textContent]).filter(([region, quota]) => ['Central', 'Midwest', 'Northeast', 'Southeast', 'Southwest', 'West'].includes(region) && quota !== undefined); })()";
		await page.until(`(${quotas}).length > 3 && (${quotas}).every(([region, quota]) => money(quota) === (region === 'Central' ? 500 : region === 'West' ? 700 : 0))`, "each row's quota looked up by its region");
		await tab("Quotas");
		await page.until("$('connectedTableName').value === 'Quotas'", "the Quotas sheet");
		await enter(0, 4, "900");
		await tab("Worksheet 1");
		await page.until(`(${quotas}).length > 3 && (${quotas}).some(([region]) => region === 'Central') && (${quotas}).every(([region, quota]) => region !== 'Central' || money(quota) === 900)`, "the changed quota read again");
		await page.eval("(async () => { $('gridWrap').focus(); pressKey('z', { ctrlKey: true }); await wait(200); return true; })()");
		await page.until("!document.querySelector('#gridHead [data-calculated-column-key]')", "the Quota column undone");
		await page.eval("[...$('sheetTabs').querySelectorAll('button')].find((b) => b.textContent.includes('Quotas')).click(); true");
		await page.until("$('connectedTableName').value === 'Quotas'", "the Quotas sheet again");
		// scale (round 33): what can be copied in one go, 10,000 rows, did not fit a blank sheet.
		await page.eval(`(async () => {
			smokePick(1, 3); await wait(80); const data = new DataTransfer();
			data.setData('text/plain', Array.from({ length: 10000 }, (_, index) => (index + 1) + '\\tx').join('\\n'));
			$('gridWrap').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); return true;
		})()`);
		await page.until("/of 10,101$/.test($('visibleRows').textContent) && /Sum 50,005,000/.test($('selectionSummary').textContent)", "the sheet grown to hold 10,000 rows, and their sum");
		await page.press("End", { ctrl: true });
		await page.until("$('cellReference').value === 'H10001' && document.querySelectorAll('#gridBody tr').length < 200", "Ctrl+End on the last row pasted and the last column used (H6), with only the rows in view drawn");
		await page.press("z", { ctrl: true });
		await page.until("import('/app/state.js').then(({ state }) => !Object.keys(state.values).some((key) => /^sheet:\\d{4,}/.test(key)) && Object.keys(state.values).length > 0)", "one undo takes the paste back, and nothing else");
		await page.press("Home", { ctrl: true });
		await page.until("$('cellReference').value === 'A1'", "the top again");
		// Renaming the heading of a blank sheet renames its tab too.
		await page.eval("{ const box = $('connectedTableName'); box.focus(); box.value = 'Targets'; box.dispatchEvent(new Event('change', { bubbles: true })); box.blur(); } true");
		await page.until("document.querySelector('#sheetTabs .sheet-tab.active')?.textContent === 'Targets'", "the tab renamed from the heading");
		await page.eval("{ const box = $('connectedTableName'); box.focus(); box.value = 'Quotas'; box.dispatchEvent(new Event('change', { bubbles: true })); box.blur(); } true");
		await page.until("document.querySelector('#sheetTabs .sheet-tab.active')?.textContent === 'Quotas'", "and back to Quotas");
		await page.eval("$('deleteSheetButton').click(); true");
		await page.until("$('deleteWorksheetDialog').open", "the delete confirmation");
		await page.eval("$('confirmDeleteWorksheetButton').click(); true");
		await page.until("$('sheetTabs').children.length === 1 && dataRows().length > 5", "back to worksheet 1");
	});

	await step("numbers, renames, and deletes worksheets by the rules", async () => {
		const names = () => page.eval("[...$('sheetTabs').children].map((tab) => tab.textContent.trim())");
		const activeName = () => page.eval("[...$('sheetTabs').children].find((tab) => tab.classList.contains('active'))?.textContent.trim()");
		const addSheet = async (expectedCount) => {
			await page.eval("$('addSheetButton').click(); true");
			await page.until(`$('sheetTabs').children.length === ${expectedCount}`, `${expectedCount} worksheets`);
		};
		const rename = async (value, key = "Enter") => {
			await page.eval(`$('renameSheetButton').click(); $('sheetNameInput').value = ${JSON.stringify(value)}; $('sheetNameInput').dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true })); true`);
		};

		assert(await page.eval("isOff($('deleteSheetButton'))"), "the only worksheet must not be deletable");
		assert(/at least one worksheet/.test(await page.eval("$('deleteSheetButton').title")), "the delete button should say why it is disabled");

		// New worksheets are numbered after the highest existing number.
		await addSheet(2);
		await addSheet(3);
		assert(JSON.stringify(await names()) === JSON.stringify(["Worksheet 1", "Worksheet 2", "Worksheet 3"]), `numbering: ${await names()}`);

		// Rename trims, ignores blanks, and Escape cancels. Worksheet 3 is active.
		await rename("  Spaced out  ");
		await page.until("[...$('sheetTabs').children].some((tab) => tab.textContent.trim() === 'Spaced out')", "the trimmed name");
		await rename("   ");
		assert((await activeName()) === "Spaced out", `a blank name must be ignored, got ${await activeName()}`);
		await rename("Discarded", "Escape");
		assert((await activeName()) === "Spaced out", `Escape must cancel the rename, got ${await activeName()}`);
		assert(await page.eval("$('sheetNameInput').hidden && !$('renameSheetButton').hidden"), "the rename box must close");

		// The next number skips renamed sheets: names are [Worksheet 1, Worksheet 2, Spaced out].
		await addSheet(4);
		assert((await activeName()) === "Worksheet 3", `after renaming Worksheet 3 the number is reused, got ${await activeName()}`);

		// Cancelling the delete dialog keeps the sheet; confirming removes it and activates a neighbor.
		await page.eval("$('deleteSheetButton').click(); true");
		await page.until("$('deleteWorksheetDialog').open && $('deleteWorksheetName').textContent === 'Worksheet 3'", "the delete confirmation for the active sheet");
		await page.eval("$('cancelDeleteWorksheetButton').click(); true");
		await page.until("!$('deleteWorksheetDialog').open", "the dialog to close");
		assert((await names()).length === 4, "cancelling must not delete");
		await page.eval("$('deleteSheetButton').click(); true");
		await page.until("$('deleteWorksheetDialog').open", "the delete confirmation");
		await page.eval("$('confirmDeleteWorksheetButton').click(); true");
		await page.until("$('sheetTabs').children.length === 3", "three worksheets after the delete");
		assert((await activeName()) === "Spaced out", `deleting the last sheet should activate the one before it, got ${await activeName()}`);
		assert(/Deleted Worksheet 3/.test(await page.eval("$('toast').textContent")), "the delete should be announced");

		// Delete the rest, leaving worksheet 1 (which has the data the later steps need).
		for (const expected of [2, 1]) {
			await page.eval("$('deleteSheetButton').click(); true");
			await page.until("$('deleteWorksheetDialog').open", "the delete confirmation");
			await page.eval("$('confirmDeleteWorksheetButton').click(); true");
			await page.until(`$('sheetTabs').children.length === ${expected}`, `${expected} worksheets`);
		}
		assert(JSON.stringify(await names()) === JSON.stringify(["Worksheet 1"]), `only worksheet 1 should remain: ${await names()}`);
		await page.until("dataRows().length > 5 && cellText(1, 3) === 'Edited'", "worksheet 1 to be showing its data again");
	});
}

runFeature(import.meta.url, { name, run });
