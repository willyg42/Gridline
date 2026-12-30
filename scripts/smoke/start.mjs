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
		// firstrun (round 35): the demo badge showed before the demo was chosen.
		assert(await page.eval("getComputedStyle($('demoBadge')).display") === "none", "no demo badge before the demo is chosen");
		await page.eval("$('welcomeDemo').click(); true");
		await page.until("$('welcome').hidden && !$('sourceSetup').hidden && getComputedStyle(document.querySelector('.sheet-card')).display !== 'none'", "the demo picker after dismissing the welcome card");
	});

	await step("finds a table by typing and lists it as recent afterwards", async () => {
		await page.eval("$('sourceSearchInput').value = 'restaur'; $('sourceSearchInput').dispatchEvent(new Event('input', { bubbles: true })); true");
		await page.until("document.querySelectorAll('#sourceSearchResults .source-result').length === 1", "one search result for the demo table");
		assert((await page.eval("$('sourceSearchResults').textContent")).includes("RESTAURANT_PERFORMANCE"), "the result should name the table");
		// Open worksheet waits while the search hides the table picked before; Enter chooses the one found.
		await page.eval("$('sourceSearchInput').value = 'target'; $('sourceSearchInput').dispatchEvent(new Event('input', { bubbles: true })); $('sourceSearchInput').focus(); true");
		assert(await page.eval("isOff($('openWorksheetButton'))"), "Open worksheet does not open a table the search has hidden");
		await page.press("Enter");
		await page.until("$('sourceTableSelect').value.includes('SALES_TARGETS') && document.activeElement === $('openWorksheetButton')", "Enter to choose the table found");
		await page.eval("$('sourceSearchInput').value = 'restaur'; $('sourceSearchInput').dispatchEvent(new Event('input', { bubbles: true })); true");
		await page.until("document.querySelectorAll('#sourceSearchResults .source-result').length === 1 && $('sourceSearchResults').textContent.includes('RESTAURANT')", "the demo table found again");
		await page.eval("document.querySelector('#sourceSearchResults .source-result').click(); true");
		await page.until("$('sourceTableSelect').value.includes('RESTAURANT_PERFORMANCE')", "the chosen table selected in the picker");
		await page.until("!isOff($('openWorksheetButton'))", "columns discovered for the chosen table");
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
