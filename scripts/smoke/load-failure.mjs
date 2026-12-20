// Smoke test: when rows cannot be loaded the grid says so, why, and how to recover.
// The demo allows every search, so the refusal is injected into the page's fetch.
// Run on its own with: node scripts/smoke/load-failure.mjs
import { assert, fresh, runFeature, step } from "./harness.mjs";

export const name = "load-failure";

const refusal = "search is not turned on for this table";

export async function run(page, baseUrl) {
	await fresh(page, baseUrl);

	await step("a refused search explains itself in the grid and offers Try again", async () => {
		await page.eval(`(() => {
			window.__realFetch = window.fetch;
			window.__refuse = true;
			window.fetch = (url, init) => {
				if (window.__refuse && String(url).includes("/pages")) {
					return Promise.resolve(new Response(JSON.stringify({ error: ${JSON.stringify(refusal)} }), { status: 400, headers: { "Content-Type": "application/json" } }));
				}
				return window.__realFetch(url, init);
			};
			$('searchInput').value = 'Midwest'; fire($('searchInput'), 'input'); return true;
		})()`);
		await page.until("!$('loadError').hidden", "the load failure message");
		const view = await page.eval("({ title: $('loadErrorTitle').textContent, message: $('loadErrorMessage').textContent, hint: $('loadErrorHint').textContent, retry: $('loadErrorRetry').textContent })");
		assert(/could not be loaded/.test(view.title), `the title should say the rows could not be loaded: ${view.title}`);
		assert(view.message.includes(refusal), `the message should carry the reason: ${view.message}`);
		assert(/Clear the search/.test(view.hint), `the hint should say to clear the search: ${view.hint}`);
		assert(view.retry === "Try again", `the button should read Try again: ${view.retry}`);
		const badge = await page.eval("$('connectedTableRefreshState').textContent");
		assert(badge.startsWith("Refresh failed:") && badge.includes(refusal.slice(0, 20)), `the header badge should say why: ${badge}`);
	});

	await step("clearing the search brings the rows back and hides the message", async () => {
		await page.eval("window.__refuse = false; $('searchInput').value = ''; fire($('searchInput'), 'input'); true");
		await page.until("$('loadError').hidden && dataRows().length > 3", "the rows to return");
	});

	await step("Try again reloads once the cause is gone", async () => {
		await page.eval(`(() => { window.__refuse = true; $('searchInput').value = 'Midwest'; fire($('searchInput'), 'input'); return true; })()`);
		await page.until("!$('loadError').hidden", "the message to return");
		await page.eval("window.__refuse = false; $('searchInput').value = ''; true");
		await page.eval("$('loadErrorRetry').click(); true");
		await page.until("$('loadError').hidden && dataRows().length > 3", "Try again to load the rows");
		await page.eval("window.fetch = window.__realFetch; true");
	});
}

runFeature(import.meta.url, { name, run });
