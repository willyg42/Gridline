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
		await page.until(`/^\\d{2}${pad}$/.test(cellText(1, ${column})) && cellText(3, ${column}) === '(5)'`, "thousands shown without the thousands");
		await choose("millions");
		await page.until(`/^0\\.\\d${pad}$/.test(cellText(1, ${column})) && cellText(3, ${column}) === '(0.0)'`, "millions with one decimal");
		// The stored values are untouched.
		await page.eval(`smokePick(3, ${column}); true`);
		assert(await page.eval("$('formulaValue').value") === "-5000", "the cell still holds -5000");
		assert(/^18,?500|^1\d{4}/.test(await page.eval(`(smokePick(1, ${column}), $('formulaValue').value)`)), "the first value is not rounded");
	});

	await step("takes a custom code with a colour, refuses a bad one with a reason, and edits decimals in the code", async () => {
		await page.eval(`smokePick(1, ${column}); pressKey('ArrowDown', { shiftKey: true }); pressKey('ArrowDown', { shiftKey: true }); pressKey('ArrowDown', { shiftKey: true }); true`);
		await choose("custom");
		await page.until("!$('cellFormatCode').hidden && document.activeElement === $('cellFormatCode')", "the code box to open and take focus");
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
			$('pivotButton').click(); await pivotReady();
			${pivotUi.field("Region", "Row")};
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden", "the pivot to show");
		await page.eval(`(async () => {
			document.querySelectorAll('#pivotMeasures .pivot-measure-settings')[0].click(); await wait(50);
			const select = $('pivotValueFormat'); select.value = 'thousands'; fire(select, 'change');
			$('pivotValueDone').click(); await wait(50);
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until(`[...document.querySelectorAll('#gridBody td')].some((td) => /^[\\d,]+${pad}$/.test(td.textContent) && td.textContent.replace(/[^\\d]/g, '').length >= 1)`, "a pivot value shown in thousands");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});
}

runFeature(import.meta.url, { name, run });
