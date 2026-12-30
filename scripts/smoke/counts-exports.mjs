// Smoke test: row counts, matching counts, exports and the freshness stamp.
// Run on its own with: node scripts/smoke/counts-exports.mjs
import fs from "node:fs";
import { agreeToPivots, assert, billReads, fresh, helpers, runFeature, step } from "./harness.mjs";

export const name = "counts-exports";

export async function run(page, baseUrl, startServer) {
	await fresh(page, baseUrl);
	await billReads(page);

	await step("shows the exact row count and page status, and drops the total when filtered", async () => {
		// Northeast is not counted by the features before this one, so no count of it
		// is kept. The harness agreed to counts, which would then run by themselves; take that back.
		await page.eval("(async () => { const { state } = await import('/app/state.js'); state.scanApproved?.clear(); sessionStorage.removeItem('gridline:scan-approved'); return true; })()");
		const total = await page.until("/^Rows 1–\\d+ · Page 1 of [\\d,]+$/.test($('visibleRows').textContent) && $('visibleRows').textContent", "the page status with a total");
		const pages = Number(total.match(/of ([\d,]+)$/)[1].replace(/,/g, ""));
		const rows = Number((await page.eval("$('rowCount').textContent")).replace(/,/g, ""));
		assert(pages === Math.ceil(rows / 250), `${pages} pages does not match ${rows} rows at 250 per page`);
		assert(await page.eval("isOff($('previousButton')) && !isOff($('nextButton'))"), "on the first page, Previous is off and Next is on");

		// With a filter the full-table count no longer describes the result, so the total must go.
		await page.eval(`(async () => {
			$('filterButton').click(); await wait(200);
			$('filterColumn').value = 'region'; fire($('filterColumn'), 'change'); await wait(200);
			$('filterOperator').value = 'equals'; fire($('filterOperator'), 'change');
			$('filterValue').value = 'Northeast'; fire($('filterValue'), 'input');
			$('applyFilterButton').click(); return true;
		})()`);
		try {
			await page.until("/^Rows 1–\\d+ · Page 1$/.test($('visibleRows').textContent)", "the page status without a total while filtered");
		} finally {
			await page.eval("$('clearAllFiltersButton').click(); $('closeFilterButton').click(); true");
		}
		await page.until("/Page 1 of [\\d,]+$/.test($('visibleRows').textContent)", "the total to return after clearing the filter");
	});

	await step("counts the rows a filter matches on request, and forgets the count when the filter changes", async () => {
		assert(await page.eval("$('matchingMetric').hidden"), "the matching tile should be hidden with no filter");
		const applyRegion = (value) => page.eval(`(async () => {
			if ($('filterPanel').hidden) { $('filterButton').click(); await wait(200); }
			$('filterColumn').value = 'region'; fire($('filterColumn'), 'change'); await wait(200);
			$('filterOperator').value = 'equals'; fire($('filterOperator'), 'change');
			$('filterValue').value = ${JSON.stringify(value)}; fire($('filterValue'), 'input');
			$('applyFilterButton').click(); return true;
		})()`);
		await applyRegion("Northeast");
		try {
			await page.until("!$('matchingMetric').hidden && $('matchingCount').textContent === '—'", "the matching tile, not yet counted");
			assert(await page.eval("$('matchingCountButton').textContent") === "Count matches", "the tile should offer a count");
			// Counting reads the whole table, so it asks once; Cancel counts nothing.
			await page.eval("$('matchingCountButton').click(); true");
			await page.until("$('scanDialog').open", "the question before counting");
			assert((await page.eval("$('scanDialogText').textContent")).startsWith("Counting the matching rows reads about 1.2 billion rows"), "the question names the count");
			await page.eval("$('scanDialog').querySelector('button[value=cancel]').click(); true");
			await page.until("!$('scanDialog').open", "the question closed");
			assert(await page.eval("$('matchingCount').textContent") === "—", "Cancel counts nothing");
			await agreeToPivots(page);
			await page.eval("$('matchingCountButton').click(); true");
			const text = await page.until("/^[\\d,]+$/.test($('matchingCount').textContent) && $('matchingCount').textContent", "the matching count", 45000);
			const matching = Number(text.replace(/,/g, ""));
			const table = Number((await page.eval("$('rowCount').textContent")).replace(/,/g, ""));
			assert(matching > 0 && matching < table, `${matching} matching rows should be between 0 and the table's ${table}`);
			const status = await page.until("/Page 1 of [\\d,]+$/.test($('visibleRows').textContent) && $('visibleRows').textContent", "a page total from the matching count");
			assert(Number(status.match(/of ([\d,]+)$/)[1].replace(/,/g, "")) === Math.ceil(matching / 250), `the page total in "${status}" should follow ${matching} matching rows`);
			assert(Number((await page.eval("$('rowCount').textContent")).replace(/,/g, "")) === table, "the table count must stay the table count");
			// A reload shows the count it had, from the server's cache, without counting again.
			await page.reload();
			await page.eval(helpers);
			await page.until(`$('matchingCount').textContent === ${JSON.stringify(text)}`, "the count remembered after a reload", 20000);
			// A calculated column the filter does not read leaves the matching rows, and the count, as they are.
			await page.eval("document.querySelector('.calculated-add-header button').click(); true");
			await page.until("$('calculatedColumnDialog').open", "the add calculated column dialog");
			await page.eval("(async () => { $('calculatedColumnName').value = 'Ticket'; const input = $('calculatedColumnFormula'); input.focus(); input.value = '=[Net sales] / [Transactions]'; fire(input, 'input'); await wait(120); $('calculatedColumnForm').requestSubmit(); return true; })()");
			await page.until("!$('calculatedColumnDialog').open && document.querySelector('#gridHead [data-calculated-column-key]')", "the calculated column");
			await page.until(`$('matchingCount').textContent === ${JSON.stringify(text)}`, "the count kept after adding a calculated column", 20000);
			await page.eval("document.querySelector('#gridHead th [data-calculated-column-key]').closest('th').querySelector('.calculated-edit-button').click(); true");
			await page.until("$('calculatedColumnDialog').open && !$('deleteCalculatedColumnButton').hidden", "the edit dialog");
			await page.eval("$('deleteCalculatedColumnButton').click(); true");
			await page.until("!$('calculatedColumnDialog').open && !document.querySelector('#gridHead [data-calculated-column-key]')", "the calculated column deleted");
			// Adding a search changes the definition, so the old count must not stay
			// on screen; counts being agreed to, the new one is counted by itself.
			await page.eval("$('searchInput').value = 'Central'; fire($('searchInput'), 'input'); true");
			await page.eval("wait(600)");
			await page.until("/^[\\d,]+$/.test($('matchingCount').textContent) && $('matchingCountButton').textContent === 'Recount' && !$('scanDialog').open", "the new definition counted without asking again", 45000);
			await page.eval("$('searchInput').value = ''; fire($('searchInput'), 'input'); true");
			// Back on the counted definition, as after visiting another sheet, the count shows again.
			await page.until(`$('matchingCount').textContent === ${JSON.stringify(text)}`, "the count shown again for the definition it counted", 20000);
			// scale (round 33): part of an order ID counted 0 rows beside a page of them.
			await page.eval("$('clearAllFiltersButton').click(); $('searchInput').value = 'ORD-00004'; fire($('searchInput'), 'input'); true");
			await page.until("$('matchingCount').textContent === '100,000' && /Page 1 of 400$/.test($('visibleRows').textContent) && document.querySelector('#gridBody').textContent.includes('ORD-0000400000')", "every order starting ORD-00004 counted, on as many pages", 45000);
			await page.eval("$('searchInput').value = ''; fire($('searchInput'), 'input'); true");
		} finally {
			await agreeToPivots(page);
			await page.eval("$('clearAllFiltersButton').click(); $('closeFilterButton').click(); true");
		}
		await page.until("$('matchingMetric').hidden", "the matching tile to disappear with the filter");
	});

	await step("exports every matching row as a CSV file through a download link", async () => {
		await page.eval(`(async () => {
			if ($('filterPanel').hidden) { $('filterButton').click(); await wait(200); }
			$('filterColumn').value = 'region'; fire($('filterColumn'), 'change'); await wait(200);
			$('filterOperator').value = 'equals'; fire($('filterOperator'), 'change');
			$('filterValue').value = 'Central'; fire($('filterValue'), 'input');
			$('applyFilterButton').click(); return true;
		})()`);
		try {
			await page.until("!$('matchingMetric').hidden", "the filter to apply");
			// Capture the download link instead of letting the browser save a file.
			await page.eval("window.__exportLink = null; const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.href.includes('/api/v1/exports/')) { window.__exportLink = this.href; return; } return click.call(this); }; true");
			await page.eval("fileMenu('[data-export-format=\"csv\"]')");
			const link = await page.until("window.__exportLink", "the export download link");
			const text = await page.eval(`fetch(${JSON.stringify(link)}).then((r) => r.text())`);
			const lines = text.replace(/^\uFEFF/, "").split("\r\n").filter(Boolean);
			assert(lines.length > 1, "the export should hold the header and some rows");
			const header = lines[0].split(",");
			const region = header.indexOf("Region");
			assert(region >= 0, "the export should include the region column");
			assert(lines.slice(1).every((line) => line.split(",")[region] === "Central"), "every exported row should match the filter");
			// Each file type in the menu changes what the server writes.
			await page.until("!isOff(document.querySelector('[data-export-format]'))", "the export items to be ready again", 5000);
			await page.eval("window.__exportLink = null; fileMenu('[data-export-format=\"parquet\"]')");
			const parquetLink = await page.until("window.__exportLink", "the Parquet download link");
			assert(parquetLink && await page.eval("fetch(" + JSON.stringify(parquetLink) + ").then((r) => r.arrayBuffer()).then((b) => String.fromCharCode(...new Uint8Array(b).slice(0, 4)))") === "PAR1", "a Parquet export should start with the Parquet signature");
		} finally {
			await page.eval("$('clearAllFiltersButton').click(); $('closeFilterButton').click(); true");
		}
	});

	await step("exports every cell of a pivot, beyond the cells the grid shows", async () => {
		// Business date by day × Status: 365 days and 3 statuses make 1,095 cells, more than the grid's 500.
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const axis = (name, button) => [...[...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name).querySelectorAll('button')].find((b) => b.textContent === button).click();
			axis('Business date', 'Row'); await wait(50); axis('Status', 'Column'); await wait(50);
			const bucket = $('pivotRows').querySelector('.pivot-bucket'); bucket.value = ''; fire(bucket, 'change');
			await wait(50); $('applyPivotButton').click(); return true;
		})()`);
		try {
			await page.until("!$('pivotBanner').hidden && /only the first 500 (of [\\d,]+ )?cells were read/.test($('pivotBannerText').textContent)", "a pivot cut short in the grid");
			await page.eval("$('fileMenuButton').click(); true");
			assert(await page.eval("$('exportAllHeading').textContent") === "Export full pivot", "the export items say they export the whole pivot");
			await page.eval("$('fileMenuButton').click(); true");
			await page.until("!isOff(document.querySelector('[data-export-format]'))", "the export items to be ready", 5000);
			// The step above already captures export links instead of saving files.
			await page.eval("window.__exportLink = null; fileMenu('[data-export-format=\"csv\"]')");
			const link = await page.until("window.__exportLink", "the pivot export link");
			assert(/every pivot cell/.test(await page.eval("$('toast').textContent")), "the message says every pivot cell is exported");
			const text = await page.eval(`fetch(${JSON.stringify(link)}).then((r) => r.text())`);
			const lines = text.replace(/^﻿/, "").split("\r\n").filter(Boolean);
			assert(lines[0] === "Business date,Status,Count of Rows", `one column per field and value: ${lines[0]}`);
			assert(lines.length === 1096, `every one of the 1,095 cells, got ${lines.length - 1}`);
			const total = lines.slice(1).reduce((sum, line) => sum + Number(line.split(",")[2]), 0);
			assert(total === 1248395172, `the cells add up to every demo row: ${total}`);
		} finally {
			await page.eval("$('exitPivotButton').click(); true");
			await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
		}
		await page.eval("$('fileMenuButton').click(); true");
		assert(await page.eval("$('exportAllHeading').textContent") === "Export all rows", "without a pivot the items export the rows again");
		await page.eval("$('fileMenuButton').click(); true");
	});

	await step("stamps how fresh the data is and what the warehouse time is estimated to cost", async () => {
		await billReads(page, false);
		await page.eval("import('/app/freshness.js').then((freshness) => (freshness.renderFreshness(), true))");
		await page.until("/^Read /.test($('freshness').textContent)", "the freshness stamp");
		// The demo charges nothing: the tile says so in place of an estimate, and its tooltip what a real account shows.
		await page.until("$('warehouseDetail').textContent === 'demo data, no charge' && /X-Small is this warehouse's size/.test($('warehouseMetric').title)", "that the demo costs nothing, with the warehouse size explained in the tooltip");
		assert(/estimate|Estimated/.test(await page.eval("$('warehouseMetric').title")), "the cost must be labelled as an estimate");
	});

	await step("follows a background row count from idle through queued and running to ready", async () => {
		// The demo counts rows synchronously, so the background-count path (used by
		// hosted deployments) never runs on its own. Load the real module from the
		// page and script the server's answers to drive it.
		const outcome = await page.eval(`(async () => {
			const { loadAsyncExactCount, loadExactCount } = await import('/app/row-count.js');
			const realFetch = window.fetch;
			const answers = [
				{ state: 'idle' },
				{ state: 'queued', retryAfterMs: 1000 },
				{ state: 'running', retryAfterMs: 1000 },
				{ state: 'ready', rows: 4242, completedAt: '2026-12-02T10:00:00Z' },
			];
			const methods = [];
			window.fetch = (url, init = {}) => {
				if (!String(url).startsWith('/api/v1/counts')) return realFetch(url, init);
				methods.push(init.method || 'GET');
				const answer = answers[Math.min(methods.length - 1, answers.length - 1)];
				return Promise.resolve(new Response(JSON.stringify(answer), { status: answer.state === 'ready' ? 200 : 202, headers: { 'Content-Type': 'application/json' } }));
			};
			const badge = $('rowCount');
			const seen = [];
			let readyStatus = '';
			try {
				await loadAsyncExactCount(false);
				const deadline = Date.now() + 15000;
				while (Date.now() < deadline && badge.textContent !== '4,242') {
					if (seen.at(-1) !== badge.textContent) seen.push(badge.textContent);
					await wait(100);
				}
				seen.push(badge.textContent);
				readyStatus = $('visibleRows').textContent;
				// Once ready, polling must stop: wait longer than the poll interval and count again.
				await wait(2500);
			} finally {
				window.fetch = realFetch;
			}
			const result = { seen, methods, title: badge.title, readyStatus };

			// The immediate (synchronous) count: scripted too, so the page status is
			// checked right after it lands rather than after some later redraw.
			window.fetch = (url, init = {}) => String(url).startsWith('/api/v1/count?')
				? Promise.resolve(new Response(JSON.stringify({ rows: 9999, elapsedMs: 7 }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
				: realFetch(url, init);
			try {
				await loadExactCount();
				result.exact = { badge: badge.textContent, title: badge.title, status: $('visibleRows').textContent };
			} finally {
				window.fetch = realFetch;
			}
			await loadExactCount();   // put the real count back for the steps that follow
			return result;
		})()`);
		assert(outcome.seen.includes("Queued…") && outcome.seen.includes("Counting…"), `progress should be shown, saw ${JSON.stringify(outcome.seen)}`);
		assert(outcome.seen.at(-1) === "4,242", `the finished count should be shown, saw ${JSON.stringify(outcome.seen)}`);
		assert(outcome.methods[0] === "GET" && outcome.methods[1] === "POST" && outcome.methods.slice(2).every((method) => method === "GET"), `an idle count is requested once with POST, then polled with GET: ${outcome.methods}`);
		assert(outcome.methods.length === 4, `polling must stop once the count is ready, made ${outcome.methods.length} requests`);
		assert(/exact rows · updated /.test(outcome.title), `the badge should say when the count was updated: ${outcome.title}`);
		assert(/Page 1 of 17$/.test(outcome.readyStatus), `the page status should use the finished count (4,242 rows is 17 pages), got: ${outcome.readyStatus}`);
		assert(outcome.exact.badge === "9,999" && /counted in 7 ms/.test(outcome.exact.title), `the immediate count should show its number and timing: ${JSON.stringify(outcome.exact)}`);
		assert(/Page 1 of 40$/.test(outcome.exact.status), `the page status should use the immediate count (9,999 rows is 40 pages), got: ${outcome.exact.status}`);
		await page.until("/^[\\d,]+$/.test($('rowCount').textContent) && $('rowCount').textContent !== '4,242'", "the real row count to return");
	});

	await step("exports the current view as CSV, for detail rows and for a pivot", async () => {
		// Capture the download instead of letting the browser save a file.
		const capture = `(async (action) => {
			const blobs = []; const names = [];
			const originalCreate = URL.createObjectURL; const originalClick = HTMLAnchorElement.prototype.click;
			URL.createObjectURL = (blob) => { blobs.push(blob); return 'blob:smoke'; };
			HTMLAnchorElement.prototype.click = function () { names.push(this.download); };
			try { await action(); await wait(150); } finally { URL.createObjectURL = originalCreate; HTMLAnchorElement.prototype.click = originalClick; }
			return { name: names[0], csv: blobs[0] ? await blobs[0].text() : null, toast: $('toast').textContent };
		})`;
		const detail = await page.eval(`${capture}(async () => fileMenu('#exportButton'))`);
		assert(detail.name === "RESTAURANT_PERFORMANCE.csv", `file name should come from the table name, got ${detail.name}`);
		const lines = detail.csv.split("\n");
		assert(lines[0] === '"Order ID","Business date","Region","Restaurant","Net sales","Transactions","Labor %","Status"', `unexpected header: ${lines[0]}`);
		assert(lines.length > 100, `every loaded row should be exported, got ${lines.length - 1}`);
		const first = await page.eval("[cellText(0, 0), cellText(0, 2)]");
		assert(lines[1].startsWith(`"${first[0]}","`) && lines[1].split(",")[2] === `"${first[1]}"`, `first data row does not match the grid: ${lines[1]}`);
		assert(lines.every((line) => line.split('","').length >= 8), "every value must be quoted");
		assert(/^[\d,]+ current-view rows exported$/.test(detail.toast), `toast: ${detail.toast}`);

		// With a pivot the export is the pivot grid as shown, with the column labels.
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Region');
			[...field.querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			await wait(100); $('applyPivotButton').click(); return true;
		})()`);
		try {
			await page.until("!$('pivotBanner').hidden && document.querySelectorAll('#gridBody tr').length === 7", "the pivot rows");
			const pivoted = await page.eval(`${capture}(async () => fileMenu('#exportButton'))`);
			const pivotLines = pivoted.csv.split("\n");
			assert(pivotLines.length === 8, `six regions, a grand total and a header, got ${pivotLines.length} lines`);
			assert(pivotLines[0].startsWith('"Region"'), `pivot export should use the grid's labels: ${pivotLines[0]}`);
			assert(pivotLines.slice(1).every((line) => /^"[A-Za-z ]+","[\d,]+"$/.test(line)) && pivotLines[7].startsWith('"Grand total"'), `pivot rows should be quoted label and count pairs: ${pivotLines.slice(1).join(" | ")}`);
			assert(/^7 current-view rows exported/.test(pivoted.toast), `toast: ${pivoted.toast}`);
		} finally {
			await page.eval("$('exitPivotButton').click(); true");
			await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
		}
	});

	// The harness has the server keep this in a temporary folder: nothing is
	// registered to start on this computer.
	await step("offers to start Gridline at sign-in with the first schedule, off until it is ticked", async () => {
		const folder = startServer.signInFolder;
		const files = () => (fs.existsSync(folder) ? fs.readdirSync(folder) : []);
		await page.eval("localStorage.removeItem('gridline:sign-in-start-offered'); fileMenu('#scheduledExportsButton'); true");
		await page.until("$('scheduledExportsDialog').open && !$('signInStart').hidden", "the switch");
		assert(await page.eval("!$('signInStartOn').checked && /on and awake/.test($('signInStartHint').textContent) && $('signInStartQuit').hidden"), "it is off, and says what is still needed");
		assert(files().length === 0, "nothing is registered before it is ticked");
		await page.eval("$('scheduleName').value = 'Smoke start'; $('scheduleFormat').value = 'csv'; $('scheduleAdd').click(); true");
		await page.until("$('scheduledExportsList').children.length === 1 && /tick “Start Gridline when I sign in/.test($('scheduledExportsStatus').textContent)", "the offer in words");
		assert(await page.eval("$('scheduledExportsList').nextElementSibling === $('signInStart')"), "the switch is under the schedule");
		await page.eval("$('signInStartOn').click(); true");
		await page.until("/starts by itself from the next time/.test($('scheduledExportsStatus').textContent) && $('signInStartOn').checked", "it turned on");
		assert(files().length === 1 && /-background/.test(fs.readFileSync(`${folder}/${files()[0]}`, "utf8")), `one entry, which starts it in the background: ${files()}`);
		await page.eval("$('scheduledExportsClose').click(); fileMenu('#scheduledExportsButton'); true");
		await page.until("$('scheduledExportsDialog').open && $('signInStartOn').checked", "it is still on");
		await page.eval("$('signInStartOn').click(); true");
		await page.until("/no longer starts/.test($('scheduledExportsStatus').textContent)", "it turned off");
		assert(files().length === 0, "the entry is gone");
		const press = (label) => page.eval(`[...$('scheduledExportsList').querySelectorAll('button')].find((b) => b.textContent === '${label}').click(); true`);
		await press("Delete");
		await press("Delete schedule");
		await page.until("$('scheduledExportsList').children.length === 0", "the schedule deleted");
		await page.eval("$('scheduledExportsClose').click(); true");
	});
}

runFeature(import.meta.url, { name, run });
