// Smoke test: formula suggestions and calculated columns.
// Run on its own with: node scripts/smoke/formulas.mjs
import { assert, billReads, fresh, helpers, pivotUi, runFeature, step } from "./harness.mjs";

export const name = "formulas";

export async function run(page, baseUrl) {
	// Columns are drawn only as they scroll into view; a calculated column is
	// added at the right, beyond a narrow window's edge.
	const showCalculatedHeader = async () => {
		await page.eval("$('gridWrap').scrollLeft = $('gridWrap').scrollWidth; true");
		await page.until("document.querySelector('#gridHead [data-calculated-column-key]')", "the calculated column scrolled into view");
	};
	await fresh(page, baseUrl);

	await step("suggests functions and columns while typing a formula in the formula bar", async () => {
		await page.eval("smokePick(0, 4); true");
		const type = (text) => page.eval(`(async () => { const input = $('formulaValue'); input.focus(); input.value = ${JSON.stringify(text)}; input.setSelectionRange(input.value.length, input.value.length); fire(input, 'input'); await wait(80); return true; })()`);
		await type("=SU");
		await page.until("!$('cellFormulaAssistant').hidden && [...$('cellFormulaAssistant').querySelectorAll('.formula-suggestion strong')].some((item) => item.textContent.startsWith('SUM'))", "SUM to be suggested");
		// The cell formula bar does not offer source column names; only the calculated column dialog does.
		await type("=[");
		assert(await page.eval("$('cellFormulaAssistant').querySelectorAll('.formula-suggestion').length") === 0, "cell formulas offer no source columns");
		await type("=SUM(");
		await page.until("$('cellFormulaAssistant').querySelector('.formula-assistant-help')?.textContent.includes('SUM')", "help for the function being typed");
		await type("=SUM(A1:A2");
		await page.until("$('cellFormulaAssistant').querySelector('.formula-diagnostic.incomplete')", "an incomplete formula to be flagged");
		await type("=SUM(1,2)");
		await page.until("$('cellFormulaAssistant').querySelector('.formula-diagnostic.ready')", "a finished formula to be ready");
		await type("5 + 5");
		await page.until("$('cellFormulaAssistant').hidden", "the assistant to hide for a plain value");
		// Choosing a suggestion with the keyboard completes the function; Escape hides the list.
		await type("=SU");
		// Known quirk, not fixed by the refactor: after a render with no suggestions the selected
		// index stays at -1, so Tab does nothing until an arrow key moves the selection.
		await page.eval("pressKey('ArrowDown'); pressKey('Tab'); true");
		await page.until("/^=SU[A-Z]*[(]$/.test($('formulaValue').value)", "Tab to accept the suggestion");
		await type("=SU");
		await page.eval("pressKey('Escape'); true");
		await page.until("$('cellFormulaAssistant').hidden", "Escape to hide the suggestions");
		// Clicking a suggestion other than the first inserts that one.
		await type("=S");
		await page.until("$('cellFormulaAssistant').querySelectorAll('.formula-suggestion').length > 1", "several suggestions for S");
		const second = await page.eval("$('cellFormulaAssistant').querySelectorAll('.formula-suggestion strong')[1].textContent");
		await page.eval("$('cellFormulaAssistant').querySelectorAll('.formula-suggestion')[1].click(); true");
		await page.until(`$('formulaValue').value === ${JSON.stringify(`=${second}(`)}`, "the clicked suggestion to be inserted");
		await page.eval("$('formulaValue').value = ''; $('formulaValue').blur(); smokePick(0, 0); true");
	});

	await step("adds, edits, and deletes a calculated column", async () => {
		const open = () => page.eval("document.querySelector('.calculated-add-header button').click(); true");
		const fill = (name, formula) => page.eval(`(async () => {
			$('calculatedColumnName').value = ${JSON.stringify(name)};
			const input = $('calculatedColumnFormula'); input.focus(); input.value = ${JSON.stringify(formula)};
			input.setSelectionRange(input.value.length, input.value.length); fire(input, 'input'); await wait(80); return true;
		})()`);
		const hint = () => page.eval("({ text: $('calculatedColumnHint').textContent, error: $('calculatedColumnHint').classList.contains('error') })");
		await open();
		await page.until("$('calculatedColumnDialog').open && $('calculatedColumnDialogTitle').textContent === 'Add calculated column' && $('deleteCalculatedColumnButton').hidden", "the add dialog");
		// While typing, the assistant offers columns for [ and functions for =.
		await fill("Average ticket", "=[Net");
		await page.until("[...$('calculatedFormulaAssistant').querySelectorAll('.formula-suggestion strong')].some((item) => item.textContent.includes('Net sales'))", "source column suggestions");
		await page.eval("pressKey('Tab'); true");
		await page.until("$('calculatedColumnFormula').value.includes('[Net sales]')", "Tab to complete the column reference");
		// Accepting a suggestion re-checks the formula straight away.
		await page.until("/^Valid/.test($('calculatedColumnHint').textContent)", "the completed reference to validate");
		// Enter accepts too, instead of submitting the dialog.
		await fill("Average ticket", "=[Trans");
		await page.until("[...$('calculatedFormulaAssistant').querySelectorAll('.formula-suggestion strong')].some((item) => item.textContent.includes('Transactions'))", "column suggestions for Trans");
		await page.eval("pressKey('ArrowDown'); pressKey('Enter'); true"); // ArrowDown: see the known selection quirk above
		await page.until("$('calculatedColumnFormula').value.includes('[Transactions]') && $('calculatedColumnDialog').open", "Enter to complete the reference without submitting");
		// Until Type is set by hand it follows what the formula returns: text for a label.
		await fill("Average ticket", '=IF([Labor %] > 0.3, "Over 30%", "OK")');
		await page.until("$('calculatedColumnType').value === 'text'", "a label formula to be typed as Text");
		await fill("Average ticket", "=[Net sales] / [Transactions]");
		await page.until("$('calculatedColumnType').value === 'currency'", "money divided by a count to be typed as Currency, as its first column is");
		await fill("Average ticket", "=[Transactions] * 2");
		await page.until("$('calculatedColumnType').value === 'number'", "a number formula to be typed as Number");
		// An invalid formula is explained and cannot be saved.
		await fill("Average ticket", "=[Missing] + 1");
		assert((await hint()).error, "an unknown column is flagged");
		await page.eval("$('calculatedColumnForm').requestSubmit(); true");
		await page.until("$('calculatedColumnDialog').open && /Unknown column/.test($('calculatedColumnHint').textContent)", "the dialog to stay open with the error");
		assert(await page.eval("!document.querySelector('#gridHead [data-calculated-column-key]')"), "nothing was added");
		// A valid formula is accepted and the column appears with computed values.
		// Cells named by letter, as in a sheet, read each row's own columns.
		await fill("Average ticket", "=E2 / F2");
		await page.until("/^Each row reads its own Net sales \\(E\\), Transactions \\(F\\)/.test($('calculatedColumnHint').textContent) && !$('calculatedColumnHint').classList.contains('error')", "E2 and F2 to read the row's Net sales and Transactions");
		await page.eval("$('calculatedColumnType').value = 'currency'; $('calculatedColumnForm').requestSubmit(); true");
		await page.until("!$('calculatedColumnDialog').open && !!document.querySelector('#gridHead th [data-calculated-column-key]') && dataRows().length > 3", "the new column in the grid");
		const column = await page.eval("(() => { const key = document.querySelector('#gridHead [data-calculated-column-key]').dataset.calculatedColumnKey; const tds = [...document.querySelectorAll('#gridBody td[data-column-key=\"' + key + '\"]')].filter((td) => td.textContent.trim()); return { key, count: tds.length, first: tds[0]?.textContent }; })()");
		assert(column.count > 3 && Number(String(column.first).replace(/[^0-9.-]/g, "")) > 0, `every row shows the computed value: ${JSON.stringify(column)}`);
		assert(/Average ticket/.test(await page.eval("document.querySelector('#gridHead').textContent")), "the header shows the name");
		// Its header's menu filters it, as Snowflake works out the formula.
		await page.eval(`document.querySelector('#gridHead th[data-column-key="${column.key}"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 220 })); true`);
		await page.until("[...document.querySelectorAll('.context-menu [role=menuitem]')].some((item) => item.textContent === 'Filter this column…')", "Filter in the calculated column's menu");
		await page.eval("[...document.querySelectorAll('.context-menu [role=menuitem]')].find((item) => item.textContent === 'Filter this column…').click(); true");
		await page.until(`!$('filterPanel').hidden && $('filterColumn').value === ${JSON.stringify(column.key)}`, "the filter panel on the calculated column");
		await page.eval("$('closeFilterButton')?.click() ?? pressKey('Escape'); true");
		await page.until("$('filterPanel').hidden", "the filter panel to close");
		// A second column cannot reuse the name, in any letter case.
		await open();
		await page.until("$('calculatedColumnDialog').open", "the dialog to reopen");
		await fill("average TICKET", "=[Transactions] * 2");
		await page.eval("$('calculatedColumnForm').requestSubmit(); true");
		await page.until("!$('calculatedColumnNameError').hidden && /already exists/.test($('calculatedColumnNameError').textContent)", "the duplicate name to be refused, beside the name");
		// Escape does not throw a typed formula away on its own: the first one
		// says so, a second closes.
		await page.eval("$('calculatedColumnName').focus(); pressKey('Escape'); true");
		await page.until("$('calculatedColumnDialog').open && /Esc again/.test($('calculatedColumnHint').textContent)", "the first Escape to keep the typed formula");
		await page.eval("pressKey('Escape'); true");
		await page.until("!$('calculatedColumnDialog').open", "a second Escape to close the dialog");
		await open();
		await page.until("$('calculatedColumnDialog').open", "the dialog to reopen");
		await page.eval("pressKey('Escape'); true");
		await page.until("!$('calculatedColumnDialog').open", "Escape to close an untouched dialog at once");
		await open();
		await page.until("$('calculatedColumnDialog').open", "the dialog to reopen");
		await fill("Spare", "=[Transactions] * 3");
		await page.eval("$('cancelCalculatedColumnButton').click(); true");
		await page.until("!$('calculatedColumnDialog').open", "Cancel to close the dialog");
		// Editing reopens the saved definition; saving updates the column in place.
		await showCalculatedHeader();
		await page.eval("document.querySelector('#gridHead [data-calculated-column-key]').click(); true");
		await page.until("$('calculatedColumnDialog').open && $('calculatedColumnDialogTitle').textContent === 'Edit calculated column' && !$('deleteCalculatedColumnButton').hidden", "the edit dialog");
		const saved = await page.eval("({ name: $('calculatedColumnName').value, formula: $('calculatedColumnFormula').value, type: $('calculatedColumnType').value })");
		assert(saved.name === "Average ticket" && saved.formula === "=[Net sales] / [Transactions]" && saved.type === "currency",`editing shows the saved definition: ${JSON.stringify(saved)}`);
		await fill("Double transactions", "=[Transactions] * 2");
		await page.eval("$('calculatedColumnType').value = 'number'; $('calculatedColumnForm').requestSubmit(); true");
		await page.until("!$('calculatedColumnDialog').open && /Double transactions/.test($('gridHead').textContent) && !/Average ticket/.test($('gridHead').textContent) && document.querySelectorAll('#gridHead [data-calculated-column-key]').length === 1", "the column to be renamed in place");
		// The column can be hidden from the Columns panel like any other.
		assert(/Double transactions/.test(await page.eval("$('columnList').textContent || (($('columnsButton').click(), $('columnList').textContent))")), "the Columns panel lists the calculated column");
		await page.eval("if (!$('columnsPanel').hidden) $('closeColumnsButton').click(); true");
		// A calculated column is a pivot field like any other.
		await page.eval("$('pivotPanel').hidden && $('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden", "the pivot panel");
		assert((await page.eval("$('pivotFields').textContent")).includes("Double transactions") && (await page.eval("$('pivotFields').textContent")).includes("Region"), "calculated columns are offered as pivot fields");
		await page.eval("$('closePivotButton').click(); dropExtraSheets()");
		// Give the column an edited cell and a pin, so deleting has something to forget.
		const columnIndex = await page.eval("Number(document.querySelector('#gridBody td[data-column-key=\"' + document.querySelector('#gridHead [data-calculated-column-key]').dataset.calculatedColumnKey + '\"]').dataset.column)");
		await page.eval(`(async () => { smokePick(0, ${columnIndex}); await wait(50); const input = $('formulaValue'); input.focus(); input.value = '777'; fire(input, 'input'); pressKey('Enter'); await wait(100); return true; })()`);
		await page.until(`cellText(0, ${columnIndex}) === '777'`, "the edited calculated cell");
		await page.eval("(async () => { $('columnsButton').click(); await wait(100); [...$('columnList').querySelectorAll('.column-list-item')].find((item) => item.textContent.includes('Double transactions')).querySelector('.column-pin-button').click(); await wait(100); $('closeColumnsButton').click(); return true; })()");
		await page.until("document.querySelector('#gridHead [data-calculated-column-key]').closest('th').classList.contains('pinned-column')", "the calculated column to be pinned");
		// Deleting removes the column from the grid, the layout, and the saved workbook.
		await showCalculatedHeader();
		const deletedKey = await page.eval("document.querySelector('#gridHead [data-calculated-column-key]').dataset.calculatedColumnKey");
		await page.until(`GridlineWorkbookStore.getItem("snowflake-spreadsheet:workbook-v2").then((text) => (text || "").includes(${JSON.stringify(deletedKey)}))`, "the column to be saved in the workbook");
		await showCalculatedHeader();
		await page.eval("document.querySelector('#gridHead [data-calculated-column-key]').click(); true");
		await page.until("$('calculatedColumnDialog').open", "the dialog to open for deletion");
		await page.eval("$('deleteCalculatedColumnButton').click(); true");
		await page.until("!$('calculatedColumnDialog').open && !document.querySelector('#gridHead [data-calculated-column-key]') && !/Double transactions/.test($('gridHead').textContent) && dataRows().length > 3", "the column to be deleted");
		await page.until(`GridlineWorkbookStore.getItem("snowflake-spreadsheet:workbook-v2").then((text) => !(text || "").includes(${JSON.stringify(deletedKey)}))`, "no trace of the deleted column in the saved workbook");
		// Adding a column with the same name starts fresh: no old edits, no old pin.
		await open();
		await page.until("$('calculatedColumnDialog').open", "the dialog to reopen");
		await fill("Double transactions", "=[Transactions] * 2");
		await page.eval("$('calculatedColumnForm').requestSubmit(); true");
		await page.until("!$('calculatedColumnDialog').open && !!document.querySelector('#gridHead [data-calculated-column-key]') && dataRows().length > 3", "the column to be added again");
		const fresh = await page.eval("(() => { const key = document.querySelector('#gridHead [data-calculated-column-key]').dataset.calculatedColumnKey; const first = document.querySelector('#gridBody td[data-column-key=\"' + key + '\"][data-row=\"0\"]'); return { pinned: document.querySelector('#gridHead [data-calculated-column-key]').closest('th').classList.contains('pinned-column'), text: first?.textContent }; })()");
		assert(!fresh.pinned && fresh.text !== "777" && Number(String(fresh.text).replace(/[^0-9.-]/g, "")) > 0, `a re-added column has no old edits or pin: ${JSON.stringify(fresh)}`);
		await showCalculatedHeader();
		await page.eval("document.querySelector('#gridHead [data-calculated-column-key]').click(); true");
		await page.until("$('calculatedColumnDialog').open", "the dialog to open for the final deletion");
		await page.eval("$('deleteCalculatedColumnButton').click(); true");
		await page.until("!$('calculatedColumnDialog').open && !document.querySelector('#gridHead [data-calculated-column-key]') && dataRows().length > 3", "the column to be deleted again");
		await page.eval("(async () => { $('columnsButton').click(); await wait(100); return true; })()");
		assert(!/Double transactions/.test(await page.eval("$('columnList').textContent")), "the layout forgets the deleted column");
		await page.eval("$('closeColumnsButton').click(); true");
	});

	// typeFormula selects a loaded cell and types text into the formula bar.
	const typeFormula = (row, column, text) => page.eval(`(async () => { smokePick(${row}, ${column}); await wait(50); const input = $('formulaValue'); input.focus(); input.value = ${JSON.stringify(text)}; input.setSelectionRange(input.value.length, input.value.length); fire(input, 'input'); await wait(50); return true; })()`);

	await step("references in a formula being typed take a colour each, matched on their columns and cells", async () => {
		await typeFormula(1, 7, "=SUM(E2:E5)/F3");
		await page.until("document.querySelectorAll('.formula-highlight .formula-ref').length === 2", "two tinted references in the formula bar");
		const colours = await page.eval(`(() => {
			const ref = (element) => element ? getComputedStyle(element).getPropertyValue('--ref').trim() : null;
			const marks = [...document.querySelectorAll('.formula-highlight .formula-ref')];
			return {
				marks: marks.map((mark) => [mark.textContent, ref(mark)]),
				e: ref(document.querySelector('#gridHead th[data-column="4"].ref-highlight')),
				f: ref(document.querySelector('#gridHead th[data-column="5"].ref-highlight')),
				cell: ref(document.querySelector('#gridBody td[data-row="2"][data-column="5"].ref-highlight')),
			};
		})()`);
		assert(colours.marks[0][0] === "E2:E5" && colours.marks[1][0] === "F3", `the marks cover the references: ${JSON.stringify(colours)}`);
		assert(colours.marks[0][1] && colours.marks[0][1] !== colours.marks[1][1], `each reference has its own colour: ${JSON.stringify(colours)}`);
		assert(colours.e === colours.marks[0][1] && colours.f === colours.marks[1][1], `the headings match the references: ${JSON.stringify(colours)}`);
		assert(colours.cell === colours.marks[1][1], `the cell F3 matches its reference: ${JSON.stringify(colours)}`);
		// The first Escape closes the function list, the second gives the edit up.
		await page.eval("pressKey('Escape'); pressKey('Escape'); true");
		await page.until("!document.querySelector('.ref-highlight') && document.querySelector('.formula-highlight')?.hidden !== false", "the colours to clear when editing stops");
	});

	await step("a mistyped function is refused with a suggestion, and the typed formula stays to be fixed", async () => {
		await typeFormula(1, 7, "=SUMM(E2:E4)");
		await page.eval("pressKey('Enter'); true");
		await page.until("$('toast').textContent.includes('Did you mean SUM?')", "the suggestion");
		assert(await page.eval("$('formulaValue').value === '=SUMM(E2:E4)' && document.activeElement === $('formulaValue')"), "the typed formula stays in the focused formula bar");
		assert(await page.eval("$('formulaValue').selectionStart") === 1, "the caret sits where the problem starts");
		await page.eval("pressKey('Escape'); pressKey('Escape'); true");
		await page.until("$('formulaValue').value !== '=SUMM(E2:E4)'", "Escape to give the edit up");
	});

	await step("a sum of currency in a text cell reads as currency, and a count as a number", async () => {
		await typeFormula(1, 2, "=SUM(E2:E3)");
		await page.eval("pressKey('Enter'); true");
		await page.until("/^\\$[\\d,]+\\.\\d\\d$/.test(cellText(1, 2) || '')", "the sum in currency in the Region column");
		await typeFormula(2, 2, "=COUNT(E2:E3)");
		await page.eval("pressKey('Enter'); true");
		await page.until("cellText(2, 2) === '2'", "the count as a plain number");
		for (const row of [1, 2]) {
			await page.eval(`smokePick(${row}, 2); true`);
			await page.eval("pressKey('Delete'); true");
		}
		await page.until("!/^\\$/.test(cellText(1, 2) || '') && cellText(2, 2) !== '2'", "the cells cleared");
	});

	await step("error cells carry a corner mark, and selecting one explains it in the formula bar", async () => {
		// Each case is a row index, the formula, the error and its explanation. Row index 7 is H8,
		// so =H8 there refers to itself.
		const cases = [
			[1, "=1/0", "#DIV/0!", /divides by zero/],
			[2, '=VALUE("x")', "#VALUE!", /wrong kind/],
			[3, '=DATEDIF("2026-02-01", "2026-01-01", "D")', "#NUM!", /cannot use/],
			[4, "=A99999999", "#REF!", /not loaded/],
			[7, "=H8", "#CYCLE!", /circular reference/],
		];
		for (const [row, formula, code] of cases) {
			await typeFormula(row, 7, formula);
			await page.eval("pressKey('Enter'); true");
			await page.until(`cellText(${row}, 7)?.startsWith(${JSON.stringify(code)})`, `${code} in its cell`);
		}
		for (const [row, , code, explanation] of cases) {
			await page.eval(`smokePick(${row}, 7); true`);
			await page.until(`!$('formulaError').hidden && $('formulaError').textContent.startsWith(${JSON.stringify(code)})`, `the formula bar to explain ${code}`);
			const seen = await page.eval(`({ marked: document.querySelector('#gridBody td[data-row="${row}"][data-column="7"]').classList.contains('error-value'), text: $('formulaError').textContent })`);
			assert(seen.marked && explanation.test(seen.text), `${code} is marked and explained: ${JSON.stringify(seen)}`);
		}
		await page.eval("smokePick(0, 7); true");
		await page.until("$('formulaError').hidden", "no explanation on an ordinary cell");
		// Put the cells back.
		for (let row = 1; row <= 8; row += 1) await page.eval(`(async () => { smokePick(${row}, 7); await wait(30); $('gridWrap').focus(); pressKey('Delete'); await wait(30); return true; })()`);
		await page.until("![1, 2, 3, 4, 5, 6, 7, 8].some((row) => cellText(row, 7)?.startsWith('#'))", "the error cells to be cleared");
	});


	await step("calculated column settings sit beside the grid and colour the columns they use", async () => {
		await page.eval("(async () => { const add = [...document.querySelectorAll('#gridHead button')].find((b) => b.getAttribute('aria-label') === 'Add calculated column'); add.focus(); add.click(); await wait(100); return true; })()");
		assert(await page.eval("(() => { const grid = $('connectedTableFrame').getBoundingClientRect(); const panel = $('calculatedColumnDialog').getBoundingClientRect(); return grid.width > 300 && panel.width > 250 && panel.left >= grid.right && panel.right <= innerWidth && Math.abs(panel.top - grid.top) < 2; })()"), "the settings do not cover the grid");
		await page.eval("(async () => { const input = $('calculatedColumnFormula'); input.focus(); input.value = '=[Net sales] / [Transactions]'; fire(input, 'input'); await wait(100); return true; })()");
		const colours = await page.eval("({ marks: [...document.querySelectorAll('.calculated-formula-field .formula-ref')].map((mark) => getComputedStyle(mark).getPropertyValue('--ref').trim()), heads: [4, 5].map((column) => { const head = document.querySelector(`#gridHead th[data-column=\"${column}\"].ref-highlight`); return head && getComputedStyle(head).getPropertyValue('--ref').trim(); }) })");
		assert(colours.marks.length === 2 && colours.marks[0] !== colours.marks[1] && colours.marks.join() === colours.heads.join(), `the columns carry their references' colours: ${JSON.stringify(colours)}`);
		// The grid is still usable, and the settings stay as they were.
		await page.eval("smokePick(2, 1); true");
		assert(await page.eval("$('calculatedColumnDialog').open && $('cellReference').value === 'B3' && $('calculatedColumnFormula').value.includes('Net sales')"), "cells can be selected while the settings are open");
		await page.eval("$('calculatedColumnName').focus(); true");
		await page.press("Escape");
		await page.until("$('calculatedColumnDialog').open && /Esc again/.test($('calculatedColumnHint').textContent)", "the first Escape to keep what was typed");
		await page.press("Escape");
		await page.until("!$('calculatedColumnDialog').open && !document.querySelector('.ref-highlight') && !document.body.classList.contains('panel-docked')", "a second Escape to close them and give the grid its room back");
		assert(await page.eval("document.activeElement !== document.body"), "focus lands on a control");
	});

	await step("as-of opens under its button and row comparison docks beside the grid", async () => {
		// The demo has no history to read, so its buttons are shown for this check.
		await page.eval("$('asOfButton').hidden = false; $('asOfButton').focus(); $('asOfButton').click(); true");
		assert(await page.eval("(() => { const button = $('asOfButton').getBoundingClientRect(); const box = $('asOfDialog').getBoundingClientRect(); return $('asOfDialog').open && !document.querySelector('dialog:modal') && box.top >= button.bottom && box.top - button.bottom < 20 && box.right <= innerWidth; })()"), "the as-of choice is anchored to its button");
		await page.press("Escape");
		await page.until("!$('asOfDialog').open && document.activeElement === $('asOfButton')", "Escape to return to the button");
		await page.eval("$('asOfButton').hidden = true; $('changeNoticeRows').click(); true");
		assert(await page.eval("$('rowDiffDialog').open && (() => { const grid = $('connectedTableFrame').getBoundingClientRect(); const panel = $('rowDiffDialog').getBoundingClientRect(); return grid.width > 300 && panel.width > 250 && panel.left >= grid.right && panel.right <= innerWidth && Math.abs(panel.top - grid.top) < 2; })()"), "the comparison does not cover the grid");
		// Opening another panel closes it.
		await page.eval("$('columnsButton').click(); true");
		await page.until("!$('rowDiffDialog').open && !$('columnsPanel').hidden", "one panel at a time");
		await page.eval("$('closeColumnsButton').click(); true");
	});

	await step("whole-column formulas such as =SUM(F:F), =COUNTIF(C:C, \"West\"), COUNTIFS and XLOOKUP cover every row of the table", async () => {
		await billReads(page);
		await typeFormula(2, 1, "=SUM(F:F)");
		await page.eval("pressKey('Enter'); true");
		// The demo has over a billion rows: the formula asks before reading them
		// all, and never quietly adds up only the loaded rows.
		await page.until("$('scanDialog').open", "the question before reading the whole table");
		assert(await page.eval("cellText(2, 1)") === "Loading…", "the cell waits behind the question");
		const asked = await page.eval("({ text: $('scanDialogText').textContent + ' ' + $('scanDialogDetailsText').textContent, all: $('scanDialogAll').checked })");
		assert(/uses warehouse credits/.test(asked.text) && asked.all === false, `the question says what the read costs, and asks only for this read: ${JSON.stringify(asked)}`);
		await page.eval("$('scanDialog').querySelector('button[value=cancel]').click(); true");
		await page.until("cellText(2, 1) === '#BLOCKED!'", "a declined read to say so in the cell");
		assert(/press F2 then Enter/.test(await page.eval("cell(2, 1).title")), "the cell says how to be asked again");
		// Typing it in again asks again.
		await typeFormula(2, 1, "=SUM(F:F)");
		await page.eval("pressKey('Enter'); true");
		await page.until("$('scanDialog').open", "the question again");
		await page.eval("$('scanDialogConfirm').click(); true");
		// Every row of Transactions, worked out on the server: 1,248,395,172 rows.
		await page.until("cellText(2, 1).replace(/,/g, '') === '2521134042822'", "the sum over every row", 20000);
		// COUNTIF and SUMIF over whole columns count and add up the matching rows
		// of the whole table: regions take turns, so exactly a sixth are West.
		assert(/Continue covers whole-column formulas on this table until this tab is closed/.test(asked.text), `the question says what Continue covers: ${asked.text}`);
		// Past the moment of agreeing, a later read is pointed out.
		await page.eval("new Promise((resolve) => setTimeout(() => resolve(true), 2200))");
		await page.eval("window.__toasts = []; new MutationObserver(() => window.__toasts.push($('toast').textContent)).observe($('toast'), { childList: true, characterData: true, subtree: true }); true");
		await typeFormula(3, 1, '=COUNTIF(C:C, "West")');
		await page.eval("pressKey('Enter'); true");
		// Agreed once, a whole-table formula runs without asking, and says it does.
		await page.until("window.__toasts.some((text) => /over the whole table, as agreed for this tab/.test(text))", "a note that the agreed read runs", 20000);
		assert(!(await page.eval("$('scanDialog').open")), "an agreed read does not ask again");
		await page.until("cellText(3, 1).replace(/,/g, '') === '208065862'", "every West row counted", 20000);
		await typeFormula(4, 1, '=SUMIF(C:C, "West", F:F) / COUNTIF(C:C, "West")');
		await page.eval("pressKey('Enter'); true");
		await page.until("/^2,?0[0-9]{2}(\\.[0-9]+)?$/.test(cellText(4, 1))", "the average West transactions, about 2,000", 20000);
		// COUNTIFS keeps the rows that meet every condition: West rows are all
		// Strong in the demo, and none are Watch.
		await typeFormula(5, 1, '=COUNTIFS(C:C, "West", H:H, "Strong")');
		await page.eval("pressKey('Enter'); true");
		await page.until("cellText(5, 1).replace(/,/g, '') === '208065862'", "every West and Strong row counted", 20000);
		await typeFormula(6, 1, '=SUMIFS(F:F, C:C, "West", H:H, "Watch")');
		await page.eval("pressKey('Enter'); true");
		await page.until("cellText(6, 1) === '0'", "no West row is Watch", 20000);
		// XLOOKUP and VLOOKUP over whole columns find a row far beyond the
		// loaded ones: order ORD-1000000000 is the billionth row.
		await typeFormula(7, 1, '=XLOOKUP("ORD-1000000000", A:A, D:D)');
		await page.eval("pressKey('Enter'); true");
		await page.until("cellText(7, 1) === 'R7964'", "the billionth order's restaurant", 20000);
		await typeFormula(8, 1, '=VLOOKUP("ORD-9999999999", A:H, 4, FALSE)');
		await page.eval("pressKey('Enter'); true");
		await page.until("cellText(8, 1) === '#N/A'", "no such order", 20000);
		// MAXIFS and MINIFS over whole columns: the busiest and quietest West
		// rows, among every West row of the table.
		await typeFormula(9, 1, '=MAXIFS(F:F, C:C, "West") & "/" & MINIFS(F:F, C:C, "West")');
		await page.eval("pressKey('Enter'); true");
		await page.until("cellText(9, 1).replace(/,/g, '') === '3219/825'", "the largest and smallest West transactions", 20000);
		// INDEX with MATCH is the same lookup, and the regions are six.
		await typeFormula(10, 1, '=INDEX(D:D, MATCH("ORD-1000000000", A:A, 0)) & "/" & COUNTUNIQUE(C:C) & "/" & COUNTA(UNIQUE(C:C))');
		await page.eval("pressKey('Enter'); true");
		await page.until("cellText(10, 1) === 'R7964/6/6'", "the restaurant by INDEX and MATCH, and the six regions", 20000);
		for (const row of [7, 8, 9, 10]) await page.eval(`(async () => { smokePick(${row}, 1); await wait(50); pressKey('Delete'); return true; })()`);
		for (const row of [2, 3, 4, 5, 6]) await page.eval(`(async () => { smokePick(${row}, 1); await wait(50); pressKey('Delete'); return true; })()`);
		await page.until("cellText(2, 1) !== '2521134042822' && !/208,?065,?862/.test(cellText(3, 1)) && !/208,?065,?862/.test(cellText(5, 1))", "the cells cleared");
	});

	await step("a name typed into the name box names the selection, formulas use it, and the Name Manager renames and deletes it", async () => {
		const at = "$('cellReference').value";
		// nameBox types into the name box and presses Enter, as a person would.
		const nameBox = (text) => page.eval(`(async () => { const box = $('cellReference'); box.focus(); box.value = ${JSON.stringify(text)}; box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(100); return true; })()`);
		await nameBox("F2:F4");
		await page.until(`${at} === 'F2:F4'`, "F2:F4 selected");
		await nameBox("Txn");
		await page.until(`${at} === 'Txn' && $('toast').textContent.includes('Named F2:F4')`, "the name shown for the selection");
		const three = await page.eval("[1, 2, 3].reduce((total, row) => total + Number(cellText(row, 5).replace(/,/g, '')), 0)");
		await typeFormula(2, 1, "=SUM(Txn)");
		await page.eval("pressKey('Enter'); true");
		await page.until(`cellText(2, 1).replace(/,/g, '') === '${three}'`, "the three named cells added up");
		// A name for a selection that runs to the last row is totalled in Snowflake.
		await page.eval("smokePick(1, 5); $('gridWrap').focus(); true");
		await page.press("ArrowDown", { ctrl: true, shift: true });
		await page.until(`${at} === 'F2:F1248395172'`, "F2 to the last row selected", 20000);
		await nameBox("AllButFirst");
		await page.until(`${at} === 'AllButFirst'`, "the long selection named");
		await page.press("Home", { ctrl: true });
		await page.until(`${at} === 'A1'`, "back at the top", 20000);
		await typeFormula(3, 1, "=SUM(AllButFirst)");
		await page.eval("pressKey('Enter'); true");
		await page.until("cellText(3, 1).replace(/,/g, '') === '2521134042002'", "every Transactions value but the first row's", 20000);
		// The name box goes to a name, and lists the names.
		await nameBox("txn");
		await page.until(`${at} === 'Txn' && document.querySelectorAll('#gridBody td.range-selected').length === 3`, "back to the three named cells");
		assert((await page.eval("[...$('definedNameOptions').options].map((option) => option.value).join()")) === "AllButFirst,Txn", "both names listed under the name box");
		// The Name Manager renames Txn, and the formula follows; deleting it leaves #NAME?.
		await page.press("F3", { ctrl: true });
		await page.until("$('nameManagerDialog').open && $('nameManagerRows').textContent.includes('$F$2:$F$1248395172')", "the Name Manager listing both names");
		await page.eval("[...document.querySelectorAll('.name-manager-pick')].find((button) => button.textContent === 'Txn').click(); $('nameManagerName').value = 'Sample'; $('nameManagerSaveButton').click(); true");
		await page.until("$('nameManagerRows').textContent.includes('Sample') && !$('nameManagerRows').textContent.includes('Txn')", "Txn renamed Sample");
		await page.eval("smokePick(2, 1); true");
		await page.until(`$('formulaValue').value === '=SUM(Sample)' && cellText(2, 1).replace(/,/g, '') === '${three}'`, "the formula renamed with it, still adding up");
		await page.eval("[...document.querySelectorAll('.name-manager-pick')].find((button) => button.textContent === 'Sample').click(); $('nameManagerDeleteButton').click(); true");
		await page.until("cellText(2, 1) === '#NAME?'", "a deleted name's formula shows #NAME?");
		await page.eval("[...document.querySelectorAll('.name-manager-pick')].find((button) => button.textContent === 'AllButFirst').click(); $('nameManagerDeleteButton').click(); $('nameManagerCloseButton').click(); true");
		await page.until("!$('nameManagerDialog').open && !$('definedNameOptions').options.length", "no names left");
		for (const row of [2, 3]) await page.eval(`(async () => { smokePick(${row}, 1); await wait(50); pressKey('Delete'); return true; })()`);
		await page.until("cellText(2, 1) !== '#NAME?' && cellText(3, 1) !== '#NAME?'", "the cells cleared");
	});

	await step("Text to columns splits Order ID at the hyphen into two calculated columns, and undo takes both away", async () => {
		const columns = await page.eval("document.querySelectorAll('#gridHead th[data-column]').length");
		await page.eval("document.querySelector('#gridHead th[data-column-key=\"order_id\"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 220 })); true");
		await page.until("[...document.querySelectorAll('.context-menu [role=menuitem]')].some((item) => item.textContent === 'Text to columns…')", "Text to columns in the column menu");
		await page.eval("[...document.querySelectorAll('.context-menu [role=menuitem]')].find((item) => item.textContent === 'Text to columns…').click(); true");
		await page.until("$('splitDialog').open && $('splitSeparator').value === 'hyphen' && $('splitCount').value === '2'", "the dialog, with the hyphen and two columns chosen from the loaded rows");
		await page.until("$('splitPreview').textContent.includes('Order ID 1') && $('splitPreview').textContent.includes('0000000001')", "a preview of the split");
		await page.eval("$('splitSaveButton').click(); true");
		await page.until(`!$('splitDialog').open && document.querySelectorAll('#gridHead th[data-column]').length === ${columns + 2}`, "two new columns", 20000);
		await page.until("(() => { const at = [...document.querySelectorAll('#gridHead th[data-column]')].map((cell) => cell.textContent); const first = at.findIndex((text) => text.includes('Order ID 1')); const second = at.findIndex((text) => text.includes('Order ID 2')); return first >= 0 && second >= 0 && cellText(0, first) === 'ORD' && cellText(0, second) === '0000000001'; })()", "ORD and the number in the new columns");
		await page.eval("$('gridWrap').focus(); true");
		await page.press("Z", { ctrl: true });
		await page.until(`document.querySelectorAll('#gridHead th[data-column]').length === ${columns}`, "both columns gone with one undo", 20000);
	});

	await step("formulas follow their columns when a column is hidden before them, and keep working while theirs is hidden", async () => {
		// menu opens a column's menu and picks an item, as a right-click would.
		const menu = async (key, label) => {
			await page.eval(`document.querySelector('#gridHead th[data-column-key="${key}"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 220 })); true`);
			await page.until(`[...document.querySelectorAll('.context-menu [role=menuitem]')].some((item) => item.textContent === ${JSON.stringify(label)})`, `${label} in the menu`);
			await page.eval(`[...document.querySelectorAll('.context-menu [role=menuitem]')].find((item) => item.textContent === ${JSON.stringify(label)}).click(); true`);
		};
		const formulaAt = (row, column) => page.eval(`(async () => { smokePick(${row}, ${column}); await wait(50); return $('formulaValue').value; })()`);
		// Transactions is F; the formulas sit in Net sales (E).
		const transactions = await page.eval("cellText(0, 5)");
		const three = await page.eval("[0, 1, 2].reduce((total, row) => total + Number(cellText(row, 5).replace(/,/g, '')), 0)");
		await typeFormula(4, 4, "=F1*2");
		await page.eval("pressKey('Enter'); true");
		await typeFormula(5, 4, "=SUM(F1:F3)");
		await page.eval("pressKey('Enter'); true");
		const twice = String(Number(transactions.replace(/,/g, "")) * 2);
		await page.until(`cellText(4, 4).replace(/[$,]/g, '').replace(/\\.00$/, '') === '${twice}' && cellText(5, 4).replace(/[$,]/g, '').replace(/\\.00$/, '') === '${three}'`, "the two formulas worked out");
		// Hiding Order ID moves every column one letter to the left.
		await menu("order_id", "Hide column");
		await page.until("!document.querySelector('#gridHead th[data-column-key=\"order_id\"]')", "Order ID hidden", 20000);
		assert((await formulaAt(4, 3)) === "=E1*2", `the cell reference followed Transactions to E: ${await formulaAt(4, 3)}`);
		assert((await formulaAt(5, 3)) === "=SUM(E1:E3)", `the range followed it too: ${await formulaAt(5, 3)}`);
		await page.until(`cellText(4, 3).replace(/[$,]/g, '').replace(/\\.00$/, '') === '${twice}' && cellText(5, 3).replace(/[$,]/g, '').replace(/\\.00$/, '') === '${three}'`, "the same answers");
		// Hiding Transactions itself only moves its letter past the last column.
		await menu("transactions", "Hide column");
		await page.until("!document.querySelector('#gridHead th[data-column-key=\"transactions\"]')", "Transactions hidden", 20000);
		await page.until(`cellText(4, 3).replace(/[$,]/g, '').replace(/\\.00$/, '') === '${twice}' && cellText(5, 3).replace(/[$,]/g, '').replace(/\\.00$/, '') === '${three}'`, "the same answers while Transactions is hidden", 20000);
		assert((await formulaAt(4, 3)) === "=G1*2", `the hidden column took the letter after the last: ${await formulaAt(4, 3)}`);
		await page.eval("$('gridWrap').focus(); true");
		await page.press("Z", { ctrl: true });
		await page.until(`cellText(4, 3).replace(/[$,]/g, '').replace(/\\.00$/, '') === '${twice}'`, "back when it is shown again", 20000);
		await page.press("Z", { ctrl: true });
		await page.until("document.querySelector('#gridHead th[data-column-key=\"order_id\"]')", "Order ID shown again", 20000);
		assert((await formulaAt(4, 4)) === "=F1*2", `the letters back as typed: ${await formulaAt(4, 4)}`);
		for (const row of [4, 5]) await page.eval(`(async () => { smokePick(${row}, 4); await wait(50); pressKey('Delete'); return true; })()`);
		await page.until("!/^=/.test($('formulaValue').value)", "the cells cleared");
	});

	await step("LET names a value in a cell formula and in a calculated column", async () => {
		const number = (text) => Number(String(text).replace(/[$,]/g, ""));
		// Transactions is F; the formula sits in Net sales (E).
		const transactions = number(await page.eval("cellText(0, 5)"));
		await typeFormula(6, 4, "=LET(t, F1, half, t/2, t + half)");
		await page.eval("pressKey('Enter'); true");
		await page.until(`Math.abs(Number(cellText(6, 4).replace(/[$,]/g, '')) - ${transactions * 1.5}) < 0.01`, "the cell to show 1.5 times F1");
		await page.eval(`(async () => { smokePick(6, 4); await wait(50); pressKey('Delete'); return true; })()`);
		// A calculated column names the net sales and transactions once each.
		const columns = await page.eval("document.querySelectorAll('#gridHead th[data-column]').length");
		await page.eval("document.querySelector('.calculated-add-header button').click(); true");
		await page.until("$('calculatedColumnDialog').open", "the add dialog");
		await page.eval(`(async () => {
			$('calculatedColumnName').value = 'Ticket';
			const input = $('calculatedColumnFormula'); input.focus(); input.value = '=LET(net, [Net sales], txn, [Transactions], IF(txn > 0, net / txn, 0))';
			input.setSelectionRange(input.value.length, input.value.length); fire(input, 'input'); await wait(80); return true;
		})()`);
		await page.until("/^Valid/.test($('calculatedColumnHint').textContent)", "the LET formula to validate");
		await page.eval("$('calculatedColumnType').value = 'number'; $('calculatedColumnForm').requestSubmit(); true");
		await page.until(`!$('calculatedColumnDialog').open && document.querySelectorAll('#gridHead th[data-column]').length === ${columns + 1}`, "the new column");
		const check = await page.eval(`(() => {
			// Row 13, which no other step types into.
			const column = document.querySelectorAll('#gridHead th[data-column]').length - 1;
			return { ticket: cellText(12, column), net: cellText(12, 4), txn: cellText(12, 5) };
		})()`);
		const want = number(check.net) / number(check.txn);
		assert(Math.abs(number(check.ticket) - want) < 0.01, `the column is net sales over transactions: ${JSON.stringify(check)}`);
		// A name the formula never gave a value is explained.
		await showCalculatedHeader();
		await page.eval("document.querySelector('#gridHead [data-calculated-column-key]').click(); true");
		await page.until("$('calculatedColumnDialog').open", "the edit dialog");
		await page.eval(`(async () => { const input = $('calculatedColumnFormula'); input.value = '=LET(net, [Net sales], net / txn)'; fire(input, 'input'); await wait(80); return true; })()`);
		await page.eval("$('calculatedColumnForm').requestSubmit(); true");
		await page.until("$('calculatedColumnDialog').open && $('calculatedColumnHint').classList.contains('error')", "an unknown name to be refused");
		await page.eval("$('cancelCalculatedColumnButton').click(); true");
		await page.until("!$('calculatedColumnDialog').open", "the dialog closed");
		await page.eval("$('gridWrap').focus(); true");
		await page.press("Z", { ctrl: true });
		await page.until(`document.querySelectorAll('#gridHead th[data-column]').length === ${columns}`, "undo to remove the column", 20000);
	});

	await step("Go To Special selects the errors, and Ctrl+Enter, undo and Delete act on just those cells", async () => {
		// Two errors in Net sales (E), rows 21 and 25, which no other step uses.
		for (const row of [20, 24]) {
			await typeFormula(row, 4, "=1/0");
			await page.eval("pressKey('Enter'); true");
		}
		await page.until("cellText(20, 4) === '#DIV/0!' && cellText(24, 4) === '#DIV/0!'", "the two errors");
		await page.eval("smokePick(0, 0); $('gridWrap').focus(); true");
		await page.press("G", { ctrl: true });
		await page.until("$('goToDialog').open", "Go To");
		await page.eval("$('goToSpecialButton').click(); true");
		await page.until("$('goToSpecialDialog').open && !$('goToDialog').open", "Go To Special in place of Go To");
		await page.eval("document.querySelector('#goToSpecialKinds input[value=errors]').click(); $('goToSpecialForm').requestSubmit(); true");
		await page.until("!$('goToSpecialDialog').open", "the dialog to close");
		const selected = () => page.eval("[...document.querySelectorAll('#gridBody td.range-selected')].map((td) => td.dataset.row + ':' + td.dataset.column).join(' ')");
		// Earlier steps may have left other errors on screen; these two are among them and nothing else is.
		const picked = await selected();
		assert(picked.includes("20:4") && picked.includes("24:4") && !picked.includes("21:4"), `the error cells only: ${picked}`);
		assert(/separate cells/.test(await page.eval("$('selectionSummary').textContent")), "the summary says separate cells");
		assert(/Selected \d+ errors? in the loaded rows/.test(await page.eval("$('toast').textContent")), "the toast says what was selected");
		// Copy needs one block. (A real Ctrl+C does not return in the test browser.)
		await page.eval("(() => { const data = new DataTransfer(); cell(20, 4).dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true })); return true; })()");
		await page.until("/one block of cells/.test($('toast').textContent)", "copy to explain it needs one block");
		// Typing then Ctrl+Enter puts 0 into every error cell at once.
		await page.eval("(() => { const input = $('formulaValue'); input.focus(); input.value = '0'; fire(input, 'input'); return true; })()");
		await page.press("Enter", { ctrl: true });
		await page.until("[20, 24].every((row) => /^\\$?0(\\.00)?$/.test(cellText(row, 4)))", "both errors replaced by 0");
		assert((await selected()) === picked, "the same cells stay selected");
		await page.eval("$('gridWrap').focus(); true");
		await page.press("Z", { ctrl: true });
		await page.until("cellText(20, 4) === '#DIV/0!' && cellText(24, 4) === '#DIV/0!'", "one undo to bring both back");
		// Delete clears just the selected cells; the cell between them is untouched.
		const between = await page.eval("cellText(22, 4)");
		await page.eval("$('gridWrap').focus(); smokePick(20, 4); $('gridWrap').focus(); true");
		await page.press("G", { ctrl: true });
		await page.eval("$('goToSpecialButton').click(); true");
		await page.eval("document.querySelector('#goToSpecialKinds input[value=formulas]').click(); $('goToSpecialForm').requestSubmit(); true");
		await page.until("!$('goToSpecialDialog').open", "formulas selected");
		await page.press("Delete");
		await page.until("cellText(20, 4) === '' && cellText(24, 4) === ''", "Delete to clear the formulas");
		assert((await page.eval("cellText(22, 4)")) === between, "the cell between them keeps its value");
	});

	await step("Ctrl+[ selects what a formula reads, and Trace dependents outlines the formulas reading a cell", async () => {
		// H26 adds E26 and E27, which no other step changes.
		await typeFormula(25, 7, "=E26+E27");
		await page.eval("pressKey('Enter'); true");
		await page.until("cell(25, 7).classList.contains('formula-cell')", "the formula in H26");
		await page.eval("smokePick(25, 7); $('gridWrap').focus(); pressKey('[', { ctrlKey: true }); true");
		const picked = "[...document.querySelectorAll('#gridBody td.range-selected')].map((td) => td.dataset.row + ':' + td.dataset.column).sort().join(' ')";
		await page.until(`${picked} === '25:4 26:4'`, "E26 and E27 selected");
		await page.until("/reads 2 cells/.test($('toast').textContent)", "the count of cells read");
		await page.eval("(async () => { smokePick(26, 4); (await import('/app/trace.js')).showTrace('dependents'); return true; })()");
		await page.until("cell(25, 7).classList.contains('trace-dependent') && cell(26, 4).classList.contains('trace-source')", "H26 outlined as reading E27");
		await page.eval("$('gridWrap').focus(); pressKey('Escape'); true");
		await page.until("!document.querySelector('#gridBody td.trace-dependent, #gridBody td.trace-source')", "Escape to remove the trace");
	});

	await step("the everyday functions work together in a cell formula", async () => {
		// H28 is used by no other step.
		await typeFormula(27, 7, '=TEXTJOIN("-", TRUE, PROPER("north west"), MID("xyz", 2, 1), "", CHOOSE(2, "p", "q"), ROUNDUP(1.21, 1), INT(-1.5), MEDIAN(1, 9, 5), NETWORKDAYS("2026-12-21", "2026-12-27"), ISNUMBER("5"))');
		await page.eval("pressKey('Enter'); true");
		await page.until("cell(27, 7).firstChild?.textContent === 'North West-y-q-1.3--2-5-5-false'", "the joined result");
		await typeFormula(27, 7, "=DAYS(TODAY(), TODAY())");
		await page.eval("pressKey('Enter'); true");
		await page.until("cell(27, 7).firstChild?.textContent === '0'", "TODAY in a formula");
	});

	await step("text patterns and a part of a split text work in a cell and a calculated column", async () => {
		await typeFormula(27, 7, '=TEXTJOIN("|", TRUE, REGEXEXTRACT("US_Search_2026", "_([0-9]+)"), REGEXREPLACE("a1b22", "[0-9]+", "#"), REGEXMATCH("Brand", "^b"), INDEX(TEXTSPLIT("US_Search_2026", "_"), 2))');
		await page.eval("pressKey('Enter'); true");
		await page.until("/^2026\\|a#b#\\|false\\|Search$/i.test(cell(27, 7).firstChild?.textContent)", "the joined pieces");
		// A pattern made to take forever elsewhere answers at once.
		await typeFormula(27, 7, `=REGEXMATCH("${"a".repeat(60)}!", "^(a+)+$")`);
		await page.eval("pressKey('Enter'); true");
		await page.until("/^false$/i.test(cell(27, 7).firstChild?.textContent)", "an answer to a nested repeat");
		for (const [label, formula] of [["Status part", '=INDEX(TEXTSPLIT([Status], " "), 2)'], ["Order digits", '=REGEXEXTRACT([Order ID], "([0-9]+)$")']]) {
			await page.eval("document.querySelector('.calculated-add-header button').click(); true");
			await page.until("$('calculatedColumnFormula').offsetParent", "the calculated column settings");
			await page.eval(`(() => { $('calculatedColumnName').value = ${JSON.stringify(label)}; fire($('calculatedColumnName'), 'input'); $('calculatedColumnFormula').value = ${JSON.stringify(formula)}; fire($('calculatedColumnFormula'), 'input'); $('calculatedColumnFormula').form.requestSubmit(); return true; })()`);
			await page.until(`(async () => { const { state } = await import('/app/state.js'); const key = state.page.columns.find((column) => column.label === ${JSON.stringify(label)})?.key; return key && state.page.rows.some((row) => row[key]); })()`, `values in ${label}`);
		}
		const rows = await page.eval("(async () => { const { state } = await import('/app/state.js'); const key = (label) => state.page.columns.find((column) => column.label === label).key; return state.page.rows.slice(0, 5).map((row) => [row.status, row[key('Status part')], row.order_id, row[key('Order digits')]]); })()");
		assert(rows.every(([status, part, order, digits]) => (part || "") === (status.split(" ")[1] || "") && digits === order.replace(/^\D+/, "")), `the parts of each row: ${JSON.stringify(rows)}`);
	});

	await step("fills a new column from one typed example, in the warehouse", async () => {
		await page.eval(`(async () => {
			const { state } = await import('/app/state.js');
			const at = (key) => state.page.columns.findIndex((column) => column.key === key);
			state.selection = { mode: 'cells', anchorRow: 0, focusRow: 0, anchorColumn: at('region'), focusColumn: at('restaurant') };
			$('gridWrap').focus();
			pressKey('e', { ctrlKey: true });
			return true;
		})()`);
		await page.until("$('fillExampleDialog').open && document.activeElement?.closest('#fillExamplePreview')", "Ctrl+E to open Fill from examples with the first box focused");
		const example = await page.eval("(() => { const row = $('fillExamplePreview').querySelector('tbody tr'); return row.cells[0].textContent.slice(0, 3).toUpperCase() + '-' + row.cells[1].textContent.slice(-4); })()");
		await page.eval(`(() => { const input = $('fillExamplePreview').querySelector('tbody input'); input.value = ${JSON.stringify(example)}; input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
		await page.until("/^Formula =/.test($('fillExampleHint').textContent)", "a formula found from one example");
		const suggested = await page.eval("(() => { const row = $('fillExamplePreview').querySelectorAll('tbody tr')[1]; return [row.cells[0].textContent, row.cells[1].textContent, row.querySelector('input').placeholder]; })()");
		assert(suggested[2] === suggested[0].slice(0, 3).toUpperCase() + '-' + suggested[1].slice(-4), `the second row should be suggested from its own values, got ${suggested.join(' / ')}`);
		await page.eval("$('fillExampleName').value = 'Region code'; $('fillExampleSaveButton').click(); true");
		await page.until("!$('fillExampleDialog').open && [...document.querySelectorAll('#gridHead th')].some((th) => /Region code/.test(th.textContent))", "the new calculated column");
		await page.until(`(async () => { const { state } = await import('/app/state.js'); const key = state.page.columns.find((column) => column.label === 'Region code')?.key; return [...document.querySelectorAll('#gridBody td[data-column-key="' + key + '"]')].some((td) => td.textContent === ${JSON.stringify(example)}); })()`, "the warehouse to fill the example's row the same way");
	});

	await step("reads a cell and a range of another worksheet's table, follows its sort, and comes back after a reload", async () => {
		await fresh(page, baseUrl);
		await page.eval("$('addSheetButton').click(); true");
		await page.until("!$('sourceSetup').hidden && !$('blankSheetButton').hidden", "the new worksheet's picker");
		await page.eval("$('blankSheetButton').click(); true");
		await page.until("$('sourceSetup').hidden && document.activeElement === $('gridWrap')", "the blank sheet open, ready to type into");
		const type = (row, input) => page.eval(`(async () => { smokePick(${row}, 0); await wait(80); const bar = $('formulaValue'); bar.focus(); bar.value = ${JSON.stringify(input)}; bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(80); return true; })()`);
		const shown = (row) => `document.querySelector('td[data-row="${row}"][data-column="0"]')?.textContent`;
		const open = (label) => page.eval(`[...$('sheetTabs').querySelectorAll('button')].find((button) => button.textContent.trim().startsWith(${JSON.stringify(label)})).click(); true`);
		await type(0, "='Worksheet 1'!A3");
		await type(1, "=SUM('Worksheet 1'!E1:E3)");
		await type(2, "='Worksheet 1'!A1500");
		await type(3, "=SUM('Worksheet 1'!Z:Z)");
		await page.until(`/^ORD-/.test(${shown(0)}) && /^\\$[\\d,.]+$/.test(${shown(1)}) && /^ORD-/.test(${shown(2)})`, "the values of Worksheet 1");
		const why = await page.eval("document.querySelector('td[data-row=\"3\"][data-column=\"0\"]').title");
		assert(/Worksheet 1, which has no column Z: its last column is [A-Z] \(/.test(why), `the missing column and the last one named: ${why}`);
		await type(4, "=SUM('Worksheet 1'![Net sales])");
		const refused = await page.eval("document.body.innerText");
		assert(refused.includes("for Net sales write 'Worksheet 1'!E:E"), "a column named in brackets answered with its letter");
		await page.eval("$('formulaValue').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true");
		await open("Worksheet 1");
		await page.until("/Net sales/.test($('gridHead').textContent)", "Worksheet 1");
		await page.eval("(async () => { const { state } = await import('/app/state.js'); const { actions } = await import('/app/actions.js'); state.sort = 'order_id'; state.direction = state.direction === 'desc' ? 'asc' : 'desc'; actions.resetPaging('sorting'); return true; })()");
		const before = await page.until("(async () => { const { state } = await import('/app/state.js'); await wait(300); return !state.loading && state.page?.rows[2]?.order_id; })()", "Worksheet 1 in its new order");
		await open("Worksheet 2");
		await page.until(`${shown(0)} === ${JSON.stringify(before)}`, "the cell to follow the new order");
		await page.eval("(async () => { await (await import('/app/workbook-persistence.js')).workbookWritten(); return true; })()");
		await page.reload();
		await page.eval(helpers);
		await page.until(`${shown(0)} === ${JSON.stringify(before)}`, "the value again after a reload, its worksheet not opened");
	});

	await step("a filter changes nothing read from another sheet; on its own sheet a total offers every row and goes back", async () => {
		await fresh(page, baseUrl);
		await page.eval("(async () => { const { state } = await import('/app/state.js'); const { actions } = await import('/app/actions.js'); state.filters = [{ column: 'region', operator: 'equals', value: 'West' }]; actions.resetPaging('filtering'); return true; })()");
		await page.until("(async () => { const { state } = await import('/app/state.js'); await wait(300); return !state.loading && dataRows().length > 5 && dataRows().every((row) => row.cells[3].textContent === 'West'); })()", "only the West rows");
		await page.eval("$('addSheetButton').click(); true");
		await page.until("!$('sourceSetup').hidden && !$('blankSheetButton').hidden", "the new worksheet's picker");
		await page.eval("$('blankSheetButton').click(); true");
		await page.until("$('sourceSetup').hidden && document.activeElement === $('gridWrap')", "the blank sheet");
		await typeFormula(0, 0, "=COUNTA('Worksheet 1'!C:C)");
		await page.eval("pressKey('Enter'); true");
		await page.until("cellText(0, 0).replace(/,/g, '') === '1248395172'", "every row from another sheet, whatever that sheet's filter", 20000);
		await page.eval("[...$('sheetTabs').querySelectorAll('button')].find((button) => button.textContent.trim().startsWith('Worksheet 1')).click(); true");
		await page.until("/Net sales/.test($('gridHead').textContent) && dataRows().length > 5", "Worksheet 1, still filtered");
		await typeFormula(0, 0, "=COUNTA(C:C)");
		await page.eval("pressKey('Enter'); true");
		await page.until("cellText(0, 0).replace(/,/g, '') === '208065862'", "the West rows on the filtered sheet itself", 20000);
		await page.eval("smokePick(0, 0); true");
		await page.until("/^Use every row/.test($('formulaError').textContent)", "every row offered beside the formula bar");
		await page.eval("$('formulaError').querySelector('[data-every-row]').click(); true");
		await page.until("cellText(0, 0).replace(/,/g, '') === '1248395172'", "every row of the table", 20000);
		assert(await page.eval("$('formulaValue').value") === "=ALLROWS(COUNTA(C:C))", "the formula says that it covers every row");
		await page.until("/Every row of this sheet, whatever its filters|Every row of Worksheet 1, whatever its filters/.test($('formulaError').textContent)", "the formula bar to say so");
		await page.eval("$('formulaError').querySelector('[data-every-row]').click(); true");
		await page.until("cellText(0, 0).replace(/,/g, '') === '208065862' && $('formulaValue').value === '=COUNTA(C:C)'", "the filter followed again", 20000);
	});

	await step("Escape in the grid stops the formulas being worked out, and Go on asks again", async () => {
		await fresh(page, baseUrl);
		await page.eval("$('addSheetButton').click(); true");
		await page.until("!$('sourceSetup').hidden && !$('blankSheetButton').hidden", "the new worksheet's picker");
		await page.eval("$('blankSheetButton').click(); true");
		await page.until("$('sourceSetup').hidden && document.activeElement === $('gridWrap')", "the blank sheet");
		// Totals hang until they are cancelled.
		await page.eval(`(() => {
			window.__realFetch = window.fetch;
			window.__asked = 0;
			window.fetch = (url, init) => {
				if (!String(url).endsWith("/totals")) return window.__realFetch(url, init);
				window.__asked += 1;
				return new Promise((resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
			};
			return true;
		})()`);
		await typeFormula(0, 0, "=SUM('Worksheet 1'!E:E)");
		await page.eval("pressKey('Enter'); true");
		await page.until("/Working out formulas/.test($('loadingLabel').textContent) && !$('loadingState').classList.contains('quiet') && !$('loadingState').classList.contains('hidden') && !$('loadingCancel').hidden", "the status with its Cancel", 8000);
		assert(await page.eval("window.__asked === 1 && !$('gridWrap').parentElement.classList.contains('is-loading')"), "the grid stays usable meanwhile");
		await page.eval("$('gridWrap').focus(); pressKey('Escape'); true");
		await page.until("cellText(0, 0) === '#STOPPED!' && $('loadingState').classList.contains('hidden')", "the cell to say it was stopped");
		await page.eval("window.fetch = window.__realFetch; smokePick(0, 0); true");
		await page.until("$('formulaError').querySelector('[data-go-on]')", "Go on beside the formula bar");
		await page.eval("$('formulaError').querySelector('[data-go-on]').click(); true");
		await page.until("/^\\$?[\\d,.]+$/.test(cellText(0, 0))", "the total", 20000);
	});

	// Real presses, moves and typing, so the browser's own focus rules apply.
	const placeOf = (selector) => page.eval(`(() => { const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; })()`);
	const mouse = (type, at, more = {}) => page.send("Input.dispatchMouseEvent", { type, ...at, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: type === "mouseMoved" ? 0 : 1, ...more });
	// The mouse comes over the rows below: the help under the formula bar gives way to it.
	const comeOver = async () => {
		for (const x of [600, 640]) await mouse("mouseMoved", { x, y: 600 }, { button: "none", buttons: 0 });
	};
	const click = async (selector, modifiers = 0, clickCount = 1) => {
		const at = await placeOf(selector);
		await comeOver();
		await mouse("mouseMoved", at, { button: "none", buttons: 0, modifiers });
		await mouse("mousePressed", at, { modifiers, clickCount });
		await mouse("mouseReleased", at, { modifiers, clickCount });
	};
	const drag = async (from, to) => {
		await comeOver();
		await mouse("mousePressed", await placeOf(from));
		await mouse("mouseMoved", await placeOf(to));
		await mouse("mouseReleased", await placeOf(to));
	};
	const [ctrl, shift] = [2, 8];
	const type = async (text) => {
		for (const key of text) {
			await page.send("Input.dispatchKeyEvent", { type: "keyDown", key, text: key });
			await page.send("Input.dispatchKeyEvent", { type: "keyUp", key });
		}
	};
	const at = (row, column) => `#gridBody td[data-row="${row}"][data-column="${column}"]`;
	const heading = (column) => `#gridHead th[data-column="${column}"] .column-label`;
	const tabOf = async (name) => `#sheetTabs button:nth-child(${1 + await page.eval(`[...$('sheetTabs').children].findIndex((tab) => tab.textContent === ${JSON.stringify(name)})`)})`;
	const bar = async (text, what) => {
		await page.until(`$('formulaValue').value === ${JSON.stringify(text)}`, `${what}: ${text}`);
		assert(await page.eval("document.activeElement === $('formulaValue')"), `the keyboard stays in the formula bar: ${what}`);
	};
	const pointed = () => page.eval("[...document.querySelectorAll('#gridBody td.point-cell')].map((td) => String.fromCharCode(65 + Number(td.dataset.column)) + (Number(td.dataset.row) + 1)).join(' ')");

	await step("points at cells with the mouse while a formula is typed", async () => {
		await fresh(page, baseUrl);
		await click(at(11, 3));
		await type("=E1+");
		await click(at(4, 5));
		await bar("=E1+F5", "a click writes the cell");
		assert(await pointed() === "F5", "the cell pointed at is outlined");
		assert(await page.eval(`$('cellReference').value === 'D12' && document.querySelector('${at(11, 3)}').classList.contains('active-cell') && /dash|gradient/.test(getComputedStyle(document.querySelector('${at(4, 5)}')).backgroundImage)`), "the selection stays, and the outline is dashed");
		await page.until("[...document.querySelectorAll('[aria-live]')].some((live) => /Pointing at F5/.test(live.textContent))", "a screen reader to hear it");
		await click(at(5, 4), 0, 2);
		await bar("=E1+E6", "another click, even a double one, replaces it");
		await page.press("F4");
		await bar("=E1+$E$6", "F4 fixes it");
		await type("*");
		assert(await pointed() === "", "an operator accepts it");
		await click(at(1, 5));
		await page.press("Enter");
		await page.until(`$('cellReference').value === 'D13' && cellText(11, 3) !== '' && !/^R/.test(cellText(11, 3))`, "Enter to store it and move down");
		// A drag and Shift make a range, Ctrl adds a reference and a heading gives its column.
		await type("=SUM(");
		await drag(at(1, 4), at(3, 5));
		await bar("=SUM(E2:F4", "a drag");
		assert(await pointed() === "E2 F2 E3 F3 E4 F4", "the whole range is outlined");
		await click(at(5, 5), shift);
		await bar("=SUM(E2:F6", "Shift+click stretches it");
		await click(at(8, 4), ctrl);
		await bar("=SUM(E2:F6,E9", "Ctrl+click adds another");
		await click('[data-row-header="2"]');
		await bar("=SUM(E2:F6,E9", "a row's number writes nothing");
		await page.until("/whole row/.test($('toast').textContent)", "why a row cannot be read");
		await click(heading(4));
		await bar("=SUM(E2:F6,E:E", "a heading gives its column");
		await page.press("Escape");
		await page.until("document.activeElement === $('gridWrap') && /^R/.test($('formulaValue').value) && !document.querySelector('.point-cell')", "Escape to cancel all of it");
	});

	await step("a click where no reference can go finishes the formula, or keeps one that is wrong", async () => {
		await type("=E1+1");
		await click(at(14, 2));
		await page.until("$('cellReference').value === 'C15' && !/^R/.test(cellText(12, 3))", "the formula stored and the pressed cell selected");
		await type("Seen");
		await click(at(15, 2));
		await page.until("$('cellReference').value === 'C16' && cellText(14, 2) === 'Seen'", "text typed in a cell stored by a click too");
		await click(at(14, 2));
		await page.press("Delete");
		await type("=E1+F1)");
		await click(at(6, 6));
		await bar("=E1+F1)", "a wrong formula is kept");
		await page.until("$('formulaValue').getAttribute('aria-invalid') === 'true' && /Unexpected/.test($('toast').textContent)", "what is wrong");
		assert(await page.eval("$('cellReference').value") === "C15", "the selection stays with it");
		await page.press("Escape");
	});

	await step("points at frozen columns and at cells scrolled to", async () => {
		await page.eval("$('freezeFirstColumnButton').click(); true");
		await page.until(`document.querySelector('${at(3, 0)}')?.classList.contains('pinned-column')`, "a frozen column");
		await click(at(7, 3));
		await type("=SUM(");
		await click(at(3, 0));
		await bar("=SUM(A4", "a frozen cell");
		await click(at(2, 4));
		await page.eval("$('gridWrap').scrollTop = 28 * 120; true");
		await page.until(`document.querySelector('${at(125, 4)}')`, "rows further down");
		await click(at(125, 4), shift);
		await bar("=SUM(E3:E126", "Shift+click from a cell out of view");
		await page.press("Enter");
		await page.until("$('cellReference').value === 'D9'", "the formula stored where it was begun");
		assert(await page.until("cellText(7, 3)", "its value") !== "R1260", "the total is shown");
	});

	await step("points at another worksheet's cells from its tab, and comes back", async () => {
		await page.eval("$('addSheetButton').click(); true");
		await page.until("!$('sourceSetup').hidden && !$('blankSheetButton').hidden", "the new worksheet's picker");
		await page.eval("$('blankSheetButton').click(); true");
		await page.until("$('sourceSetup').hidden && document.activeElement === $('gridWrap')", "a blank sheet");
		const shows = (name) => page.until(`document.querySelector('#sheetTabs .active').textContent === '${name}' && document.querySelectorAll('#gridBody td[data-row]').length > 9`, `${name} shown`);
		await click(at(2, 1));
		await type("=SUM(");
		await click(await tabOf("Worksheet 1"));
		await shows("Worksheet 1");
		await page.until("/Net sales/.test($('gridHead').textContent)", "its columns");
		await bar("=SUM(", "the formula goes along");
		await page.eval("$('gridWrap').scrollTop = 0; true");
		await page.until(`document.querySelector('${at(0, 4)}')`, "its first rows");
		await drag(at(0, 4), at(2, 4));
		await bar("=SUM('Worksheet 1'!E1:E3", "its cells, by its name");
		assert(await page.eval("$('cellReference').value") === "B3", "the name box shows the formula's own cell");
		await page.press("Enter");
		await shows("Worksheet 2");
		await page.until("/^\\$[\\d,.]+$/.test(cellText(2, 1)) && $('cellReference').value === 'B4'", "Enter to go back and store it");
		await type("=1+");
		await click(await tabOf("Worksheet 1"));
		await shows("Worksheet 1");
		await click(at(1, 4));
		await page.press("Escape");
		await shows("Worksheet 2");
		assert(await page.eval("$('formulaValue').value === '' && $('cellReference').value === 'B4' && cellText(3, 1) === ''"), "Escape goes back and leaves the cell empty");
		// A pivot's cells have the addresses its name box shows.
		await click(await tabOf("Worksheet 1"));
		await shows("Worksheet 1");
		await page.eval("$('pivotButton').click(); true");
		await page.until("$('sheetTabs').children.length === 3 && !$('pivotPanel').hidden && $('pivotFields').querySelectorAll('.pivot-field').length > 3", "the pivot panel");
		await page.eval(`(async () => {
			await wait(200);
			${pivotUi.field("Region", "Row")};
			const sales = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Net sales').querySelector('input');
			if (!sales.checked) sales.click();
			await wait(50); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && document.querySelectorAll('#gridBody td.pivot-value').length >= 6", "a pivot");
		const pivot = await page.eval("({ name: document.querySelector('#sheetTabs .active').textContent, row: $('gridHead').querySelectorAll('tr').length + 2, value: document.querySelectorAll('#gridBody td.pivot-value')[1].textContent })");
		await click(await tabOf("Worksheet 2"));
		await shows("Worksheet 2");
		await click(at(5, 1));
		await type("=");
		await click(await tabOf(pivot.name));
		await page.until("document.querySelectorAll('#gridBody td.pivot-value').length >= 6", "the pivot again");
		await click("#gridBody tr:nth-child(2) td.pivot-value");
		await page.until("$('formulaValue').value.length > 1", "the pivot's cell");
		const written = await page.eval("$('formulaValue').value");
		assert(new RegExp(`^='?${pivot.name}'?!B${pivot.row}$`).test(written), `the pivot cell's address: ${written} (row ${pivot.row})`);
		assert(await page.eval("document.querySelectorAll('#gridBody td.point-cell').length") === 1, "the pivot's cell is outlined");
		await page.press("Enter");
		await shows("Worksheet 2");
		await page.until(`cellText(5, 1) === ${JSON.stringify(pivot.value)}`, "the pivot's value");
		await click(await tabOf("Worksheet 1"));
		await shows("Worksheet 1");
	});

	await step("a click puts a column's name in the calculated column being typed", async () => {
		await page.eval("document.querySelector('.calculated-add-header button').click(); true");
		await page.until("$('calculatedColumnDialog').open", "the settings beside the grid");
		await page.eval("(() => { const input = $('calculatedColumnFormula'); input.focus(); input.value = ''; return true; })()");
		await type("=");
		await click(at(3, 4));
		await type("/");
		await click(heading(5));
		await page.until("$('calculatedColumnFormula').value === '=[Net sales]/[Transactions]' && document.activeElement === $('calculatedColumnFormula')", "the names of the pressed columns");
		await page.eval("$('cancelCalculatedColumnButton').click(); true");
		await page.until("!$('calculatedColumnDialog').open", "the settings closed");
	});

	// firstrun (round 35): a total lost its currency after a reload, and
	// =SUM(E:E) beside the table had nowhere good to go.
	await step("a column total typed beside the table goes to a blank sheet and keeps its currency after a reload", async () => {
		await fresh(page, baseUrl);
		await page.eval("(async () => { (await import('/app/outside-cells.js')).noteOutsidePress(); $('gridWrap').focus(); for (const key of '=SUM(E:E)') pressKey(key); return true; })()");
		await page.until("/belongs on a blank sheet/.test($('toast').textContent)", "where a whole column's total belongs");
		await page.eval("pressKey('Enter'); true");
		await page.until("$('calculatedColumnFormula').value === '=SUM([Net sales])' && !$('calculatedToBlankSheetButton').hidden", "the formula in this table's own names");
		await page.eval("$('calculatedToBlankSheetButton').click(); true");
		const dollars = "/^\\$[\\d,]+\\.\\d\\d$/.test(cell(0, 0)?.firstChild?.textContent)";
		await page.until(dollars, "the total as currency in the new sheet's A1");
		assert(await page.eval("(async () => (await import('/app/state.js')).state.formulas && Object.values((await import('/app/state.js')).state.formulas)[0].expression)()") === "=SUM('Worksheet 1'!E:E)", "the formula reads the worksheet it was typed on");
		await page.eval("(async () => { await (await import('/app/workbook-persistence.js')).workbookWritten(); return true; })()");
		await page.reload();
		await page.eval(helpers);
		await page.until(dollars, "currency again after a reload, the table not opened");
	});

	await step("a report of more than 50 totals over another worksheet's table asks for them together, once, and settles", async () => {
		await fresh(page, baseUrl);
		await page.eval("$('addSheetButton').click(); true");
		await page.until("!$('sourceSetup').hidden && !$('blankSheetButton').hidden", "the new worksheet's picker");
		await page.eval("$('blankSheetButton').click(); true");
		await page.until("$('sourceSetup').hidden && document.activeElement === $('gridWrap')", "the blank sheet");
		// Six rows of ten columns, each with a question of its own.
		const formulas = Array.from({ length: 6 }, (_, row) => Array.from({ length: 10 }, (_, column) => `=SUMIFS('Worksheet 1'!F:F,'Worksheet 1'!F:F,">${row * 10 + column}")`).join("\t")).join("\n");
		await page.eval(`(() => {
			window.smokeTotals = [];
			const read = window.fetch;
			window.fetch = (url, init) => { if (String(url).includes("totals")) window.smokeTotals.push(String(init?.body)); return read(url, init); };
			smokePick(0, 0);
			const data = new DataTransfer(); data.setData("text/plain", ${JSON.stringify(formulas)});
			cell(0, 0).dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
			return true;
		})()`);
		await page.until("window.smokeTotals.length > 0", "the totals to be asked for");
		await page.until("Array.from({ length: 60 }, (_, at) => cellText(Math.floor(at / 10), at % 10)).filter((text) => /^\\$?[\\d,.]+$/.test(text)).length === 60", "all 60 totals", 60000);
		await page.eval("wait(2000).then(() => true)");
		const asked = JSON.parse(await page.eval("JSON.stringify(window.smokeTotals.map((body) => JSON.parse(body).each?.length || 1))"));
		assert(asked.length <= 2 && asked.reduce((sum, count) => sum + count, 0) === 60, `60 totals should go in one query or two, not ${asked.join(", ")}`);
	});
}

runFeature(import.meta.url, { name, run });
