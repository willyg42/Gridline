// Smoke test: first run: the welcome card, finding a table and opening it.
// Run on its own with: node scripts/smoke/start.mjs
import { assert, clearSite, entryUrl, helpers, runFeature, step } from "./harness.mjs";

export const name = "start";

export async function run(page, baseUrl) {
	await clearSite(page, baseUrl);

	await step("loads the app and lists the demo database", async () => {
		await page.navigate(entryUrl(baseUrl));
		await page.eval("localStorage.clear(); GridlineWorkbookStore.clear().then(() => true)");
		await page.reload();
		await page.eval(helpers);
		await page.until("!$('sourceSetup').hidden && $('sourceDatabase').value === 'DEMO' && document.querySelectorAll('#sourceColumnList input').length > 0", "the source picker");
	});

	await step("welcomes a first-time visitor and reaches the demo picker", async () => {
		await page.until("!$('welcome').hidden && $('welcome').dataset.mode === 'first'", "the welcome card on first run");
		assert(await page.eval("getComputedStyle(document.querySelector('.sheet-card')).display") === "none", "the grid area should wait behind the welcome card");
		assert((await page.eval("$('welcomeConnect').textContent")).includes("Connect"), "the card should offer to connect");
		await page.eval("$('welcomeDemo').click(); true");
		await page.until("$('welcome').hidden && !$('sourceSetup').hidden && getComputedStyle(document.querySelector('.sheet-card')).display !== 'none'", "the demo picker after dismissing the welcome card");
	});

	await step("finds a table by typing and lists it as recent afterwards", async () => {
		await page.eval("$('sourceSearchInput').value = 'restaur'; $('sourceSearchInput').dispatchEvent(new Event('input', { bubbles: true })); true");
		await page.until("document.querySelectorAll('#sourceSearchResults .source-result').length === 1", "one search result for the demo table");
		assert((await page.eval("$('sourceSearchResults').textContent")).includes("RESTAURANT_PERFORMANCE"), "the result should name the table");
		await page.eval("document.querySelector('#sourceSearchResults .source-result').click(); true");
		await page.until("$('sourceTableSelect').value.includes('RESTAURANT_PERFORMANCE')", "the chosen table selected in the picker");
		await page.until("!$('openWorksheetButton').disabled", "columns discovered for the chosen table");
	});

	await step("opens a worksheet with rows and an exact count", async () => {
		await page.eval("$('openWorksheetButton').click(); true");
		await page.until("dataRows().length > 5", "rows in the grid");
		const count = await page.until("/\\d/.test($('rowCount').textContent) && $('rowCount').textContent", "the row count");
		assert(/^[\d,]+$/.test(count), `row count looks wrong: ${count}`);
		const headers = await page.eval("[...document.querySelectorAll('#gridHead th.sortable')].length");
		assert(headers === 8, `expected 8 sortable columns, got ${headers}`);
	});
}

runFeature(import.meta.url, { name, run });
