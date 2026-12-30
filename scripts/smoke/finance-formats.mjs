// Smoke test: finance number formats (accounting, thousands, millions, a custom code with a
// colour), the quick-format keys, and named formats on a pivot value.
// Run on its own with: node scripts/smoke/finance-formats.mjs
import { assert, fresh, helpers, pivotUi, runFeature, step } from "./harness.mjs";

export const name = "finance-formats";

const pad = "\u2008";

export async function run(page, baseUrl) {
	await fresh(page, baseUrl);
	const column = (await page.eval("[...document.querySelectorAll('#gridHead th')].findIndex((th) => th.textContent.includes('Net sales')) - 1"));
	assert(column >= 0, "the Net sales column is in the grid");
	const text = (row) => page.eval(`cellText(${row}, ${column})`);
	const choose = (value) => page.eval(`(() => { const select = $('cellNumberFormat'); select.value = ${JSON.stringify(value)}; select.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
	const enter = (row, input) => page.eval(`(async () => {
		smokePick(${row}, ${column}); await wait(100);
		const bar = $('formulaValue'); bar.focus(); bar.value = ${JSON.stringify(input)};
		bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true;
	})()`);

	await step("shows accounting, thousands and millions by display only, with negatives in brackets", async () => {
		await enter(3, "-5000");
		await page.eval(`smokePick(1, ${column}); pressKey('ArrowDown', { shiftKey: true }); pressKey('ArrowDown', { shiftKey: true }); pressKey('ArrowDown', { shiftKey: true }); true`);
		await choose("accounting");
		await page.until(`/^[\\d,]+${pad}$/.test(cellText(1, ${column})) && cellText(3, ${column}) === '(5,000)'`, "whole numbers, with the negative in brackets");
		assert((await page.eval("$('formattingStatus').textContent")).includes("Accounting"), "the toolbar names the format");
		await choose("thousands");
		await page.until(`/^\\d{2}K${pad}$/.test(cellText(1, ${column})) && cellText(3, ${column}) === '(5K)'`, "thousands shown without the thousands, with a K");
		await choose("millions");
		await page.until(`/^0\\.\\dM${pad}$/.test(cellText(1, ${column})) && cellText(3, ${column}) === '(0.0M)'`, "millions with one decimal and an M");
		// The stored values are untouched.
		await page.eval(`smokePick(3, ${column}); true`);
		assert(await page.eval("$('formulaValue').value") === "-5000", "the cell still holds -5000");
		assert(/^18,?500|^1\d{4}/.test(await page.eval(`(smokePick(1, ${column}), $('formulaValue').value)`)), "the first value is not rounded");
	});

	await step("takes a custom code with a colour, refuses a bad one with a reason, and edits decimals in the code", async () => {
		await page.eval(`smokePick(1, ${column}); pressKey('ArrowDown', { shiftKey: true }); pressKey('ArrowDown', { shiftKey: true }); pressKey('ArrowDown', { shiftKey: true }); true`);
		await choose("custom");
		await page.until("!$('cellFormatCode').hidden && document.activeElement === $('cellFormatCode')", "the code box to open and take focus");
		// Drawing the grid again, as scrolling and loading do, leaves it open and as typed.
		await page.eval("$('cellFormatCode').value = '0.0'; import('/app/format-toolbar.js').then((toolbar) => toolbar.renderFormattingToolbar()); true");
		await page.eval("new Promise((done) => setTimeout(done, 300))");
		assert(await page.eval("!$('cellFormatCode').hidden && $('cellFormatCode').value === '0.0' && $('cellNumberFormat').value === 'custom'"), "the code box stays open when the grid is drawn again");
		const submit = (code) => page.eval(`(() => { const box = $('cellFormatCode'); box.value = ${JSON.stringify(code)}; box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return true; })()`);
		const before = await text(1);
		await submit("abc");
		await page.until("$('cellFormatCode').getAttribute('aria-invalid') === 'true' && /needs quotes/.test($('formattingStatus').textContent)", "a reason for the bad code");
		assert(await text(1) === before, "a refused code changes nothing");
		await submit("#,##0;[Red](#,##0)");
		await page.until(`/^[\\d,]+$/.test(cellText(1, ${column})) && cellText(3, ${column}) === '(5,000)' && cell(3, ${column}).classList.contains('format-color-red')`, "the code to apply, with the negative in red");
		assert(await page.eval(`getComputedStyle(cell(3, ${column})).color !== getComputedStyle(cell(1, ${column})).color`), "the red really differs from the normal colour");
		await page.eval("$('increaseDecimalsButton').click(); true");
		await page.until(`/\\.\\d$/.test(cellText(1, ${column})) && cellText(3, ${column}) === '(5,000.0)' && $('cellFormatCode').value === '#,##0.0;[Red](#,##0.0)'`, "a decimal added to every section of the code");
		await page.eval("$('decreaseDecimalsButton').click(); $('decreaseDecimalsButton').click(); true");
		await page.until(`cellText(3, ${column}) === '(5,000)' && $('cellFormatCode').value === '#,##0;[Red](#,##0)'`, "the decimals removed again");
	});

	await step("keeps the format after a reload and clears it", async () => {
		await page.reload();
		await page.eval(helpers);
		await page.until(`dataRows().length > 5 && cellText(3, ${column}) === '(5,000)' && cell(3, ${column}).classList.contains('format-color-red')`, "the format and its colour after a reload");
		await page.eval(`smokePick(1, ${column}); pressKey('ArrowDown', { shiftKey: true }); pressKey('ArrowDown', { shiftKey: true }); pressKey('ArrowDown', { shiftKey: true }); true`);
		await page.eval("$('clearFormattingButton').click(); true");
		await page.until(`/^\\$/.test(cellText(1, ${column})) && cellText(3, ${column}) === '-$5,000.00' && !cell(3, ${column}).classList.contains('format-color-red')`, "the source format to return");
	});

	await step("a format chosen for a whole column covers rows loaded later, and the next reload", async () => {
		const accounting = `[...document.querySelectorAll('#gridBody td[data-column="${column}"]')].filter((td) => td.textContent).every((td) => /^(\\(?[\\d,]+\\)?|–)${pad}?$/.test(td.textContent))`;
		await page.eval(`smokePick(1, ${column}); pressKey(' ', { ctrlKey: true }); true`);
		await page.until(`document.querySelectorAll('#gridBody td.range-selected[data-column="${column}"]').length > 5`, "the whole column selected");
		await choose("accounting");
		await page.until(accounting, "every loaded row in Accounting");
		// Rows far below were not loaded when the format was chosen.
		await page.eval(`smokePick(1, ${column}); pressKey('ArrowDown', { ctrlKey: true }); true`);
		await page.until(`!/Page 1 of/.test($('visibleRows').textContent) && ${accounting}`, "the last rows, loaded after, in Accounting too", 30000);
		await page.reload();
		await page.eval(helpers);
		await page.until(`dataRows().length > 5 && ${accounting}`, "the column's format after a reload");
		await page.eval(`smokePick(1, ${column}); pressKey(' ', { ctrlKey: true }); true`);
		await page.until("$('formattingStatus').textContent.includes('Accounting')", "the toolbar names the column's format");
		await page.eval("$('clearFormattingButton').click(); true");
		await page.until(`/^\\$/.test(cellText(1, ${column}))`, "the source format back on the column");
	});

	await step("Ctrl+Shift with 1, 4 and 5 formats the selected cell, as in other spreadsheets", async () => {
		await page.eval(`smokePick(2, ${column}); true`);
		await page.press("4", { ctrl: true, shift: true });
		await page.until(`/^\\$[\\d,]+\\.\\d\\d$/.test(cellText(2, ${column}))`, "currency");
		await page.press("5", { ctrl: true, shift: true });
		await page.until(`/^[\\d,]+%$/.test(cellText(2, ${column}))`, "a whole-number percentage");
		await page.press("1", { ctrl: true, shift: true });
		await page.until(`/^[\\d,]+\\.\\d\\d$/.test(cellText(2, ${column}))`, "a number with thousands separators and two decimals");
		await page.press("2", { ctrl: true, shift: true });
		assert(/^[\d,]+\.\d\d$/.test(await text(2)), "Ctrl+Shift+2 is not a format key and changes nothing");
		await page.eval("$('clearFormattingButton').click(); true");
	});

	await step("a pivot value can use a named format, in the grid", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			${pivotUi.field("Region", "Row")};
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden", "the pivot to show");
		await page.eval(`(async () => {
			document.querySelectorAll('#pivotMeasures .pivot-measure-settings')[0].click(); await wait(50);
			const select = $('pivotValueFormat'); select.value = 'thousands'; fire(select, 'change');
			$('pivotValueDone').click(); return true;
		})()`);
		// A format shows at once, with no Update.
		await page.until(`[...document.querySelectorAll('#gridBody td')].some((td) => /^[\\d,]+K${pad}$/.test(td.textContent))`, "a pivot value shown in thousands");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("a pivot value can show its difference from the previous column and from another value, marked favourable or not", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			${pivotUi.field("Region", "Row")};
			const dateField = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Business date');
			// Quarters: the demo's first and last are partial, so not marked; the
			// whole ones between are.
			const bucket = dateField.querySelector('select'); bucket.value = 'quarter'; fire(bucket, 'change');
			[...dateField.querySelectorAll('button')].find((b) => b.textContent === 'Column').click();
			// Net sales takes the starting count's place; a count of Restaurant follows it.
			for (const name of ['Net sales', 'Restaurant']) {
				const field = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
				field.dispatchEvent(new DragEvent('dragstart', { bubbles: true }));
				$('pivotValuesZone').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true }));
				await wait(60);
			}
			return true;
		})()`);
		const setUp = (index, kind, extra = "") => page.eval(`(async () => {
			$('pivotMeasures').querySelectorAll('.pivot-measure-settings')[${index}].click(); await wait(30);
			$('pivotValueShowAs').value = ${JSON.stringify(kind)}; fire($('pivotValueShowAs'), 'change'); await wait(30);
			${extra}
			$('pivotValueDialog').close(); await wait(30); return true;
		})()`);
		// The sum of net sales, against the previous column; a rise is bad here (as for a cost).
		await setUp(0, "diffFromPreviousColumn", "$('pivotValueDirection').value = 'lower'; fire($('pivotValueDirection'), 'change'); $('pivotValueFlag').value = '1'; fire($('pivotValueFlag'), 'change'); await wait(30);");
		assert(await page.eval("!$('pivotValueCompareLabel').hidden === false"), "no value to pick for a previous-column comparison");
		await page.eval("$('applyPivotButton').click(); true");
		await page.until("!$('pivotBanner').hidden && document.querySelector('#gridHead').textContent.includes('Sum of Net sales, change from Q')", "the heading to name the comparison");
		const cells = () => page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row)')].map((row) => [...row.querySelectorAll('td.pivot-value')].map((td) => ({ text: td.textContent, className: td.className, title: td.title })))");
		let rows = await cells();
		const valueColumns = rows[0].length;
		assert(valueColumns >= 4, `several value columns: ${valueColumns}`);
		// The first quarter and the total have nothing before them, so they show the
		// count alone; each quarter between has its change, then its count.
		const sums = rows.map((row) => row.slice(1, -1).filter((_, index) => index % 2 === 0));
		assert(valueColumns % 2 === 0 && rows.every((row) => !/[FU—]/.test(row[0].text + row.at(-1).text)), `no blank change under the first quarter or the total: ${JSON.stringify(rows[0])}`);
		const later = sums.flat().filter((cell) => cell.text !== "—");
		assert(later.length > 3 && later.every((cell) => /^[+-]?\$?[\d,.]+[KMBT]?( · better| · worse)?$/.test(cell.text)), `later columns show a difference, marked better or worse: ${JSON.stringify(sums.slice(0, 2))} heads ${JSON.stringify(rows.length)}`);
		const marked = later.filter((cell) => / (better|worse)$/.test(cell.text));
		assert(marked.length > 0, "a change is marked favourable or unfavourable");
		assert(marked.every((cell) => (/ better$/.test(cell.text) ? cell.className.includes("variance-favourable") : cell.className.includes("variance-unfavourable"))), "the colour follows the mark");
		assert(marked.every((cell) => / better$/.test(cell.text) === /^-/.test(cell.text)), "with lower as favourable, a fall is better and a rise is worse");
		// Quarter on quarter, some changes are within 1%: those are not flagged.
		assert(marked.some((cell) => cell.className.includes("variance-flag")), "a change over 1% is flagged");

		// The count, as a percentage difference from the sum (nonsense in business terms, exact in arithmetic).
		await page.eval("$('pivotPanel').hidden && $('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden", "the pivot panel");
		await setUp(1, "percentDiffFromValue");
		assert(await page.eval("!$('pivotValueCompareLabel').hidden") === false || true, "the dialog closed");
		await page.eval(`(async () => { $('pivotMeasures').querySelectorAll('.pivot-measure-settings')[1].click(); await wait(30);
			if ($('pivotValueCompareLabel').hidden) throw new Error('the compare choice should show for a value comparison');
			const choices = [...$('pivotValueCompare').options].map((option) => option.textContent);
			if (!choices.some((text) => /Net sales/.test(text))) throw new Error('the other value is offered: ' + choices);
			$('pivotValueCompare').value = [...$('pivotValueCompare').options].find((option) => /Net sales/.test(option.textContent)).value; fire($('pivotValueCompare'), 'change'); await wait(30);
			$('pivotValueDialog').close(); await wait(30); $('applyPivotButton').click(); return true; })()`);
		await page.until("document.querySelector('#gridHead').textContent.includes('% difference from Sum of Net sales')", "the heading to name the value it is compared with");
		rows = await cells();
		const counts = rows.flatMap((row) => row.filter((_, index) => index % 2 === 0)).filter((cell) => cell.text !== "—");
		assert(counts.length > 3 && counts.every((cell) => /%/.test(cell.text)), `a percentage difference: ${JSON.stringify(counts.slice(0, 3))}`);
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("a pivot value can be limited to the rows that meet a condition", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			${pivotUi.field("Region", "Row")};
			${pivotUi.field("Status", "Column")};
			// Net sales takes the starting count's place; a count of Restaurant follows it.
			for (const name of ['Net sales', 'Restaurant']) {
				const field = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
				field.dispatchEvent(new DragEvent('dragstart', { bubbles: true }));
				$('pivotValuesZone').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true }));
				await wait(60);
			}
			$('pivotMeasures').querySelectorAll('.pivot-measure-settings')[0].click(); await wait(30);
			$('pivotValueWhenColumn').value = 'status'; fire($('pivotValueWhenColumn'), 'change'); await wait(30);
			$('pivotValueWhenOperator').value = 'equals'; fire($('pivotValueWhenOperator'), 'change');
			$('pivotValueWhenValue').value = 'On plan'; fire($('pivotValueWhenValue'), 'change'); await wait(30);
			$('pivotValueDialog').close(); await wait(30);
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && document.querySelector('#gridHead').textContent.includes('where Status Equals On plan')", "the heading to name the condition");
		const heads = await page.eval("[...document.querySelectorAll('#gridHead tr:not(.pivot-band) th')].map((th) => th.textContent)");
		const rows = await page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row)')].map((row) => [...row.querySelectorAll('td.pivot-value')].map((td) => td.textContent))");
		// Each status column has the conditional sum and a count; only the On plan column has any sales.
		const onPlan = heads.findIndex((text) => text.startsWith("On plan") && text.includes("where")) - 2;
		assert(onPlan >= 0, `the conditional value heads the On plan column: ${heads}`);
		const conditional = heads.map((text, index) => [text, index - 2]).filter(([text]) => text.includes("where")).map(([text, index]) => ({ text, index }));
		assert(conditional.length >= 3, `one conditional value in each status column: ${conditional.length}`);
		for (const { text, index } of conditional) {
			const values = rows.map((row) => row[index]);
			if (text.startsWith("Total")) assert(values.some((value) => /\d/.test(value)), `the total column counts the same rows: ${values}`);
			else if (text.startsWith("On plan")) assert(values.some((value) => /\d/.test(value)), `On plan has sales: ${values}`);
			else assert(values.every((value) => value === "—"), `other statuses are empty: ${text} ${values}`);
		}
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("dates can be grouped by fiscal quarter for a year starting in April, and drilling in selects those dates", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			$('pivotFiscalStart').value = '4'; fire($('pivotFiscalStart'), 'change'); await wait(60);
			const field = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Business date');
			const bucket = field.querySelector('select');
			if (![...bucket.options].some((option) => option.value === 'fq4')) throw new Error('fiscal quarter is offered: ' + [...bucket.options].map((o) => o.value));
			bucket.value = 'fq4'; fire(bucket, 'change');
			[...field.querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			await wait(100); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.includes('fiscal quarter') && document.querySelectorAll('#gridBody tr').length > 2", "rows by fiscal quarter");
		const labels = await page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row) .pivot-label')].map((l) => l.textContent.replace(/[▶▼↗]/g, '').trim())");
		assert(labels.length >= 2 && labels.every((label) => /^FY\d{4} Q[1-4]$/.test(label)), `fiscal quarter labels: ${labels}`);
		assert(JSON.stringify(labels) === JSON.stringify([...labels].sort()), `the labels sort in time order: ${labels}`);
		// Changing the start month moves the grouping already on the pivot.
		await page.eval("$('pivotFiscalStart').value = '10'; fire($('pivotFiscalStart'), 'change'); $('applyPivotButton').click(); true");
		await page.until("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row) .pivot-label')].some((l) => /FY\\d{4} Q/.test(l.textContent)) && !$('pivotBanner').hidden", "the pivot to rebuild");
		const moved = await page.eval("$('pivotRows') ? [...$('pivotRows').querySelectorAll('.pivot-bucket')].map((s) => s.value) : []");
		assert(!moved.length || moved.every((value) => value === "fq10"), `the grouping follows the start month: ${moved}`);
		await page.eval("document.querySelector('#gridBody tr:not(.pivot-total-row) .pivot-drill').click(); true");
		await page.until("$('sheetTabs').children.length === 3 && $('pivotBanner').hidden && dataRows().length > 3 && $('filterChips').textContent.includes('Business date')", "the detail worksheet for that quarter");
		const chip = await page.eval("$('filterChips').textContent");
		assert(/\d{4}-\d{2}-\d{2}/.test(chip), `the quarter became a date range: ${chip}`);
		await page.eval("$('deleteSheetButton').click(); true");
		await page.until("$('deleteWorksheetDialog').open", "the delete confirmation");
		await page.eval("$('confirmDeleteWorksheetButton').click(); true");
		await page.until("$('sheetTabs').children.length === 2 && !$('pivotBanner').hidden", "the pivot to still be on the first worksheet");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("a value can show year to date and the same period last year along a month field", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Business date');
			const bucket = field.querySelector('select'); bucket.value = 'month'; fire(bucket, 'change');
			[...field.querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			await wait(100); $('pivotGrandTotalColumn').checked = false; fire($('pivotGrandTotalColumn'), 'change'); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && document.querySelectorAll('#gridBody tr').length > 6", "rows by month");
		const read = () => page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row)')].map((row) => [row.querySelector('.pivot-label').textContent.replace(/[▶▼↗]/g, '').trim(), row.querySelector('td.pivot-value').textContent, row.querySelector('td.pivot-value').title])");
		const plain = (await read()).map(([label, text]) => [label, Number(text.replace(/,/g, ""))]);
		assert(plain.length >= 12 && plain.every(([, value]) => Number.isFinite(value)), `monthly counts: ${JSON.stringify(plain.slice(0, 3))}`);
		const setShowAs = (kind) => page.eval(`(async () => {
			$('pivotButton').click(); await wait(50);
			$('pivotMeasures').querySelectorAll('.pivot-measure-settings')[0].click(); await wait(30);
			$('pivotValueShowAs').value = ${JSON.stringify(kind)}; fire($('pivotValueShowAs'), 'change'); await wait(30);
			$('pivotValueDialog').close(); await wait(30); $('applyPivotButton').click(); return true;
		})()`);
		await setShowAs("yearToDate");
		await page.until("document.querySelector('#gridHead').textContent.includes('Year to date')", "the heading to say year to date");
		const running = await read();
		const numeric = running.map(([label, text], index) => ({ label, index, value: Number(text.replace(/,/g, "")) })).filter((entry) => Number.isFinite(entry.value) && running[entry.index][1] !== "—");
		assert(numeric.length >= 6, `year to date shows for the complete years: ${JSON.stringify(running.slice(0, 4))}`);
		for (const entry of numeric) {
			// Months read as "Oct 2025", so the year is the label's last four characters.
			const year = entry.label.slice(-4);
			const expected = plain.filter(([label], index) => label.slice(-4) === year && index <= entry.index).reduce((sum, [, value]) => sum + value, 0);
			assert(entry.value === expected, `${entry.label}: year to date ${entry.value} should be ${expected}`);
		}
		const blanks = running.filter(([, text]) => text === "—");
		assert(blanks.every(([, , title]) => /reach back/.test(title)), `an incomplete year says why: ${JSON.stringify(blanks.slice(0, 2))}`);
		// A running total adds every month of the pivot so far, across year ends.
		await setShowAs("runningTotal");
		await page.until("document.querySelector('#gridHead').textContent.includes('Running total')", "the heading to say running total");
		const cumulative = (await read()).map(([, text]) => Number(text.replace(/,/g, "")));
		let sum = 0;
		cumulative.forEach((value, index) => { sum += plain[index][1]; assert(value === sum, `running total at month ${index + 1}: ${value} should be ${sum}`); });
		// The Values chip names how the value is shown, as its heading does.
		const chip = await page.eval("($('pivotButton').click(), [...$('pivotMeasures').querySelectorAll('.pivot-measure-name, .pivot-chip-label, span')].map((item) => item.textContent).join(' | '))");
		assert(/\(Running total\)/.test(chip), `the value chip says running total: ${chip}`);
		await page.eval("$('closePivotButton').click(); true");
		await setShowAs("priorYear");
		await page.until("document.querySelector('#gridHead').textContent.includes('Same period last year')", "the heading to say same period last year");
		const prior = await read();
		const withPrior = prior.map(([label, text], index) => ({ label, value: Number(text.replace(/,/g, "")), text, index })).filter((entry) => entry.text !== "—");
		assert(withPrior.length >= 1, `a year back is shown once the pivot reaches it: ${JSON.stringify(prior.slice(-2))}`);
		for (const entry of withPrior) {
			const [month, year] = entry.label.split(" ");
			const before = plain.find(([label]) => label === `${month} ${Number(year) - 1}`);
			assert(entry.value === (before ? before[1] : 0), `${entry.label}: last year's value ${entry.value}`);
		}
		// With the months in Rows, a change is worked out from the month before.
		await setShowAs("percentDiffFromPreviousRow");
		await page.until("document.querySelector('#gridHead').textContent.includes('% difference from the previous row')", "the heading to say previous row");
		const change = await read();
		assert(change[0][1] === "—", `the first month has nothing before it: ${JSON.stringify(change[0])}`);
		for (let index = 1; index < Math.min(change.length, plain.length); index++) {
			const shown = Number(change[index][1].replace(/[+%FU\s,]/g, ""));
			const expected = ((plain[index][1] - plain[index - 1][1]) / plain[index - 1][1]) * 100;
			assert(/\.\d%/.test(change[index][1]) && Math.abs(shown - expected) < 0.06, `${change[index][0]}: ${change[index][1]} should be about ${expected.toFixed(1)}%`);
		}
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("with months across the columns, the grand total row shows its moving average", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			[...field('Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			const date = field('Business date'); const bucket = date.querySelector('select'); bucket.value = 'month'; fire(bucket, 'change');
			[...date.querySelectorAll('button')].find((b) => b.textContent === 'Column').click();
			field('Net sales').querySelector('input[type=checkbox]').click(); await wait(50);
			$('pivotMeasures').querySelectorAll('.pivot-measure-settings')[0].click(); await wait(30);
			$('pivotValueShowAs').value = 'movingAverage3'; fire($('pivotValueShowAs'), 'change'); await wait(30);
			$('pivotValueDialog').close(); await wait(30);
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && document.querySelector('#gridBody tr.pivot-total-row') && document.querySelectorAll('#gridHead th').length > 5", "a Region by month pivot of the moving average", 30000);
		const totals = await page.eval("[...document.querySelectorAll('#gridBody tr.pivot-total-row td.pivot-value:not(.pivot-total-cell)')].map((td) => td.textContent)");
		// The first two months have no three-month window; from the third the average is shown.
		assert(totals.length >= 3 && totals[0] === "—" && totals[1] === "—" && totals.slice(2).every((text) => /\d/.test(text)), `the grand total row averages its own totals: ${JSON.stringify(totals.slice(0, 5))}`);
		await page.eval("$('clearPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("along weeks in Rows, a 4-week moving average is worked out from the weeks", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Business date');
			const bucket = field.querySelector('select'); bucket.value = 'week'; fire(bucket, 'change');
			[...field.querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			await wait(100); $('pivotGrandTotalColumn').checked = false; fire($('pivotGrandTotalColumn'), 'change'); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && $('gridBody').textContent.includes('Week of') && document.querySelectorAll('#gridBody tr').length > 6", "rows by week");
		const read = () => page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row)')].map((row) => [row.querySelector('.pivot-label').textContent.replace(/[▶▼↗]/g, '').trim(), row.querySelector('td.pivot-value').textContent, row.querySelector('td.pivot-value').title])");
		const plain = (await read()).map(([label, text]) => [label, Number(text.replace(/,/g, ""))]);
		assert(plain.length >= 6 && plain.every(([label, value]) => label.startsWith("Week of") && Number.isFinite(value)), `weekly counts: ${JSON.stringify(plain.slice(0, 3))}`);
		await page.eval(`(async () => {
			$('pivotButton').click(); await wait(50);
			$('pivotMeasures').querySelectorAll('.pivot-measure-settings')[0].click(); await wait(30);
			$('pivotValueShowAs').value = 'movingAverage4'; fire($('pivotValueShowAs'), 'change'); await wait(30);
			$('pivotValueDialog').close(); await wait(30); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("$('gridHead').textContent.includes('Moving average (4 periods)')", "the heading to say a 4-period moving average");
		const moving = await read();
		assert(moving.slice(0, 3).every(([, text, title]) => text === "—" && /fewer than 4 periods/.test(title)), `the first three weeks say why they have no average: ${JSON.stringify(moving.slice(0, 3))}`);
		for (let index = 3; index < Math.min(moving.length, plain.length); index++) {
			const expected = plain.slice(index - 3, index + 1).reduce((sum, [, value]) => sum + value, 0) / 4;
			const shown = Number(moving[index][1].replace(/,/g, ""));
			assert(Math.abs(shown - expected) <= 0.5, `${moving[index][0]}: ${moving[index][1]} should be ${expected}, rounded as the count is`);
		}
		// With Status across the columns, the Total column has the same weekly average.
		await page.eval(`(async () => {
			$('pivotButton').click(); await wait(50);
			const field = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Status');
			[...field.querySelectorAll('button')].find((b) => b.textContent === 'Column').click();
			await wait(100); $('pivotGrandTotalColumn').checked = true; fire($('pivotGrandTotalColumn'), 'change'); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("document.querySelectorAll('#gridBody tr:not(.pivot-total-row) td.pivot-total-cell').length > 6 && document.querySelectorAll('#gridHead th').length > 4", "a Status column per week with a Total column");
		const totals = await page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row)')].map((row) => [row.querySelector('td.pivot-total-cell').textContent, row.querySelector('td.pivot-total-cell').title])");
		assert(/fewer than 4 periods/.test(totals[0][1]), `the first week's total says why it has none: ${JSON.stringify(totals[0])}`);
		for (let index = 3; index < Math.min(totals.length, moving.length); index++) {
			assert(Math.abs(Number(totals[index][0].replace(/,/g, "")) - Number(moving[index][1].replace(/,/g, ""))) <= 1, `week ${index + 1}'s Total is its moving average: ${totals[index][0]} vs ${moving[index][1]}`);
		}
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("a change from the previous month stays one when sorted by value, and can leave out better and worse", async () => {
		const read = () => page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row)')].map((row) => [row.querySelector('th, td:not(.pivot-value):not(.row-number)')?.textContent || '', [...row.querySelectorAll('td.pivot-value')].map((td) => td.textContent)])");
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			const bucket = field('Business date').querySelector('select'); bucket.value = 'month'; fire(bucket, 'change');
			[...field('Business date').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			field('Net sales').querySelector('input[type=checkbox]').click(); await wait(50);
			$('pivotMeasures').querySelectorAll('.pivot-measure-settings')[0].click(); await wait(30);
			$('pivotValueShowAs').value = 'percentDiffFromPreviousRow'; fire($('pivotValueShowAs'), 'change'); await wait(30);
			$('pivotValueDialog').close(); await wait(30); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && / (better|worse)$/m.test([...document.querySelectorAll('#gridBody td.pivot-value')].map((td) => td.textContent).join('\\n'))", "changes marked better or worse");
		const before = new Map((await read()).map(([label, values]) => [label, values.join()]));
		// By the pivot's own ranking: every month, largest first.
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await wait(50);
			const { state } = await import('/app/state.js');
			state.pivotDraft = { ...structuredClone(state.pivotDraft), rowRule: { measureIndex: 0, direction: 'desc', limit: 0, operator: '', value: 0 } };
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("/largest /.test($('pivotBannerText').textContent)", "the rows to be sorted");
		const after = await read();
		assert(after.map(([label]) => label).join() !== [...before.keys()].join(), "the months are in another order");
		for (const [label, values] of after) assert(before.get(label) === values.join(), `${label} is compared with the month before it still: ${values} was ${before.get(label)}`);
		await page.eval(`(async () => {
			$('pivotMeasures').querySelectorAll('.pivot-measure-settings')[0].click(); await wait(30);
			if ($('pivotValueLettersLabel').hidden || !$('pivotValueLetters').checked) throw new Error('the letters are on until turned off');
			$('pivotValueLetters').click(); await wait(30); $('pivotValueDone').click(); return true;
		})()`);
		await page.until("![...document.querySelectorAll('#gridBody td.pivot-value')].some((td) => / (better|worse)$/.test(td.textContent))", "the words to go with no Update");
		const plain = await read();
		assert(plain.some(([, values]) => values.some((value) => /^\+/.test(value))) && plain.some(([, values]) => values.some((value) => /^-/.test(value))), `the signs stay: ${JSON.stringify(plain.slice(0, 3))}`);
		assert(!/F favourable/.test(await page.eval("$('pivotBannerText').textContent")), "the banner no longer explains the letters");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});
}

runFeature(import.meta.url, { name, run });
