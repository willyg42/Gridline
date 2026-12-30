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

	await step("a NULL reads null and an empty text stays blank", async () => {
		// The demo has no NULLs, so one row's restaurant is made NULL and another's empty.
		await page.eval(`(() => {
			window.fetch = async (url, init) => {
				const response = await window.__realFetch(url, init);
				if (!String(url).includes("/pages")) return response;
				const body = await response.json();
				if (Array.isArray(body.rows) && body.rows.length > 2) { body.rows[0].restaurant = null; body.rows[1].restaurant = ""; }
				return new Response(JSON.stringify(body), { status: response.status, headers: { "Content-Type": "application/json" } });
			};
			$('refreshButton').click(); return true;
		})()`);
		await page.until("document.querySelector('#gridBody td.null-value[data-column-key=restaurant]')", "the NULL marker");
		const cells = await page.eval("[...document.querySelectorAll('#gridBody td[data-column-key=restaurant]')].slice(0, 3).map((td) => ({ text: td.textContent, isNull: td.classList.contains('null-value') }))");
		assert(cells[0].text === "null" && cells[0].isNull, `the NULL cell reads null: ${JSON.stringify(cells[0])}`);
		assert(cells[1].text === "" && !cells[1].isNull, `the empty text stays blank: ${JSON.stringify(cells[1])}`);
		assert(cells[2].text !== "" && !cells[2].isNull, `other cells are unchanged: ${JSON.stringify(cells[2])}`);
		await page.eval("window.fetch = window.__realFetch; $('refreshButton').click(); true");
		await page.until("!document.querySelector('#gridBody td.null-value') && dataRows().length > 3", "the real rows to return");
	});

	await step("a slow query keeps the rows in view, counts its time, and Escape cancels it", async () => {
		// Page reads hang until they are cancelled.
		await page.eval(`(() => {
			window.fetch = (url, init) => {
				if (!String(url).includes("/pages")) return window.__realFetch(url, init);
				return new Promise((resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
			};
			window.__rowsBefore = dataRows().length;
			$('refreshButton').click(); return true;
		})()`);
		const early = await page.eval("({ hidden: $('loadingState').classList.contains('hidden'), quiet: $('loadingState').classList.contains('quiet') })");
		assert(!early.hidden && early.quiet, `under a second the status stays quiet: ${JSON.stringify(early)}`);
		await page.until("!$('loadingState').classList.contains('quiet') && /\\d s/.test($('loadingElapsed').textContent) && !$('loadingCancel').hidden", "the status with its elapsed time and Cancel", 5000);
		const during = await page.eval("({ covering: $('loadingState').classList.contains('covering'), rows: dataRows().length, before: window.__rowsBefore, dimmed: $('gridWrap').parentElement.classList.contains('is-loading') })");
		assert(!during.covering && during.rows === during.before && during.dimmed, `the rows stay in view, dimmed, under a pill: ${JSON.stringify(during)}`);
		await page.eval("$('runHistoryButton').click(); true");
		await page.until("document.activeElement.closest('dialog[open]')", "the keyboard in Query history");
		await page.press("Escape");
		await page.until("!document.querySelector('dialog[open]')", "Escape to close Query history first");
		assert(await page.eval("!$('loadingState').classList.contains('hidden') && !$('loadingCancel').hidden"), "the query goes on when Escape closes a panel");
		await page.eval("document.querySelector('#gridWrap').focus(); document.querySelector('#gridWrap').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); true");
		await page.until("$('loadingState').classList.contains('hidden') && dataRows().length === window.__rowsBefore && !$('gridWrap').parentElement.classList.contains('is-loading')", "Escape to cancel and leave the rows");
		const toast = await page.eval("document.body.textContent.includes('Query cancelled')");
		assert(toast, "a message says the query was cancelled");
		await page.eval("window.fetch = window.__realFetch; true");
	});
}

runFeature(import.meta.url, { name, run });
