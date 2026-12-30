// Smoke test: editing cells, Go to, fill, copy and paste, Paste Special, formats and notes.
// Run on its own with: node scripts/smoke/editing.mjs
import { assert, billReads, fresh, helpers, runFeature, step } from "./harness.mjs";

export const name = "editing";

export async function run(page, baseUrl) {
	await fresh(page, baseUrl);

	await step("edits a cell, then undoes and redoes the edit", async () => {
		const original = await page.eval("smokePick(1, 3); cellText(1, 3)");
		await page.eval(`(async () => {
			await wait(100);
			const bar = $('formulaValue'); bar.focus(); bar.value = 'Edited';
			bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true;
		})()`);
		await page.until("cellText(1, 3) === 'Edited'", "the edited value");
		await page.eval("smokePick(1, 3); pressKey('z', { ctrlKey: true }); true");
		await page.until(`cellText(1, 3) === ${JSON.stringify(original)}`, "undo to restore the value");
		await page.eval("pressKey('y', { ctrlKey: true }); true");
		await page.until("cellText(1, 3) === 'Edited'", "redo to reapply the edit");
	});

	await step("typing on a cell replaces it, and Enter moves down", async () => {
		const state = await page.eval(`(async () => {
			smokePick(2, 3); await wait(100);
			pressKey('T'); await wait(50);
			const bar = $('formulaValue');
			const started = { focused: document.activeElement === bar, value: bar.value };
			bar.value += 'yped'; bar.dispatchEvent(new Event('input', { bubbles: true }));
			bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
			return started;
		})()`);
		assert(state.focused && state.value === "T", `typing T on a cell should start editing it with "T", got ${JSON.stringify(state)}`);
		await page.until("cellText(2, 3) === 'Typed'", "the typed value");
		await page.until("($('cellReference').value ?? $('cellReference').textContent) === 'D4' && document.activeElement === $('gridWrap')", "Enter to move the selection down to D4 and return to the grid");
		await page.eval("pressKey('z', { ctrlKey: true }); true");
		await page.until("cellText(2, 3) !== 'Typed'", "undo to restore the cell");
	});

	await step("jumps to a cell with Go to and pastes a block of values", async () => {
		await page.eval("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', ctrlKey: true, bubbles: true, cancelable: true })); true");
		await page.until("$('goToDialog').open", "the Go to dialog");
		await page.eval("$('goToInput').value = 'C5'; $('goToForm').requestSubmit(); true");
		await page.until("($('cellReference').value ?? $('cellReference').textContent) === 'C5'", "the selection to move to C5");
		await page.eval(`(() => {
			const data = new DataTransfer(); data.setData('text/plain', 'A\\tB\\nC\\tD');
			cell(4, 2).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); return true;
		})()`);
		await page.until("!$('pastePreviewDialog').open && cellText(4, 2) === 'A' && cellText(4, 3) === 'B' && cellText(5, 2) === 'C' && cellText(5, 3) === 'D'", "the values pasted at once over cells nobody typed in");
		// Over those, it asks first; one undo puts them back.
		await page.eval(`(() => {
			const data = new DataTransfer(); data.setData('text/plain', 'E\\tF');
			cell(4, 2).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); return true;
		})()`);
		await page.until("$('pastePreviewDialog').open && $('pastePreviewSummary').textContent.includes('2 cells') && /^This replaces what was typed in 2 cells\\./.test($('pastePreviewNote').textContent)", "the paste preview, with what it replaces");
		await page.eval("$('confirmPastePreviewButton').click(); true");
		await page.until("cellText(4, 2) === 'E' && cellText(4, 3) === 'F'", "the values replaced");
		await page.press("z", { ctrl: true });
		await page.until("cellText(4, 2) === 'A' && cellText(4, 3) === 'B'", "one undo to put them back");
	});

	await step("evaluates formulas, fills down, copies a range, and validates typed numbers", async () => {
		// Column F holds the numeric "Transactions" values; read what the demo
		// actually returned so the test does not hard-code generated data.
		const values = await page.eval("[0, 1, 2, 3].map((row) => Number(cellText(row, 5).replace(/,/g, '')))");
		const sum = (list) => list.reduce((total, value) => total + value, 0);
		const shown = (number) => number.toLocaleString("en-US");
		const enter = (row, column, input) => page.eval(`(async () => {
			smokePick(${row}, ${column}); await wait(100);
			const bar = $('formulaValue'); bar.focus(); bar.value = ${JSON.stringify(input)};
			bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true;
		})()`);

		// A range formula over loaded rows, then a relative reference.
		await enter(5, 5, "=SUM(F1:F3)");
		await page.until(`cellText(5, 5) === ${JSON.stringify(shown(sum(values.slice(0, 3))))}`, "SUM over a range of cells");
		await enter(9, 5, "=F2*2");
		await page.until(`cellText(9, 5) === ${JSON.stringify(shown(values[1] * 2))}`, "a formula that references another cell");

		// Fill down: select the formula cell and the two below it, then Ctrl+D.
		await page.eval("smokePick(5, 5); pressKey('ArrowDown', { shiftKey: true }); pressKey('ArrowDown', { shiftKey: true }); pressKey('d', { ctrlKey: true }); true");
		await page.until(`cellText(6, 5) === ${JSON.stringify(shown(sum(values.slice(1, 4))))}`, "the formula to shift by one row when filled down");

		// Copy a block: the clipboard text must be the selected cells, tab and CRLF separated.
		const copied = await page.eval(`(async () => {
			smokePick(0, 2); pressKey('ArrowRight', { shiftKey: true }); pressKey('ArrowDown', { shiftKey: true }); await wait(100);
			const data = new DataTransfer();
			cell(0, 2).dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
			return { text: data.getData('text/plain'), expected: [0, 1].map((row) => [2, 3].map((column) => cellText(row, column)).join('\\t')).join('\\r\\n') };
		})()`);
		assert(copied.text === copied.expected, `copied text ${JSON.stringify(copied.text)} should equal the selected cells ${JSON.stringify(copied.expected)}`);

		// Select all, then copy: the selection must span every loaded row and every column,
		// not just the part that fits on screen.
		const everything = await page.eval(`(async () => {
			smokePick(0, 0); pressKey('a', { ctrlKey: true }); await wait(150);
			const data = new DataTransfer();
			cell(0, 0).dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
			const lines = data.getData('text/plain').split('\\r\\n');
			return { rows: lines.length, columns: lines[0].split('\\t').length, summary: $('selectionSummary').textContent };
		})()`);
		assert(everything.rows >= 100 && everything.columns === 8, `select all should copy every loaded row and all 8 columns, got ${everything.rows} rows x ${everything.columns} columns (${everything.summary})`);

		// Typed values follow the column type: currency gains its format, bad numbers are refused.
		await enter(8, 4, "$1,234.5");
		await page.until("cellText(8, 4) === '$1,234.50'", "a typed dollar amount to be formatted as currency");
		await enter(8, 5, "not a number");
		await page.until("/numeric/i.test($('toast').textContent)", "a clear error for text typed into a number column");
		assert(await page.eval("cellText(8, 5) !== 'not a number'"), "invalid input must not be stored");
		// It stays in the formula bar to be corrected, a click elsewhere included, until Escape.
		await page.eval("smokePick(10, 3); true");
		assert(await page.eval("$('formulaValue').value === 'not a number' && $('cellReference').value === 'F9'"), "typed text that cannot be stored is not dropped by a click");
		await page.eval("pressKey('Escape'); true");
		await page.until("document.activeElement === $('gridWrap') && $('formulaValue').value === '1596'", "Escape to give it up");
	});

	await step("formats a range, fills right and by dragging, and pastes formulas that shift", async () => {
		const enter = (row, column, input) => page.eval(`(async () => {
			smokePick(${row}, ${column}); await wait(100);
			const bar = $('formulaValue'); bar.focus(); bar.value = ${JSON.stringify(input)};
			bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true;
		})()`);
		const toolbar = () => page.eval("({ status: $('formattingStatus').textContent, format: $('cellNumberFormat').value })");

		// Format two cells as currency, add a decimal, right-align, then clear it all.
		await page.eval("smokePick(12, 5); pressKey('ArrowDown', { shiftKey: true }); true");
		await page.eval(`(() => { const select = $('cellNumberFormat'); select.value = 'currency'; select.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
		await page.until("/^\\$/.test(cellText(12, 5)) && /^\\$/.test(cellText(13, 5)) && /2 cells formatted/.test($('toast').textContent)", "both cells to show as currency");
		const decimals = (text) => (text.split(".")[1] || "").length;
		assert(decimals(await page.eval("cellText(12, 5)")) === 2, "currency shows two decimals");
		await page.eval("$('increaseDecimalsButton').click(); true");
		await page.until("/\\.\\d{3}$/.test(cellText(12, 5))", "a third decimal");
		await page.eval("document.querySelector('.alignment-button[data-alignment=right]').click(); true");
		await page.until("cell(12, 5).classList.contains('cell-align-right')", "right alignment");
		assert((await toolbar()).status.includes("Currency"), `the toolbar describes the format: ${(await toolbar()).status}`);
		await page.eval("$('clearFormattingButton').click(); true");
		await page.until("!/^\\$/.test(cellText(12, 5)) && !cell(12, 5).classList.contains('cell-align-right') && $('formattingStatus').textContent === 'Source defaults'", "the formatting to clear");

		// A format with nothing to change says so.
		await page.eval("$('clearFormattingButton').click(); true");
		await page.until("/already uses source defaults/.test($('toast').textContent)", "a notice that nothing changed");

		// Fill right copies a formula across, shifted by a column.
		await enter(14, 5, "=F1+1");
		await page.eval("smokePick(14, 5); pressKey('ArrowRight', { shiftKey: true }); pressKey('r', { ctrlKey: true }); true");
		await page.until(`/cells? filled/.test($('toast').textContent) `, "the formula filled to the right");
		await page.eval("smokePick(14, 6); true");
		assert(await page.eval("$('formulaValue').value") === "=G1+1", `the filled formula shifts one column: ${await page.eval("$('formulaValue').value")}`);

		// Fill by dragging the corner handle down two rows.
		await enter(16, 5, "7");
		await page.eval(`(() => {
			smokePick(16, 5);
			const handle = document.querySelector('#dataGrid .fill-handle');
			handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
			const target = cell(18, 5); target.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }));
			return true;
		})()`);
		assert(await page.eval("document.querySelectorAll('#dataGrid .fill-preview').length") >= 2, "the drag previews the cells it will fill");
		assert(/Fill .* new cells/.test(await page.eval("$('selectionSummary').textContent")), "the summary describes the fill");
		await page.eval("document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); true");
		await page.until("cellText(17, 5) === '7' && cellText(18, 5) === '7' && document.querySelectorAll('#dataGrid .fill-preview').length === 0", "the dragged fill to copy the value");

		// Fill down needs two rows.
		await page.eval("smokePick(16, 5); pressKey('d', { ctrlKey: true }); true");
		await page.until("/at least two rows/.test($('toast').textContent)", "a hint to select two rows");

		// A rich paste shifts the formulas it carries.
		await page.eval(`(() => {
			const data = new DataTransfer();
			data.setData('text/plain', '1');
			data.setData('application/x-gridline-range+json', JSON.stringify({ version: 1, startGlobalRow: 2, startColumn: 5, matrix: [[{ formula: '=F1+1' }]] }));
			smokePick(20, 5);
			cell(20, 5).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); return true;
		})()`);
		await page.until("/cells? pasted/.test($('toast').textContent)", "the paste to land");
		await page.eval("smokePick(20, 5); true");
		assert(await page.eval("$('formulaValue').value") === "=F20+1", `the pasted formula moves with the paste: ${await page.eval("$('formulaValue').value")}`);
		// Leave the grid where later steps expect it.
		await page.eval("$('gridWrap').scrollTop = 0; true");
		await page.until("cellText(1, 3) === 'Edited'", "the grid to be back at the top");
	});

	await step("colors cells with conditional formatting rules, kept after a reload", async () => {
		const cells = (key) => `[...document.querySelectorAll('#gridBody td[data-column-key="${key}"]')]`;
		const amount = "((td) => Number(td.textContent.replace(/[$,]/g, '')))";
		const setField = (id, value) => page.eval(`(() => { const field = $('${id}'); field.value = ${JSON.stringify(value)}; field.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
		await page.eval("$('conditionalFormatButton').click(); true");
		await page.until("!$('conditionalFormatPanel').hidden && $('conditionalColumn').options.length === 8", "the conditional formatting panel");

		// Net sales over 30,000 in green.
		await setField("conditionalColumn", "net_sales");
		await setField("conditionalCondition", "greater_than");
		await setField("conditionalValue", "30000");
		await setField("conditionalStyle", "green");
		await page.eval("$('saveConditionalRuleButton').click(); true");
		await page.until("document.querySelectorAll('#conditionalRuleList .conditional-rule').length === 1", "the rule in the list");
		const greens = `${cells("net_sales")}.filter((td) => td.classList.contains('conditional-format'))`;
		await page.until(`${greens}.length > 0`, "some cells colored");
		assert(await page.eval(`${greens}.every((td) => ${amount}(td) > 30000 && td.style.backgroundColor === 'rgb(198, 239, 206)')`), "only values over 30,000 are green");
		const missed = await page.eval(`${cells("net_sales")}.filter((td) => ${amount}(td) > 30000 && !td.classList.contains('conditional-format')).map((td) => td.dataset.row + ":" + td.textContent + ":" + td.className)`);
		assert(missed.length === 0, `every value over 30,000 is green, missed ${JSON.stringify(missed)}`);

		// A bad value is refused with a hint.
		await setField("conditionalCondition", "less_than");
		await setField("conditionalValue", "plenty");
		await page.eval("$('saveConditionalRuleButton').click(); true");
		await page.until("$('conditionalHint').textContent === 'Enter a number.'", "a hint for a value that is not a number");

		// A color scale on Transactions shades every loaded value.
		await setField("conditionalColumn", "transactions");
		await setField("conditionalCondition", "color_scale");
		await page.until("!$('conditionalScaleLabel').hidden && $('conditionalValueLabel').hidden", "the scale choice in place of a value");
		await page.eval("$('saveConditionalRuleButton').click(); true");
		await page.until(`document.querySelectorAll('#conditionalRuleList .conditional-rule').length === 2 && ${cells("transactions")}.every((td) => td.style.backgroundColor)`, "every transactions cell shaded");

		// Data bars on Net sales, measured from zero, and arrows on Transactions.
		await setField("conditionalColumn", "net_sales");
		await setField("conditionalCondition", "data_bar");
		await page.until("!$('conditionalBarLabel').hidden && $('conditionalStyleLabel').hidden && $('conditionalIconsLabel').hidden", "the bar color in place of a format");
		await page.eval("$('saveConditionalRuleButton').click(); true");
		await page.until(`${cells("net_sales")}.filter((td) => ${amount}(td) > 0).every((td) => td.classList.contains('cf-bar') && /linear-gradient/.test(td.style.getPropertyValue('--cf-bar')) && /linear-gradient/.test(getComputedStyle(td).backgroundImage))`, "a bar in every net sales cell");
		const barWidth = (test) => `(() => { const td = ${cells("net_sales")}.find((cell) => ${test}); const [, from, to] = td.style.getPropertyValue('--cf-bar').match(/ ([\\d.]+)%, [^%]+ ([\\d.]+)%, transparent/) || []; return Number(to) - Number(from); })()`;
		assert(await page.eval(`${barWidth(`${amount}(cell) > 30000`)} > ${barWidth(`${amount}(cell) < 20000 && ${amount}(cell) > 0`)}`), "a larger value has a longer bar");
		await setField("conditionalColumn", "region");
		await setField("conditionalCondition", "data_bar");
		await page.eval("$('saveConditionalRuleButton').click(); true");
		await page.until("$('conditionalHint').textContent === 'Data bars need a number column.'", "a hint for data bars on a text column");
		await setField("conditionalColumn", "transactions");
		await setField("conditionalCondition", "icon_set");
		await page.until("!$('conditionalIconsLabel').hidden && !$('conditionalReverseLabel').hidden && $('conditionalBarLabel').hidden", "the icon choice");
		await page.eval("$('saveConditionalRuleButton').click(); true");
		await page.until(`document.querySelectorAll('#conditionalRuleList .conditional-rule').length === 4 && ${cells("transactions")}.every((td) => /^[▲▶▼]$/.test(td.querySelector('.cf-icon')?.textContent || ''))`, "an arrow in every transactions cell");
		assert(await page.eval(`${cells("transactions")}.every((td) => td.style.backgroundColor)`), "the color scale still shades the cells with arrows");

		// Rules are saved with the worksheet.
		await page.reload();
		await page.eval(helpers);
		await page.until(`dataRows().length > 5 && ${greens}.length > 0 && ${cells("transactions")}.every((td) => td.style.backgroundColor)`, "the colors after a reload");

		// Deleting the rules removes the colors.
		await page.eval("$('conditionalFormatButton').click(); true");
		await page.until(`${cells("transactions")}.every((td) => td.querySelector('.cf-icon')) && ${cells("net_sales")}.some((td) => td.classList.contains('cf-bar'))`, "the bars and arrows after a reload");
		await page.until("document.querySelectorAll('#conditionalRuleList .conditional-rule').length === 4", "every rule listed after the reload");
		await page.eval("$('clearConditionalRulesButton').click(); true");
		await page.until("document.querySelectorAll('#gridBody td.conditional-format, #gridBody .cf-icon').length === 0 && /No rules yet/.test($('conditionalRuleList').textContent)", "the colors, bars and arrows to go");

		// Top N ranks the loaded rows until the person agrees to read the whole
		// table; then Snowflake's cutoff covers every row. The demo's top 1,000
		// transactions all hold its highest value, 3,219, which no source row on screen has.
		await setField("conditionalColumn", "transactions");
		await setField("conditionalCondition", "top");
		await setField("conditionalCount", "1000");
		await setField("conditionalStyle", "green");
		await page.eval("$('saveConditionalRuleButton').click(); true");
		const topCells = `${cells("transactions")}.filter((td) => td.classList.contains('conditional-format'))`;
		// The demo's reads are free, so its cutoff may be here before this looks:
		// then only the one cell above it is colored, not the loaded rows' top 1,000.
		await page.until(`${topCells}.length > 0`, "the top 1,000 colored, of the loaded rows or already of the table");
		await page.eval("$('closeConditionalFormatButton').click(); true");
		await page.eval("document.querySelector('#gridHead th[data-column-key=\"transactions\"] .column-select-handle').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); true");
		await page.until("!$('columnStatsButton').hidden", "the statistics button for the column");
		await billReads(page);
		await page.eval("$('columnStatsButton').click(); true");
		await page.until("$('scanDialog').open", "the question before reading a very large table");
		await page.eval("$('scanDialogConfirm').click(); true");
		await page.until("!$('columnStatsPanel').hidden", "the statistics panel");
		await page.eval("$('closeColumnStatsButton').click(); smokePick(0, 0); true");
		// An earlier step typed 3,333 into one cell, above every source value, so it alone stays green.
		await page.until(`${cells("transactions")}.length > 5 && ${topCells}.length < 3 && ${topCells}.every((td) => ${amount}(td) >= 3219)`, "only values from the whole table's top 1,000 colored", 20000);
		await page.eval("$('conditionalFormatButton').click(); true");
		await page.until("document.querySelectorAll('#conditionalRuleList .conditional-rule').length === 1", "the top rule listed");
		await page.eval("$('clearConditionalRulesButton').click(); true");
		await page.until("document.querySelectorAll('#gridBody td.conditional-format').length === 0", "the colors to go again");
		await page.eval("$('closeConditionalFormatButton').click(); true");
		await page.until("$('conditionalFormatPanel').hidden", "the panel to close");
	});
	await step("Alt+= adds up, Ctrl+; enters today's date, Ctrl+` shows formulas, and F4 cycles a reference", async () => {
		// A fresh column of numbers is already loaded in column F (Transactions); sum rows 1-3 under them.
		const values = await page.eval("[0, 1, 2].map((row) => Number(cellText(row, 5).replace(/,/g, '')))");
		const total = values.reduce((sum, value) => sum + value, 0).toLocaleString("en-US");
		await page.eval("smokePick(3, 5); pressKey('=', { altKey: true, code: 'Equal' }); true");
		await page.until(`cellText(3, 5) === ${JSON.stringify(total)}`, "Alt+= to add the three numbers above");
		const formula = await page.eval("(async () => { smokePick(3, 5); await wait(100); return $('formulaValue').value; })()");
		assert(formula === "=SUM(F1:F3)", `autosum wrote ${formula}`);

		// Today's date goes into a date column (Business date is column 1) as a typed value.
		await page.eval("smokePick(2, 1); pressKey(';', { ctrlKey: true, code: 'Semicolon' }); true");
		const today = await page.eval("(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })()");
		await page.until(`cell(2, 1).classList.contains('overlay-cell')`, "the date to be entered as a typed value");
		const entered = await page.eval("(async () => { smokePick(2, 1); await wait(100); return $('formulaValue').value; })()");
		assert(entered === today, `Ctrl+; entered ${entered}, expected ${today}`);

		// Ctrl+` shows the formula in place of its value, and again shows the value.
		await page.eval("pressKey('`', { ctrlKey: true, code: 'Backquote' }); true");
		await page.until("cell(3, 5).textContent === '=SUM(F1:F3)' && cell(3, 5).classList.contains('showing-formula')", "formulas to show");
		await page.eval("pressKey('`', { ctrlKey: true, code: 'Backquote' }); true");
		await page.until(`cellText(3, 5) === ${JSON.stringify(total)}`, "values to return");

		// F4 in the formula bar steps the reference under the caret.
		const cycled = await page.eval(`(async () => {
			smokePick(3, 5); await wait(100);
			const bar = $('formulaValue'); bar.focus(); bar.setSelectionRange(6, 6);
			const seen = [];
			for (let step = 0; step < 4; step += 1) { bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'F4', bubbles: true, cancelable: true })); seen.push(bar.value); }
			return seen;
		})()`);
		assert(JSON.stringify(cycled) === JSON.stringify(["=SUM($F$1:F3)", "=SUM(F$1:F3)", "=SUM($F1:F3)", "=SUM(F1:F3)"]), `F4 cycled ${JSON.stringify(cycled)}`);
	});

	await step("point mode: after =SUM( the arrows write the cells' references, Shift stretches them", async () => {
		await page.eval("smokePick(5, 4); $('gridWrap').focus(); true");
		await page.eval("{ const bar = $('formulaValue'); bar.focus(); bar.value = '=SUM('; fire(bar, 'input'); bar.setSelectionRange(5, 5); pressKey('ArrowUp'); pressKey('ArrowUp', { shiftKey: true }); } true");
		const pointed = await page.eval("$('formulaValue').value");
		assert(pointed === "=SUM(E4:E5", `the arrows point from E6 up a cell, Shift stretches to E4: ${pointed}`);
		await page.eval("{ const bar = $('formulaValue'); bar.value += ')'; fire(bar, 'input'); pressKey('ArrowLeft'); } true");
		assert(await page.eval("$('formulaValue').value") === "=SUM(E4:E5)", "after typing, the arrows move the caret and write nothing");
		// Escape first closes the formula's help when it is open, then leaves the cell.
		await page.eval("pressKey('Escape'); true");
		await page.until("document.activeElement === $('gridWrap') || $('cellFormulaAssistant').hidden", "Escape to close the formula's help");
		await page.eval("document.activeElement === $('formulaValue') && pressKey('Escape'); true");
		await page.until("document.activeElement === $('gridWrap')", "Escape to leave the formula unwritten");
	});

	await step("Ctrl+Alt+V pastes a copied block turned on its side, and one undo restores it", async () => {
		const before = await page.eval("[[cellText(18, 2), cellText(18, 3)], [cellText(16, 3), cellText(17, 3)]]");
		// Copy D17:D18, a column of two cells.
		await page.eval(`(async () => {
			smokePick(16, 3);
			const { state } = await import('/app/state.js');
			state.selection = { mode: 'cells', anchorRow: 16, anchorColumn: 3, focusRow: 17, focusColumn: 3 };
			$('gridWrap').dispatchEvent(new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true }));
			// Into Region and Restaurant, two text columns, as a date column takes only dates.
			smokePick(18, 2); $('gridWrap').focus();
			pressKey('v', { ctrlKey: true, altKey: true });
			return true;
		})()`);
		await page.until("$('pasteSpecialDialog').open && /copied in Gridline/.test($('pasteSpecialSource').textContent)", "Paste Special with the copied cells");
		await page.eval("$('pasteSpecialTranspose').checked = true; $('pasteSpecialForm').requestSubmit(); true");
		const [, copied] = before;
		await page.until(`!$('pasteSpecialDialog').open && cellText(18, 2) === ${JSON.stringify(copied[0])} && cellText(18, 3) === ${JSON.stringify(copied[1])}`, "the column pasted as a row");
		await page.eval("smokePick(18, 2); pressKey('z', { ctrlKey: true }); true");
		await page.until(`cellText(18, 2) === ${JSON.stringify(before[0][0])} && cellText(18, 3) === ${JSON.stringify(before[0][1])}`, "one undo to restore both cells");
	});

	await step("a list rule on Region refuses other entries, fixes the spelling, and offers its values on Alt+Down", async () => {
		const type = (text) => page.eval(`(() => { const bar = $('formulaValue'); bar.focus(); bar.value = ${JSON.stringify(text)}; fire(bar, 'input'); bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true; })()`);
		const at = await page.eval("[...document.querySelectorAll('#gridHead th[data-column-key]')].find((th) => th.dataset.columnKey === 'region').dataset.column");
		const region = `cell(19, ${at}).firstChild?.textContent`;
		await page.eval(`(async () => { smokePick(19, ${at}); (await import('/app/validation.js')).openValidationDialog(${at}); return true; })()`);
		await page.until("$('validationDialog').open && $('validationKind').value === 'list'", "the validation dialog on Region");
		await page.eval("$('validationItems').value = 'Central, West, Northeast, Southeast, Southwest, Midwest'; $('validationForm').requestSubmit(); true");
		await page.until("!$('validationDialog').open && /now allows one of Central/.test($('toast').textContent)", "the rule saved");
		const before = await page.eval(region);
		await page.eval(`smokePick(19, ${at}); true`);
		await type("North");
		await page.until("/Not allowed: Region allows one of/.test($('toast').textContent) && document.activeElement === $('formulaValue')", "the entry refused, kept in the formula bar");
		assert((await page.eval(region)) === before, "the cell is unchanged");
		await type("west");
		await page.until(`${region} === 'West'`, "the list's own spelling");
		await page.eval(`smokePick(20, ${at}); $('gridWrap').focus(); pressKey('ArrowDown', { altKey: true }); true`);
		await page.until("document.querySelectorAll('.validation-list li').length === 6 && document.activeElement.classList.contains('validation-list')", "the list of values");
		await page.eval("const list = document.activeElement; list.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })); list.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); true");
		await page.until(`cell(20, ${at}).firstChild?.textContent === 'Central' && !document.querySelector('.validation-list')`, "Central chosen from the list");
		// The rule is kept after a reload.
		await page.reload();
		await page.eval(helpers);
		await page.until(`dataRows().length > 20 && (() => { smokePick(20, ${at}); return Boolean(document.querySelector('td.active-cell .validation-list-button')); })()`, "the list button after a reload");
	});

	await step("Shift+F2 writes a note, shown on hover, undoable, kept after a reload, and deleted", async () => {
		const noted = "document.querySelector('#gridBody td[data-row=\"12\"][data-column=\"2\"]')";
		const save = (text) => page.eval(`(() => { $('noteText').value = ${JSON.stringify(text)}; $('noteForm').requestSubmit(); return true; })()`);
		await page.eval("smokePick(12, 2); pressKey('F2', { shiftKey: true }); true");
		await page.until("$('noteDialog').open && $('noteText').value === '' && $('noteDeleteButton').hidden", "an empty note editor");
		await save("Checked with finance\nrefund pending");
		await page.until(`!$('noteDialog').open && ${noted}?.classList.contains('has-note')`, "the note's mark on the cell");
		assert(await page.eval(`${noted}.getAttribute('aria-description') === 'Note: Checked with finance\\nrefund pending'`), "the note is read out with the cell");
		await page.eval(`${noted}.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); true`);
		await page.until("!$('notePopover').hidden && $('notePopover').textContent.startsWith('Checked with finance')", "the note on hover");
		await page.eval(`${noted}.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })); true`);
		await page.until("$('notePopover').hidden", "the note hidden when the pointer leaves");

		await page.eval("smokePick(12, 2); pressKey('z', { ctrlKey: true }); true");
		await page.until(`!${noted}?.classList.contains('has-note')`, "undo to take the note away");
		await page.eval("pressKey('y', { ctrlKey: true }); true");
		await page.until(`${noted}?.classList.contains('has-note')`, "redo to bring it back");

		await page.reload();
		await page.eval(helpers);
		await page.until(`dataRows().length > 12 && ${noted}?.classList.contains('has-note')`, "the note after a reload");

		await page.eval("smokePick(12, 2); pressKey('F2', { shiftKey: true }); true");
		await page.until("$('noteDialog').open && $('noteText').value.startsWith('Checked with finance') && !$('noteDeleteButton').hidden", "the note in the editor");
		await page.eval("$('noteDeleteButton').click(); true");
		await page.until(`!$('noteDialog').open && !${noted}?.classList.contains('has-note')`, "the note deleted");
	});

	await step("notes name an owner and a status, and the notes list filters, goes to and closes them", async () => {
		const cellAt = (row, column) => `document.querySelector('#gridBody td[data-row="${row}"][data-column="${column}"]')`;
		const write = async (row, column, text, owner, status = "open") => {
			await page.eval(`smokePick(${row}, ${column}); pressKey('F2', { shiftKey: true }); true`);
			await page.until("$('noteDialog').open && $('noteText').value === ''", `the editor on row ${row + 1}`);
			await page.eval(`(() => { $('noteText').value = ${JSON.stringify(text)}; $('noteOwner').value = ${JSON.stringify(owner)}; $('noteStatus').value = '${status}'; $('noteForm').requestSubmit(); return true; })()`);
			await page.until(`!$('noteDialog').open && ${cellAt(row, column)}?.classList.contains('has-note')`, `the note on row ${row + 1}`);
		};
		await write(3, 2, "Call the DM about the refund", "Priya");
		await write(5, 4, "Recount the stock", "Sam", "done");
		await write(7, 4, "No owner yet", "");
		assert(await page.eval(`${cellAt(5, 4)}.classList.contains('note-done') && !${cellAt(3, 2)}.classList.contains('note-done')`), "a done note's corner differs from an open one's");
		assert(await page.eval(`${cellAt(3, 2)}.getAttribute('aria-description') === 'Note: Call the DM about the refund (Priya · Open)'`), "the owner and status are read out with the cell");
		await page.eval(`${cellAt(3, 2)}.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); true`);
		await page.until("!$('notePopover').hidden && $('notePopover').querySelector('.note-popover-meta')?.textContent === 'Priya · Open'", "the owner and status under the note on hover");
		await page.eval(`${cellAt(3, 2)}.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })); true`);
		// The owner already used is offered when typing the next one.
		await page.eval("smokePick(9, 2); pressKey('F2', { shiftKey: true }); true");
		await page.until("$('noteDialog').open", "the editor again");
		assert(await page.eval("[...$('noteOwnerOptions').options].map((option) => option.value).join(',') === 'Priya,Sam'"), "owners named before are offered");
		await page.eval("$('noteListOpenButton').click(); true");
		await page.until("!$('noteDialog').open && $('noteListDialog').open", "All notes… from the editor");
		// Cell | Row (what the row is about) | Column | Note | Owner | Due | Status
		const rows = "[...$('noteListRows').children].map((tr) => [...tr.children].slice(0, 7).map((td) => td.textContent).join('|'))";
		await page.until(`${rows}.length === 2`, "the open notes listed");
		const open = await page.eval(rows);
		assert(open.some((row) => row.endsWith("|Call the DM about the refund|Priya|—|Open")) && open.some((row) => row.endsWith("|No owner yet|—|—|Open")), `the open notes with their columns: ${open.join(" / ")}`);
		// A note on a Region cell names its region first, then the row.
		assert(open.some((row) => row.startsWith("C4|Region Southeast · Order ID ORD-0000000004")), `the note's cell and row named: ${open.join(" / ")}`);
		assert(/2 open notes and 1 done/.test(await page.eval("$('noteListSummary').textContent")), "the count of open and done notes");
		await page.eval("$('noteListStatus').value = 'all'; $('noteListStatus').dispatchEvent(new Event('change')); $('noteListOwner').value = 'Sam'; $('noteListOwner').dispatchEvent(new Event('change')); true");
		await page.until(`${rows}.length === 1 && ${rows}[0].endsWith('|Recount the stock|Sam|—|Done')`, "Sam's notes, done included");
		await page.eval("$('noteListOwner').value = 'Priya'; $('noteListOwner').dispatchEvent(new Event('change')); true");
		await page.until(`${rows}.length === 1 && ${rows}[0].includes('Call the DM')`, "Priya's note");
		await page.eval("$('noteListRows').querySelector('.note-list-toggle').click(); true");
		await page.until(`${rows}[0].endsWith('|Done') && ${cellAt(3, 2)}.classList.contains('note-done') && /Note marked done/.test($('toast').textContent)`, "Mark done from the list");
		await page.eval("$('noteListRows').querySelector('.note-list-go').click(); true");
		await page.until(`!$('noteListDialog').open && ${cellAt(3, 2)}.classList.contains('active-cell')`, "Go to selects the note's cell");
		await page.eval("$('gridWrap').focus(); pressKey('z', { ctrlKey: true }); true");
		await page.until(`!${cellAt(3, 2)}.classList.contains('note-done')`, "Ctrl+Z reopens it");
		// Kept with the workbook, owner and status included.
		await page.eval("(async () => { await (await import('/app/workbook-persistence.js')).workbookWritten(); return true; })()");
		await page.reload();
		await page.eval(helpers);
		await page.until(`dataRows().length > 7 && ${cellAt(5, 4)}?.classList.contains('note-done')`, "the notes after a reload");
		for (const [row, column] of [[3, 2], [5, 4], [7, 4]]) {
			await page.eval(`smokePick(${row}, ${column}); true`);
			await page.eval("$('gridWrap').focus(); true");
			await page.eval(`(async () => { (await import('/app/cell-notes.js')).deleteActiveNote(); return true; })()`);
			await page.until(`!${cellAt(row, column)}?.classList.contains('has-note')`, `the note on row ${row + 1} removed`);
		}
	});
}

runFeature(import.meta.url, { name, run });
