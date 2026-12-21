// Smoke test: the source picker, workbook files, recent files, autosave and restore.
// Run on its own with: node scripts/smoke/files.mjs
import { assert, fresh, helpers, runFeature, step } from "./harness.mjs";

export const name = "files";

export async function run(page, baseUrl) {
	await fresh(page, baseUrl, { edits: true });

	await step("chooses a table and columns in the source picker, and the layout survives a reload", async () => {
		const headers = "[...document.querySelectorAll('#gridHead th.sortable .column-label')].map((label) => label.textContent.replace(/[\\u2191\\u2193]/g, '').trim())";
		const option = (name) => `[...document.querySelectorAll('#sourceColumnList .source-column-option')].find((label) => label.querySelector('strong').textContent === ${JSON.stringify(name)})`;

		await page.eval("$('addSheetButton').click(); true");
		await page.until("!$('sourceSetup').hidden && !$('openWorksheetButton').disabled && document.querySelectorAll('#sourceColumnList input').length === 8", "the picker with all 8 columns");

		// What the picker offers.
		assert(await page.eval("$('sourceDatabase').value === 'DEMO' && $('sourceSchema').value === 'PUBLIC'"), "the demo database and schema should be selected");
		assert(await page.eval("$('sourceTableSelect').selectedOptions[0].textContent === 'RESTAURANT_PERFORMANCE · TABLE'"), "the table option should name the table and its type");
		assert(await page.eval("$('sourceColumnsSummary').textContent === '8 of 8 selected' && $('toggleSourceColumns').textContent === 'Clear all'"), "every column starts selected");
		assert(await page.eval("$('sourceSetupStatus').textContent === 'Ready to query Snowflake'"), "the status should say it is ready");

		// Clear all / Select all, and the Open button's dependence on a selection.
		await page.eval("$('toggleSourceColumns').click(); true");
		await page.until("$('sourceColumnsSummary').textContent === '0 of 8 selected' && $('openWorksheetButton').disabled && $('toggleSourceColumns').textContent === 'Select all'", "no columns selected, and Open disabled");
		await page.eval("$('toggleSourceColumns').click(); true");
		await page.until("$('sourceColumnsSummary').textContent === '8 of 8 selected' && !$('openWorksheetButton').disabled", "all columns selected again");

		// Searching narrows the list without changing the selection.
		await page.eval("$('sourceColumnSearch').value = 'zzz'; fire($('sourceColumnSearch'), 'input'); true");
		await page.until("document.querySelector('#sourceColumnList .source-column-empty')?.textContent === 'No matching columns'", "the empty-search message");
		await page.eval("$('sourceColumnSearch').value = 'region'; fire($('sourceColumnSearch'), 'input'); true");
		await page.until("document.querySelectorAll('#sourceColumnList .source-column-option').length === 1 && $('sourceColumnsSummary').textContent === '8 of 8 selected'", "only the Region column listed, with the selection unchanged");
		await page.eval("$('sourceColumnSearch').value = ''; fire($('sourceColumnSearch'), 'input'); true");
		await page.until("document.querySelectorAll('#sourceColumnList .source-column-option').length === 8", "all columns listed again");

		// Deselect two columns, open the worksheet, and check the layout it builds.
		await page.eval(`${option("Restaurant")}.querySelector('input').click(); ${option("Labor %")}.querySelector('input').click(); true`);
		await page.until("$('sourceColumnsSummary').textContent === '6 of 8 selected'", "six columns selected");
		await page.eval("$('openWorksheetButton').click(); true");
		// The previous worksheet's grid stays on screen until the new one loads, so wait for the new layout.
		const expected = ["Order ID", "Business date", "Region", "Net sales", "Transactions", "Status"];
		await page.until(`$('sourceSetup').hidden && dataRows().length > 5 && JSON.stringify(${headers}) === ${JSON.stringify(JSON.stringify(expected))}`, "only the six selected columns, in order");
		assert((await page.eval("$('connectedTableName').value")) === "RESTAURANT_PERFORMANCE", `the connected table should be named after the source table, got ${JSON.stringify(await page.eval("$('connectedTableName').value"))}`);

		// The columns left out are hidden, not lost: the Columns panel lists all eight, two unchecked.
		await page.eval("$('columnsButton').click(); true");
		await page.until("!$('columnsPanel').hidden && document.querySelectorAll('#columnList .column-list-item').length === 8", "the columns panel");
		const unchecked = await page.eval("[...document.querySelectorAll('#columnList .column-list-item')].filter((item) => !item.querySelector('input[type=checkbox]').checked).map((item) => item.dataset.columnKey)");
		assert(JSON.stringify(unchecked) === JSON.stringify(["restaurant", "labor_pct"]), `the two deselected columns should be hidden, got ${unchecked}`);
		await page.eval("$('closeColumnsButton').click(); true");

		// A reload keeps the table and the layout.
		await page.reload();
		await page.eval(helpers);
		await page.until(`dataRows().length > 5 && JSON.stringify(${headers}) === ${JSON.stringify(JSON.stringify(expected))}`, "the column layout to survive a reload");

		// Clean up: delete this worksheet, leaving worksheet 1.
		await page.eval("$('deleteSheetButton').click(); true");
		await page.until("$('deleteWorksheetDialog').open", "the delete confirmation");
		await page.eval("$('confirmDeleteWorksheetButton').click(); true");
		await page.until("$('sheetTabs').children.length === 1 && dataRows().length > 5 && cellText(1, 3) === 'Edited'", "worksheet 1 with its data");
	});

	await step("asks to save changes before replacing work that is in no file", async () => {
		const pick = (text) => `(() => { const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(text)}], 'plan.gridline')); $('openWorkbookInput').files = dt.files; fire($('openWorkbookInput'), 'change'); return true; })()`;
		const workbook = await page.eval("(async () => (await import('/app/workbook-autosave.js')).workbookFileText())()");
		await page.eval("window.__beforeOpen = true; true");
		await page.eval(pick(workbook));
		await page.until("$('saveChangesDialog').open && /opening plan\\.gridline replaces them/.test($('saveChangesMessage').textContent)", "the Save changes question");
		await page.eval("$('saveChangesCancel').click(); true");
		await page.until("!$('saveChangesDialog').open", "the question to close");
		assert(await page.eval("window.__beforeOpen === true && cellText(1, 3) === 'Edited'"), "Cancel leaves the workbook in place");
		await page.eval("fileMenu('#newWorkbookButton'); true");
		await page.until("$('saveChangesDialog').open && /the new workbook replaces them/.test($('saveChangesMessage').textContent)", "the question before a new workbook");
		// Escape closes a modal dialog without a button; the page sees only the close.
		await page.eval("$('saveChangesDialog').close(); true");
		await page.until("!$('saveChangesDialog').open", "closing the question");
		assert(await page.eval("window.__beforeOpen === true && cellText(1, 3) === 'Edited'"), "closing the question leaves the workbook in place");
	});

	await step("saves the workbook to a file, then opens a file in its place", async () => {
		const saved = await page.eval(`(async () => {
			const blobs = []; const names = [];
			const originalCreate = URL.createObjectURL; const originalClick = HTMLAnchorElement.prototype.click;
			URL.createObjectURL = (blob) => { blobs.push(blob); return 'blob:smoke'; };
			HTMLAnchorElement.prototype.click = function () { names.push(this.download); };
			try { fileMenu('#saveWorkbookButton'); await wait(250); } finally { URL.createObjectURL = originalCreate; HTMLAnchorElement.prototype.click = originalClick; }
			return { name: names[0], text: blobs[0] ? await blobs[0].text() : null };
		})()`);
		assert(/\.gridline$/.test(saved.name || ""), `a .gridline file is offered: ${saved.name}`);
		const file = JSON.parse(saved.text);
		assert(file.format === "gridline-workbook" && file.workbook.worksheets.length >= 1, "the file holds the workbook");
		assert(saved.text.includes("Edited") && saved.text.includes("RESTAURANT_PERFORMANCE"), "the file holds the edited cells and the source");
		assert(!/password|privateKey|token/i.test(saved.text), "the file holds no credentials");
		// Once saved, or just opened from a file, the workbook is replaced without a question.
		const openFile = async (text, { answer } = {}) => {
			await page.eval(`(() => { window.__beforeOpen = true; const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(text)}], 'plan.gridline')); $('openWorkbookInput').files = dt.files; fire($('openWorkbookInput'), 'change'); return true; })()`);
			if (answer) {
				await page.until("$('saveChangesDialog').open", "the Save changes question");
				await page.eval(`$('${answer}').click(); true`);
			}
			await page.until("window.__beforeOpen === undefined && document.readyState === 'complete' && !!window.GridlineApi", "the page to reload with the opened workbook");
			await page.eval(helpers);
			await page.until("dataRows().length > 5", "rows from the opened workbook");
		};
		// A renamed copy replaces the workbook, and keeps the edits.
		file.workbook.worksheets[0].name = "From file";
		await openFile(JSON.stringify(file));
		await page.until("document.getElementById('sheetTabs').textContent.includes('From file') && cellText(1, 3) === 'Edited'", "the opened workbook's name and edits");
		// The table refreshed as it loaded, but nothing was changed: it is still the file's workbook.
		assert(await page.eval("(async () => !(await import('/app/workbook-autosave.js')).hasUnsavedWork())()"), "a workbook just opened from a file has no unsaved work after the reload");
		// A file that is not a workbook is refused and nothing changes.
		await page.eval("(() => { window.__beforeOpen = true; const dt = new DataTransfer(); dt.items.add(new File(['not a workbook'], 'bad.gridline')); $('openWorkbookInput').files = dt.files; fire($('openWorkbookInput'), 'change'); return true; })()");
		await page.until("$('toast').textContent.includes('not a Gridline workbook')", "the refusal");
		assert(await page.eval("window.__beforeOpen === true && document.getElementById('sheetTabs').textContent.includes('From file') && !$('saveChangesDialog').open"), "a refused file leaves the workbook in place, without a question");
		// After an edit, opening asks; Don't save goes ahead. This puts the original back.
		await page.eval(`(async () => {
			smokePick(6, 2); await wait(100);
			const bar = $('formulaValue'); bar.focus(); bar.value = 'Scratch';
			bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true;
		})()`);
		await page.until("cellText(6, 2) === 'Scratch'", "an edit after opening");
		file.workbook.worksheets[0].name = JSON.parse(saved.text).workbook.worksheets[0].name;
		await openFile(JSON.stringify(file), { answer: "saveChangesDiscard" });
		await page.until("!document.getElementById('sheetTabs').textContent.includes('From file') && cellText(6, 2) !== 'Scratch'", "the original workbook, without the discarded edit");
	});

	await step("keeps recent files and autosaves to the file chosen in the desktop window", async () => {
		const browserOnly = await page.eval("JSON.stringify({ recent: $('recentSection').hidden, reveal: $('showInFolderButton').hidden, status: $('autosaveState').hidden })");
		assert(browserOnly === JSON.stringify({ recent: true, reveal: true, status: true }), `the desktop-only file items are hidden in a browser: ${browserOnly}`);
		const result = await page.eval(`(async () => {
			const writes = [];
			window.go = { desktop: { DesktopFiles: {
				CurrentWorkbook: async () => ({ name: 'plan.gridline', path: 'C:/plans/plan.gridline' }),
				RecentWorkbooks: async () => [{ name: 'plan.gridline', path: 'C:/plans/plan.gridline' }, { name: 'older.gridline', path: 'C:/plans/older.gridline' }],
				AutosaveWorkbook: async (text) => { writes.push(text); return 'C:/plans/plan.gridline'; },
				ShowWorkbookInFolder: async () => { window.__revealed = true; },
				StartNewWorkbook: async () => { window.__unbound = true; },
			} } };
			const autosave = await import('/app/workbook-autosave.js');
			await autosave.registerAutosave(async () => true, () => {});
			const shown = { status: $('autosaveState').textContent, savedHidden: $('savedState').hidden };
			$('fileMenuButton').click();
			await wait(200);
			shown.open = $('fileMenu').open;
			shown.recent = [...document.querySelectorAll('#recentList .recent-item')].map((item) => item.textContent);
			shown.reveal = $('showInFolderButton').offsetParent !== null;
			fileMenu('#saveWorkbookButton');
			await wait(300);
			shown.closedAfterChoice = !$('fileMenu').open;
			shown.writes = writes.length;
			shown.hasWorkbook = writes[0]?.includes('RESTAURANT_PERFORMANCE') === true;
			// Ctrl+S saves the same way, from anywhere in the page.
			document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
			await wait(300);
			shown.shortcutWrites = writes.length;
			fileMenu('#showInFolderButton');
			await wait(100);
			shown.revealed = window.__revealed === true;
			// Without a file and with changes, New asks; cancelling keeps everything.
			autosave.noteBoundFile('');
			localStorage.setItem('snowflake-spreadsheet:workbook-v2:in-file', 'stale');
			fileMenu('#newWorkbookButton');
			await wait(200);
			shown.asked = $('saveChangesDialog').open;
			$('saveChangesCancel').click();
			await wait(100);
			shown.keptFile = window.__unbound !== true && !$('saveChangesDialog').open;
			return JSON.stringify(shown);
		})()`);
		const shown = JSON.parse(result);
		assert(shown.status === "Autosaving to plan.gridline" && shown.open && shown.reveal, `the desktop file items appear: ${result}`);
		assert(shown.savedHidden, "with a file chosen, the autosave status replaces the saved label");
		assert(shown.recent.join() === "plan.gridline,older.gridline", `the recent list: ${result}`);
		assert(shown.closedAfterChoice, "choosing an item closes the menu");
		assert(shown.writes === 1 && shown.hasWorkbook, "Save writes straight to the chosen file");
		assert(shown.shortcutWrites === 2, `Ctrl+S saves too: ${result}`);
		assert(shown.revealed, "Show in folder reaches the window");
		assert(shown.asked && shown.keptFile, `New asks about unsaved changes, and Cancel keeps the workbook: ${result}`);
		await page.eval("(async () => { delete window.go; $('recentSection').hidden = true; $('showInFolderButton').hidden = true; $('autosaveState').hidden = true; const autosave = await import('/app/workbook-autosave.js'); autosave.noteBoundFile(''); return true; })()");
	});

	await step("keeps workbooks larger than local storage allows", async () => {
		const result = await page.eval(`(async () => {
			const store = window.GridlineWorkbookStore;
			const large = "x".repeat(12 * 1024 * 1024);
			await store.setItem("smoke:large", large);
			const back = await store.getItem("smoke:large");
			await store.removeItem("smoke:large");
			return JSON.stringify({ indexed: await store.usesIndexedDB(), length: back?.length || 0 });
		})()`);
		const { indexed, length } = JSON.parse(result);
		assert(indexed, "the browser store is IndexedDB");
		assert(length === 12 * 1024 * 1024, `a 12 MB workbook is stored and read back: ${length}`);
	});

	await step("restores the workbook after a reload", async () => {
		const sources = await page.eval(`(async () => {
			const saved = JSON.parse((await GridlineWorkbookStore.getItem("snowflake-spreadsheet:workbook-v2")) || "null");
			return JSON.stringify((saved?.worksheets || []).flatMap((sheet) => (sheet.objects || []).filter((object) => object.type === "connectedTable").map((object) => object.source || "")));
		})()`);
		assert(!JSON.parse(sources).includes(""), `a saved worksheet lost its source before the reload: ${sources}`);
		await page.reload();
		await page.eval(helpers);
		await page.until("dataRows().length > 5", "rows after reload");
		await page.until("cellText(1, 3) === 'Edited' && cellText(4, 2) === 'A'", "edits and pasted values to persist");
		await page.until("document.querySelectorAll('#chartDock .chart-card').length === 1 || document.querySelectorAll('#chartDock .chart-card').length === 0", "the chart layer");
	});
	await step("a workbook whose tables are all pinned to one time opens as a frozen pack, and reading current data unpins it", async () => {
		const saved = await page.eval(`(async () => {
			const blobs = [];
			const originalCreate = URL.createObjectURL; const originalClick = HTMLAnchorElement.prototype.click;
			URL.createObjectURL = (blob) => { blobs.push(blob); return 'blob:smoke'; };
			HTMLAnchorElement.prototype.click = function () {};
			try { fileMenu('#saveWorkbookButton'); await wait(250); } finally { URL.createObjectURL = originalCreate; HTMLAnchorElement.prototype.click = originalClick; }
			return blobs[0] ? await blobs[0].text() : null;
		})()`);
		const file = JSON.parse(saved);
		assert(await page.eval("$('frozenBar').hidden"), "a workbook with live tables is not shown as frozen");
		const pinnedAt = new Date(Date.now() - 3_600_000).toISOString();
		for (const sheet of file.workbook.worksheets) for (const object of sheet.objects) if (object.type === "connectedTable" && object.source) object.asOf = pinnedAt;
		await page.eval(`(() => { window.__beforeOpen = true; const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(JSON.stringify(file))}], 'pack.gridline')); $('openWorkbookInput').files = dt.files; fire($('openWorkbookInput'), 'change'); return true; })()`);
		await page.until("window.__beforeOpen === undefined && document.readyState === 'complete' && !!window.GridlineApi", "the page to reload with the pack");
		await page.eval(helpers);
		await page.until("!$('frozenBar').hidden", "the frozen pack bar");
		const text = await page.eval("$('frozenBarText').textContent");
		assert(/^Frozen pack: .* reads? as it was at /.test(text), `the bar says what time the pack reads: ${text}`);
		assert(await page.eval("/limited time/.test($('frozenBar').textContent)"), "the bar warns that history is kept for a limited time");
		await page.eval("$('frozenReadCurrent').click(); true");
		await page.until("$('frozenBar').hidden", "the bar to go once current data is read");
		await page.until("dataRows().length > 5", "rows again once the pins are gone");
		// The demo data cannot be read as of an earlier time, so its refusal while the pack was open is expected.
		page.problems = page.problems.filter((problem) => !/query-sessions/.test(problem));
	});
}

runFeature(import.meta.url, { name, run });
