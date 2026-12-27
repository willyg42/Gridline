// Smoke test: menus, side panels and dialogs work with real key presses (Tab order,
// Enter, arrows, Escape) and give focus back to where the person was.
// Run on its own with: node scripts/smoke/keyboard-menus.mjs
import { assert, fresh, runFeature, step } from "./harness.mjs";

export const name = "keyboard-menus";

export async function run(page, baseUrl) {
	await fresh(page, baseUrl);
	const active = () => page.eval("document.activeElement?.id || document.activeElement?.tagName");

	await step("the File menu opens with Enter, moves with the arrows and gives focus back on Escape", async () => {
		await page.eval("$('fileMenuButton').focus(); true");
		await page.press("Enter");
		await page.until("$('fileMenu').open", "the File menu to open");
		assert(await active() === "newWorkbookButton", `Enter should move into the menu, on its first item, got ${await active()}`);
		await page.press("ArrowDown");
		assert(await active() === "openWorkbookButton", `ArrowDown should reach the next item, got ${await active()}`);
		await page.press("End");
		const last = await page.eval("(() => { const items = [...document.querySelectorAll('#fileMenuList [role=menuitem]:not(:disabled)')].filter((item) => item.offsetParent !== null); return items[items.length - 1] === document.activeElement; })()");
		assert(last, "End should move to the last item in the menu");
		await page.press("Home");
		assert(await active() === "newWorkbookButton", "Home should return to the first item");
		await page.press("Escape");
		assert(!(await page.eval("$('fileMenu').open")) && await active() === "fileMenuButton", `Escape should close the menu and focus File, got ${await active()}`);
	});

	await step("the Filter and Columns panels open from the keyboard and Escape returns to the button", async () => {
		for (const [button, panel] of [["filterButton", "filterPanel"], ["columnsButton", "columnsPanel"]]) {
			await page.eval(`$('${button}').focus(); true`);
			await page.press("Enter");
			await page.until(`!$('${panel}').hidden && $('${panel}').contains(document.activeElement)`, `${panel} to open with focus inside it`);
			await page.press("Escape");
			await page.until(`$('${panel}').hidden`, `${panel} to close`);
			assert(await active() === button, `Escape should return focus to ${button}, got ${await active()}`);
		}
	});

	await step("Escape from Filter or Columns run from the palette on a cell goes back to the cell", async () => {
		for (const [words, panel] of [["filter rows", "filterPanel"], ["columns: show", "columnsPanel"]]) {
			await page.eval("smokePick(2, 1); $('gridWrap').focus(); true");
			await page.eval("pressKey('P', { ctrlKey: true, shiftKey: true }); true");
			await page.until("$('commandPalette').open", "the palette");
			await page.eval(`$('commandSearch').value = '${words}'; fire($('commandSearch'), 'input'); true`);
			await page.press("Enter");
			await page.until(`!$('${panel}').hidden && $('${panel}').contains(document.activeElement)`, `${panel} to open`);
			await page.press("Escape");
			await page.until(`$('${panel}').hidden`, `${panel} to close`);
			assert(await active() === "gridWrap", `Escape should go back to the cell, got ${await active()}`);
		}
	});

	await step("F6 from the figures line goes to the toolbar, and Shift+F6 to the header", async () => {
		const within = (selector) => page.eval(`Boolean(document.activeElement.closest('${selector}'))`);
		await page.eval("$('metricsToggle').focus(); true");
		await page.press("F6");
		assert(await within(".toolbar"), `F6 reaches the toolbar, got ${await active()}`);
		await page.eval("$('metricsToggle').focus(); true");
		await page.press("F6", { shift: true });
		assert(await within(".topbar-actions"), `Shift+F6 reaches the header, got ${await active()}`);
	});

	await step("the connection dialog takes focus when opened and returns it on Escape", async () => {
		await page.eval("$('connectionButton').focus(); true");
		await page.press("Enter");
		await page.until("$('connectionDialog').open && $('connectionDialog').contains(document.activeElement)", "the dialog to open with focus inside");
		await page.press("Escape");
		await page.until("!$('connectionDialog').open", "the dialog to close");
		assert(await active() === "connectionButton", `focus should return to the button, got ${await active()}`);
	});

	await step("the cell menu opens with Shift+F10 and closes with Escape", async () => {
		await page.eval("smokePick(2, 1); $('gridWrap').focus(); true");
		await page.press("F10", { shift: true });
		await page.until("document.querySelector('.context-menu')", "the cell menu");
		assert(await page.eval("document.querySelector('.context-menu').contains(document.activeElement)"), "focus should move into the cell menu");
		await page.press("Escape");
		await page.until("!document.querySelector('.context-menu')", "the cell menu to close");
	});

	await step("letters typed in the cell menu move to the item they start, and Space among them never cuts the cell", async () => {
		await page.eval("smokePick(2, 4); $('gridWrap').focus(); true");
		const before = await page.eval("cellText(2, 4)");
		await page.press("F10", { shift: true });
		await page.until("document.querySelector('.context-menu')?.contains(document.activeElement)", "the cell menu");
		for (const key of "sort l") await page.press(key);
		assert(await page.eval("document.activeElement.textContent") === "Sort largest to smallest", `"sort l" should reach its item, got ${await page.eval("document.activeElement.textContent.slice(0, 60)")}`);
		await page.press("Escape");
		await page.until("!document.querySelector('.context-menu')", "the cell menu to close");
		assert(await page.eval("cellText(2, 4)") === before, "the cell is as it was");
	});

	await step("Tab takes a formula suggestion, Enter commits what was typed, and undo says where from any part of the page", async () => {
		await page.eval("smokePick(3, 5); $('gridWrap').focus(); true");
		const before = await page.eval("cellText(3, 5)");
		for (const key of "=SU") await page.press(key);
		await page.until("!$('cellFormulaAssistant').hidden", "the suggestions");
		await page.press("Tab");
		assert(/^=SUM/.test(await page.eval("(document.activeElement.value || $('formulaValue').value)")), "Tab inserts the first suggestion");
		await page.press("Escape");
		await page.press("Escape");
		await page.eval("smokePick(3, 5); $('gridWrap').focus(); true");
		for (const key of "12") await page.press(key);
		await page.press("Enter");
		await page.until("cellText(3, 5) !== " + JSON.stringify(before), "F4 to be typed over");
		await page.eval("smokePick(0, 0); $('commandPaletteButton').focus(); true");
		await page.press("z", { ctrl: true });
		await page.until("/ undone in F4$/.test($('toast').textContent) && $('cellReference').value === 'F4'", "undo from the header to say F4 and go there");
		assert(await page.eval("cellText(3, 5)") === before && await active() === "commandPaletteButton", "the value is back, and the keyboard is where it was");
	});

	await step("Escape from renaming goes back to its tab or the grid", async () => {
		await page.eval("$('renameSheetButton').focus(); true");
		await page.press("Enter");
		await page.until("document.activeElement === $('sheetNameInput')", "the sheet's name to edit");
		await page.press("Escape");
		await page.until("document.activeElement?.getAttribute('aria-selected') === 'true' && document.activeElement.classList.contains('sheet-tab')", "focus on the sheet's tab");
		await page.eval("$('connectedTableName').focus(); true");
		await page.press("Escape");
		assert(await active() === "gridWrap", `focus should go to the grid, got ${await active()}`);
	});

	await step("F6 reaches the table picker, and blank in the palette makes a blank sheet", async () => {
		await page.eval("$('addSheetButton').click(); true");
		await page.until("!$('sourceSetup').hidden", "the table picker");
		await page.eval("document.querySelector('.sheet-tab[aria-selected=true]').focus(); true");
		await page.press("F6", { shift: true });
		await page.until("document.activeElement === $('sourceSearchInput')", "Shift+F6 from the tabs to reach the picker's search");
		await page.press("P", { ctrl: true, shift: true });
		await page.until("$('commandPalette').open", "the palette");
		await page.eval("$('commandSearch').value = 'blank'; fire($('commandSearch'), 'input'); true");
		await page.until("document.querySelector('#commandList [aria-selected=true] .command-name')?.textContent === 'New blank sheet'", "New blank sheet first");
		await page.press("Enter");
		await page.until("$('sourceSetup').hidden && $('gridWrap').getClientRects().length", "the blank sheet");
	});

	await fresh(page, baseUrl);

	await step("every control is named, reachable by Tab and shows where focus is", async () => {
		const unnamed = await page.eval(`[...document.querySelectorAll('button, input, select, summary, [role=button]')].filter((e) => e.offsetParent !== null && !(e.getAttribute('aria-label') || e.title || (e.textContent || '').trim() || e.labels?.length || e.getAttribute('placeholder'))).map((e) => e.id || e.className || e.tagName)`);
		assert(unnamed.length === 0, `controls without a name: ${unnamed.join(", ")}`);
		// The grid's column-header buttons are reached from the cell (Ctrl+Space,
		// Shift+F10), as in a spreadsheet, not as dozens of Tab stops.
		const skipped = await page.eval(`[...document.querySelectorAll('button, input, select')].filter((e) => e.offsetParent !== null && e.tabIndex < 0 && !e.disabled && !e.closest('#gridHead')).map((e) => e.id || e.className)`);
		assert(skipped.length === 0, `visible controls outside the tab order: ${skipped.join(", ")}`);
		await page.eval("$('themeButton').focus(); true");
		await page.press("Tab");
		const ring = await page.eval("(() => { const style = getComputedStyle(document.activeElement); return { outline: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 1, shadow: style.boxShadow !== 'none' }; })()");
		assert(ring.outline || ring.shadow, "the focused control should show a focus ring");
	});

	await step("typing in the Go to box replaces the cell it starts with", async () => {
		await page.eval("smokePick(4, 2); $('gridWrap').focus(); pressKey('g', { ctrlKey: true }); true");
		await page.until("$('goToDialog').open && document.activeElement === $('goToInput')", "Go to to open with its box focused");
		assert(await page.eval("$('goToInput').value") === "C5", "the box should start with the selected cell");
		for (const key of ["B", "7"]) await page.press(key);
		assert(await page.eval("$('goToInput').value") === "B7", `typing should replace the starting cell, got ${await page.eval("$('goToInput').value")}`);
		await page.press("Enter");
		await page.until("!$('goToDialog').open && $('cellReference').value === 'B7'", "Enter to jump to B7");
	});

	await step("the command palette opens with Ctrl+Shift+P, finds a command by name and runs it with Enter", async () => {
		await page.eval("dataRows()[0].querySelector('td[data-column=\"0\"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); $('gridWrap').focus(); true");
		const before = await active();
		await page.press("P", { ctrl: true, shift: true });
		await page.until("$('commandPalette').open && document.activeElement === $('commandSearch')", "the palette with focus in its search box");
		await page.eval("$('commandSearch').value = 'summarise'; fire($('commandSearch'), 'input'); true");
		await page.until("document.querySelector('#commandList [aria-selected=true] .command-name')?.textContent === 'Pivot table'", "a synonym to find the pivot");
		await page.eval("$('commandSearch').value = 'filt'; fire($('commandSearch'), 'input'); true");
		await page.until("document.querySelector('#commandList [aria-selected=true] .command-name')?.textContent === 'Filter rows'", "Filter rows first");
		await page.press("Enter");
		await page.until("!$('commandPalette').open && !$('filterPanel').hidden", "Enter to run the command");
		await page.press("Escape");
		await page.until("$('filterPanel').hidden", "the filter panel to close");
		// Escape closes the palette and puts focus back.
		await page.eval(`document.getElementById(${JSON.stringify(before)})?.focus?.(); true`);
		await page.press("P", { ctrl: true, shift: true });
		await page.until("$('commandPalette').open", "the palette again");
		assert(await page.eval("document.querySelector('#commandList [aria-selected=true] .command-name')?.textContent") === "Filter rows", "a recent command is listed first");
		await page.press("Escape");
		await page.until("!$('commandPalette').open", "Escape to close the palette");
		assert(await active() === before, `focus should return to ${before}, got ${await active()}`);
	});

	await step("the palette lists an unavailable command with its reason, and the toolbar shows shortcuts", async () => {
		await page.eval("$('commandPaletteButton').click(); true");
		await page.until("$('commandPalette').open", "the palette from its button");
		await page.eval("$('commandSearch').value = 'previous page'; fire($('commandSearch'), 'input'); true");
		await page.until("document.querySelector('#commandList [aria-selected=true]')?.getAttribute('aria-disabled') === 'true' && /first page/.test(document.querySelector('#commandList [aria-selected=true] .command-reason')?.textContent || '')", "Previous page greyed out with its reason");
		await page.press("Enter");
		await page.until("!$('commandPalette').open && $('toast').textContent.includes('This is the first page')", "the reason instead of the command");
		assert(/Ctrl\+O|⌘O/.test(await page.eval("$('openWorkbookButton').title")), `Open shows its shortcut: ${await page.eval("$('openWorkbookButton').title")}`);
	});


	await step("Ctrl+arrows stop at a blank and, through Snowflake, run on to the table's last row; Ctrl+Space and Shift+Space select", async () => {
		const at = "$('cellReference').value";
		// Clear F4 so the column has a blank to stop at.
		await page.eval("smokePick(3, 5); $('gridWrap').focus(); true");
		await page.press("Delete");
		await page.until("cellText(3, 5) === ''", "F4 cleared");
		await page.eval("smokePick(0, 5); $('gridWrap').focus(); true");
		await page.press("ArrowDown", { ctrl: true });
		await page.until(`${at} === 'F3'`, "the last filled cell before the blank");
		await page.press("ArrowDown", { ctrl: true });
		await page.until(`${at} === 'F5'`, "over the blank to the next filled cell");
		// Past the loaded rows, Snowflake is asked where the run ends; no row count is needed first.
		const edgeRequests = "performance.getEntriesByType('resource').filter((entry) => entry.name.includes('/data-edge')).length";
		// The browser keeps 250 resource timings and then drops new ones, so
		// the count starts from an empty list.
		await page.eval("performance.clearResourceTimings(); true");
		const asked = await page.eval(edgeRequests);
		await page.press("ArrowDown", { ctrl: true });
		await page.until(`${at} === 'F1248395172'`, "on past the loaded rows to the last row of the table", 20000);
		await page.until(`${edgeRequests} === ${asked + 1}`, "the end found by asking the session");
		await page.press("ArrowUp", { ctrl: true });
		await page.until(`${at} === 'F1'`, "back to the first row", 20000);
		await page.until(`${edgeRequests} === ${asked + 2}`, "the start found the same way");
		await page.press(" ", { ctrl: true });
		await page.until("/^(Loaded rows only|All [0-9,]+ rows)/.test($('selectionSummary').textContent) && document.querySelector('#gridHead th[data-column=\"5\"]').classList.contains('header-selected')", "Ctrl+Space selects the column");
		await page.eval("smokePick(1, 2); $('gridWrap').focus(); true");
		await page.press(" ", { shift: true });
		await page.until("document.querySelector('#gridBody [data-row-header=\"1\"]').classList.contains('header-selected') && document.querySelectorAll('#gridHead th.header-selected').length === 8", "Shift+Space selects the row");
		// Put F4 back for the steps that follow.
		await page.eval("smokePick(3, 5); $('gridWrap').focus(); true");
		await page.press("Z", { ctrl: true });
		await page.until("cellText(3, 5) !== ''", "the cleared cell restored");
	});

	await step("Ctrl+Shift+Down selects on to the table's last row, and Snowflake totals the rows selected", async () => {
		const at = "$('cellReference').value";
		// Agree to read the whole table once, as its statistics ask.
		await page.eval("document.querySelector('#gridHead th[data-column-key=\"transactions\"] .column-select-handle').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); true");
		await page.until("!$('columnStatsButton').hidden", "the statistics button for the column");
		await page.eval("$('columnStatsButton').click(); true");
		await page.until("$('scanDialog').open || !$('columnStatsPanel').hidden", "the question, or the panel if already agreed");
		if (await page.eval("$('scanDialog').open")) await page.eval("$('scanDialogConfirm').click(); true");
		await page.until("!$('columnStatsPanel').hidden", "the statistics panel");
		await page.eval("$('closeColumnStatsButton').click(); true");
		await page.eval("smokePick(1, 5); $('gridWrap').focus(); true");
		await page.press("ArrowDown", { ctrl: true, shift: true });
		await page.until(`${at} === 'F2:F1248395172'`, "the selection from F2 to the last row", 20000);
		// Every Transactions value but the first row's 820, added up in Snowflake.
		await page.until("/^Rows 2–1,248,395,172/.test($('selectionSummary').textContent) && $('selectionSummary').textContent.includes('Count 1,248,395,171') && $('selectionSummary').textContent.includes('Sum 2,521,134,042,002')", "the rows selected totalled", 20000);
		await page.until("document.querySelectorAll('#gridBody td.range-selected').length > 1", "the loaded part painted");
		// Shift and an arrow move its far end, keeping where it started.
		await page.press("ArrowUp", { shift: true });
		await page.until(`${at} === 'F2:F1248395171'`, "one row shorter, from the same start");
		// Ctrl+Home goes back to the first row, an ordinary selection again.
		await page.press("Home", { ctrl: true });
		await page.until(`${at} === 'A1'`, "back at A1", 20000);
	});

	await step("Escape closes the pivot panel from its search box, back to the Pivot button, and Query history with the grid focused", async () => {
		const seen = await page.eval(`(async () => {
			const escape = (target) => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
			// From a data sheet the panel opens on a new pivot worksheet once its rows load.
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); await wait(50);
			$('pivotFieldSearch').focus(); escape($('pivotFieldSearch')); await wait(50);
			const pivot = { closed: $('pivotPanel').hidden, focus: document.activeElement.id };
			$('runHistoryButton').click(); await wait(200);
			$('gridWrap').focus(); escape($('gridWrap')); await wait(50);
			return { pivot, history: !$('runHistoryDialog').open };
		})()`);
		// From inside the pivot panel, back to the Pivot button that opened it.
		assert(seen.pivot.closed && seen.pivot.focus === "pivotButton" && seen.history, `Escape closes the panels: ${JSON.stringify(seen)}`);
	});
}

runFeature(import.meta.url, { name, run });
