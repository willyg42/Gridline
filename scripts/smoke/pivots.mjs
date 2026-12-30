// Smoke test: pivots: building, rolling up, filtering, ranking and drilling through.
// Run on its own with: node scripts/smoke/pivots.mjs
import { agreeToPivots, assert, billReads, fresh, helpers, pivotUi, runFeature, step } from "./harness.mjs";

export const name = "pivots";

export async function run(page, baseUrl) {
	await fresh(page, baseUrl);

	await step("keeps automatic pivot updates off for the steps that apply by hand", async () => {
		await page.eval("localStorage.setItem('gridline:pivot-live', 'off'); true");
	});

	await step("the demo, which costs nothing, asks nothing before a very large read", async () => {
		await page.eval("(async () => { const { state } = await import('/app/state.js'); state.scanApproved?.clear(); sessionStorage.removeItem('gridline:scan-approved'); return true; })()");
		await page.until("import('/app/scan-guard.js').then((guard) => ['Building a pivot', 'Column statistics'].every((what) => guard.largeScanQuestion(what) === null))", "no question");
	});

	await step("on an account, asks before the first pivot of a billion-row table, as other whole-table reads do", async () => {
		await billReads(page);
		try {
			// The harness agreed to pivots for the other steps; take that back.
			await page.eval("(async () => { const { state } = await import('/app/state.js'); state.scanApproved?.clear(); sessionStorage.removeItem('gridline:scan-approved'); return true; })()");
			const build = `(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Region", "Row")}; await wait(50); $('applyPivotButton').click(); return true; })()`;
			await page.eval(build);
			await page.until("$('scanDialog').open", "the question before the pivot");
			// The read and its cost lead; what agreeing covers is under Details.
			const text = await page.eval("$('scanDialogText').textContent + ' ' + $('scanDialogDetailsText').textContent");
			assert(/^Building a pivot reads about 1\.2 billion rows in Snowflake/.test(text) && /Continue covers pivots, and changes to them, on this table/.test(text), `the question names the read and what agreeing covers: ${text}`);
			await page.eval("[...$('scanDialog').querySelectorAll('button')].find((b) => b.value === 'cancel').click(); true");
			await page.until("!$('scanDialog').open", "the question closed");
			assert(await page.eval("!$('gridHead').textContent.includes('Region') && !$('pivotPanel').hidden"), "Cancel builds nothing and leaves the panel open");
			await page.eval("$('applyPivotButton').click(); true");
			await page.until("$('scanDialog').open", "the question again");
			await page.eval("$('scanDialogConfirm').click(); true");
			try {
				// A pivot of the whole billion-row demo table; a busy runner can take a while.
				await page.until("!$('pivotBanner').hidden && $('gridHead').textContent.includes('Region')", "the pivot after Continue", 20000);
			} catch (error) {
				// Say where it stopped, so a failure here explains itself.
				const seen = await page.eval("(async () => { const { state } = await import('/app/state.js'); return JSON.stringify({ rows: state.pivot?.rows, draft: state.pivotDraft?.rows, result: Boolean(state.pivotResult), loading: Boolean(state.pivotController && !state.pivotController.signal.aborted), banner: $('pivotBanner').hidden ? null : $('pivotBanner').textContent.trim(), head: $('gridHead').textContent.slice(0, 80), dialog: $('scanDialog').open, sheet: state.activeWorksheetId, body: $('gridBody').textContent.trim().slice(0, 120) }); })()");
				throw new Error(`${error.message}; ${seen}`);
			}
			// Changing the pivot does not ask again.
			await page.eval(`(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Status", "Column")}; await wait(50); $('applyPivotButton').click(); return true; })()`);
			await page.until("$('gridHead').textContent.includes('Total') && !$('scanDialog').open", "the changed pivot, with no question");
			assert(!(await page.eval("$('scanDialog').open")), "a pivot already agreed to does not ask");
			assert(await page.eval("import('/app/scan-guard.js').then((guard) => guard.largeScanQuestion('Column statistics') !== null)"), "agreeing to pivots covers no other kind of read");
			await page.eval("$('exitPivotButton').click(); true");
			await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
		} finally {
			// Whatever happened, the steps after this one build pivots without the question.
			await page.eval("$('scanDialog').open && $('scanDialog').close(); true");
			await billReads(page, false);
			await agreeToPivots(page);
		}
	});

	await step("draws a trend in each row across the pivot's columns, as a line or columns", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const date = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Business date');
			const bucket = date.querySelector('select'); bucket.value = 'month'; fire(bucket, 'change');
			[...date.querySelectorAll('button')].find((b) => b.textContent === 'Column').click();
			${pivotUi.field("Region", "Row")};
			await wait(100); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.includes('Business date (month)') && document.querySelectorAll('#gridBody tr').length > 3", "a Region by month pivot", 30000);
		assert(await page.eval("$('pivotSparkline').ariaDisabled !== 'true' && !$('pivotSparkline').disabled"), "Trend is offered once there is a column field");
		// Scrolled right, the heading of the pinned labels stays on top of the headings scrolling under it.
		const covered = await page.eval("(async () => { $('gridWrap').scrollLeft = 900; await wait(100); const th = document.querySelector('#gridHead th.pivot-row-label'); const box = th.getBoundingClientRect(); const top = document.elementFromPoint(box.left + 30, box.top + box.height / 2); const result = th.contains(top) ? '' : top?.textContent; $('gridWrap').scrollLeft = 0; return result; })()");
		assert(covered === "", `the label heading is not covered by a scrolled heading: ${covered}`);
		await page.eval("$('pivotSparkline').value = 'line'; fire($('pivotSparkline'), 'change'); true");
		await page.until("[...document.querySelectorAll('#gridHead th.pivot-trend-cell')].some((th) => th.textContent.startsWith('Trend · ')) && document.querySelectorAll('#gridBody td.pivot-trend-cell svg polyline').length >= document.querySelectorAll('#gridBody tr').length - 1", "a line in every row, without asking Snowflake again");
		const described = await page.eval("document.querySelector('#gridBody td.pivot-trend-cell').ariaLabel");
		assert(/^From .+ to .+; high .+, low .+/.test(described), `each trend is described in words: ${described}`);
		await page.eval("$('pivotSparkline').value = 'column'; fire($('pivotSparkline'), 'change'); true");
		await page.until("document.querySelectorAll('#gridBody td.pivot-trend-cell svg rect').length > 3 && !document.querySelector('#gridBody td.pivot-trend-cell polyline')", "columns instead of lines");
		await page.eval("$('pivotSparkline').value = ''; fire($('pivotSparkline'), 'change'); true");
		await page.until("!document.querySelector('#gridHead th.pivot-trend-cell')", "no trend column when it is off");
		await page.eval("$('clearPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("compares a pivot with the sales targets table, by region and by month", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			${pivotUi.field("Region", "Row")};
			[...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Net sales').querySelector('input[type=checkbox]').click();
			return true;
		})()`);
		await page.until("[...$('pivotOtherSource').options].some((o) => o.value === 'DEMO.PUBLIC.SALES_TARGETS')", "the targets table offered to compare with");
		await page.eval("$('pivotOtherSource').value = 'DEMO.PUBLIC.SALES_TARGETS'; fire($('pivotOtherSource'), 'change'); true");
		await page.until("[...$('pivotOtherFields').querySelectorAll('.pivot-field')].some((f) => f.textContent === 'Target sales')", "the targets table's number fields");
		const fields = await page.eval("[...$('pivotOtherFields').querySelectorAll('.pivot-field')].map((f) => f.textContent)");
		assert(JSON.stringify(fields) === JSON.stringify(["Target sales", "Target transactions"]), `only its number fields are listed: ${fields}`);
		await page.until("$('pivotOtherHint').textContent === 'Matched: Region with Region.'", "the matched field named");
		await page.eval("[...$('pivotOtherFields').querySelectorAll('.pivot-field')].find((f) => f.textContent === 'Target sales').querySelector('input').click(); $('applyPivotButton').click(); true");
		await page.until("/Sum of Target sales/.test($('gridHead').textContent) && /compared with SALES_TARGETS/.test($('pivotBannerText').textContent) && document.querySelectorAll('#gridBody tr').length >= 6", "Net sales beside Target sales, by region");
		const cells = await page.eval("[...document.querySelectorAll('#gridBody tr')].filter((tr) => !tr.classList.contains('pivot-total-row')).map((tr) => [...tr.querySelectorAll('td.pivot-value')].map((td) => td.textContent))");
		assert(cells.length === 6 && cells.every((row) => row.length === 2 && row.every((text) => /\$[\d,]+/.test(text))), `each region has its sales and its target: ${JSON.stringify(cells)}`);
		// steward (round 34): a Top 3 left the target total with three regions' targets.
		const topped = await page.eval(`(async () => {
			const { state } = await import('/app/state.js');
			const { updatePivotNow } = await import('/app/pivot-panel.js');
			const total = () => state.pivotResult.grandTotal.rows[0]['__from____aggregate__sum__target_sales'];
			const built = async (rowRule) => {
				const before = state.pivotResult;
				if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
				state.pivotDraft.rowRule = rowRule;
				updatePivotNow();
				for (let i = 0; i < 400 && (!state.pivotResult || state.pivotResult === before); i++) await new Promise((done) => setTimeout(done, 50));
				return { total: total(), rows: state.pivotResult.rowTotals.rows.length };
			};
			const whole = total();
			const top = await built({ measureIndex: 0, direction: 'desc', limit: 3 });
			const again = await built(undefined);
			return { whole, top, again };
		})()`);
		assert(topped.top.rows === 3 && topped.top.total === topped.whole && topped.again.rows === 6, `a Top 3 keeps the target total of every region: ${JSON.stringify(topped)}`);
		// steward (round 32): a restricted column was offered here, and each field listed twice once drawn again.
		const offered = await page.eval(`(async () => {
			const { state } = await import('/app/state.js');
			const { refreshPivotPanel } = await import('/app/pivot-panel.js');
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			state.worksheets.push({ id: 'smoke-restricted', name: 'Targets', objects: [{ type: 'connectedTable', source: 'DEMO.PUBLIC.SALES_TARGETS', columnLayout: { restricted: ['target_transactions'] } }] });
			try {
				refreshPivotPanel(); refreshPivotPanel(); await wait(200);
				return [...$('pivotOtherFields').querySelectorAll('.pivot-field')].map((f) => f.textContent).join() + ' | ' + $('pivotOtherHint').textContent;
			} finally { state.worksheets.pop(); refreshPivotPanel(); }
		})()`);
		assert(offered === "Target sales | Matched: Region with Region. Not offered, as restricted: Target transactions.", `only the unrestricted field, once: ${offered}`);
		// By month, and as the % difference from the target.
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const date = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Business date');
			const bucket = date.querySelector('select'); bucket.value = 'month'; fire(bucket, 'change');
			[...date.querySelectorAll('button')].find((b) => b.textContent === 'Column').click(); await wait(50);
			$('pivotMeasures').querySelectorAll('.pivot-measure-settings')[0].click(); await wait(30);
			$('pivotValueShowAs').value = 'percentDiffFromValue'; fire($('pivotValueShowAs'), 'change'); await wait(20);
			const compare = $('pivotValueCompare'); compare.value = [...compare.options].find((o) => o.text === 'Sum of Target sales').value; fire(compare, 'change');
			$('pivotValueDialog').close(); await wait(30);
			return true;
		})()`);
		await page.until("$('pivotOtherHint').textContent === 'Matched: Region with Region, Business date (month) with Month.'", "the month matched with the targets' Month");
		await page.eval("$('applyPivotButton').click(); true");
		await page.until("/Nov 2025 · Sum of Net sales \\(% difference from Sum of Target sales\\)/.test($('gridHead').textContent)", "each month's sales as the % difference from its target", 30000);
		// The first and last months are partial, so short of a whole month's target; the rest land near it.
		const variances = await page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row)')].flatMap((tr) => [...tr.querySelectorAll('td.pivot-value')].filter((td, index) => index % 2 === 0).map((td) => Number.parseFloat(td.textContent.replace('\\u2212', '-'))))");
		const near = variances.filter((value) => Math.abs(value) <= 5);
		assert(near.length >= 60 && near.some((value) => value > 0) && near.some((value) => value < 0), `whole months land within a few percent of target, some over and some under: ${variances.slice(0, 14)}`);
		// A row field the targets do not have, below Region: their values stay on
		// the Region subtotals, and the panel says so.
		await page.eval(`(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Status", "Row")}; await wait(50); return true; })()`);
		await page.until("$('pivotOtherHint').textContent.endsWith('SALES_TARGETS has no Status field, so its values show on the subtotals above Status.')", "the unmatched field named in the panel");
		await page.eval("$('pivotOtherSource').value = ''; fire($('pivotOtherSource'), 'change'); true");
		assert(await page.eval("(async () => !(await import('/app/state.js')).state.pivotDraft.measures.some((measure) => measure.from))()"), "choosing no other table takes its values off");
		await page.eval("$('clearPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("subtotals a pivot cut short from the warehouse, an average too", async () => {
		// Status by day runs to far more rows than a pivot shows, so its
		// statuses are not added up from the rows shown but come from Snowflake.
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			[...field('Status').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			const date = field('Business date'); const bucket = date.querySelector('select'); bucket.value = 'day'; fire(bucket, 'change');
			[...date.querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			field('Labor %').querySelector('input[type=checkbox]').click(); await wait(50);
			$('pivotMeasures').querySelectorAll('.pivot-measure-settings')[0].click(); await wait(30);
			$('pivotValueFunction').value = 'average'; fire($('pivotValueFunction'), 'change'); await wait(30);
			$('pivotValueDialog').close(); await wait(30);
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && /Average of Labor %/.test($('gridHead').textContent) && document.querySelectorAll('#gridBody tr.pivot-parent-row').length >= 1", "a Status by day pivot of the average Labor %", 30000);
		const removeName = await page.eval("($('pivotButton').click(), [...$('pivotMeasures').querySelectorAll('.pivot-measure button')].find((b) => b.textContent === '×')?.getAttribute('aria-label'))");
		assert(removeName === "Remove Average of Labor %", `a value's remove button names the value: ${removeName}`);
		await page.eval("$('pivotFieldSearch').value = 'reg'; fire($('pivotFieldSearch'), 'input'); $('closePivotButton').click(); $('pivotButton').click(); true");
		assert(await page.eval("$('pivotFieldSearch').value === '' && $('pivotFields').querySelectorAll('.pivot-field').length > 3"), "reopening the panel lists every field, not the last search");
		await page.eval("$('closePivotButton').click(); true");
		const parents = await page.eval("[...document.querySelectorAll('#gridBody tr.pivot-parent-row')].map((tr) => tr.querySelector('td.pivot-total-cell')?.textContent)");
		assert(parents.length >= 1 && parents.every((text) => /^\d+(\.\d+)?%$/.test(text || "")), `every status shows its average, not —: ${JSON.stringify(parents)}`);
		await page.eval("$('clearPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("rolls a two-level rows-only pivot up into subtotals, collapses, drills through and reopens", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			for (const name of ['Status', 'Region']) [...field(name).querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			await wait(100); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.includes('Pivot: Status') && document.querySelectorAll('#gridBody tr.pivot-parent-row').length === 3", "three status rows with their region rows");
		const sum = (selector) => page.eval(`[...document.querySelectorAll('${selector}')].reduce((total, td) => total + Number(td.textContent.replace(/[^0-9]/g, '')), 0)`);
		const parentTotal = await sum("#gridBody tr.pivot-parent-row td.pivot-total-cell");
		const leafTotal = await sum("#gridBody tr:not(.pivot-parent-row):not(.pivot-total-row) td.pivot-total-cell");
		assert(parentTotal === 1248395172 && leafTotal === 1248395172, `subtotals and leaves both add up to the demo rows: ${parentTotal} / ${leafTotal}`);
		// Collapse and expand the first status.
		const leafCount = await page.eval("document.querySelectorAll('#gridBody tr:not(.pivot-parent-row):not(.pivot-total-row)').length");
		assert(leafCount > 3, `region rows under the statuses: ${leafCount}`);
		const toggle = "document.querySelector('#gridBody tr.pivot-parent-row .pivot-label button:not(.pivot-drill)').click()";
		await page.eval(toggle + "; true");
		await page.until(`document.querySelectorAll('#gridBody tr:not(.pivot-parent-row):not(.pivot-total-row)').length < ${leafCount}`, "the first status to collapse");
		await page.eval(toggle + "; true");
		await page.until(`document.querySelectorAll('#gridBody tr:not(.pivot-parent-row):not(.pivot-total-row)').length === ${leafCount}`, "the status to expand again");
		// Drilling through a status row opens its rows in a new worksheet; the pivot stays on the first.
		const status = await page.eval("[...document.querySelector('#gridBody tr.pivot-parent-row .pivot-label').querySelectorAll(':scope > span')].pop().textContent");
		await page.eval("document.querySelector('#gridBody tr.pivot-parent-row .pivot-drill').click(); true");
		await page.until(`$('sheetTabs').children.length === 3 && $('pivotBanner').hidden && dataRows().length > 3 && dataRows().every((tr) => tr.querySelector('td[data-column-key=status]').textContent === ${JSON.stringify(status)}) && $('filterChips').textContent.includes(${JSON.stringify(status)})`, "the detail worksheet for that status");
		await page.eval("$('deleteSheetButton').click(); true");
		await page.until("$('deleteWorksheetDialog').open", "the delete confirmation");
		await page.eval("$('confirmDeleteWorksheetButton').click(); true");
		await page.until("$('sheetTabs').children.length === 2 && !$('pivotBanner').hidden && document.querySelectorAll('#gridBody tr.pivot-parent-row').length === 3", "the pivot to still be on the first worksheet");
		// Reopening shows the pivot in force.
		await page.eval("$('pivotPanel').hidden && $('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden", "the pivot panel");
		assert((await page.eval("[...$('pivotRows').querySelectorAll('.pivot-axis-field span')].map((s) => s.textContent)")).join() === "Status,Region", "the panel reopens with the current rows");
		await page.eval("$('clearPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && $('pivotPanel').hidden && dataRows().length > 6 && !$('pivotButton').classList.contains('active')", "the detail grid to return");
	});

	await step("moves pivot fields with the keyboard alone, through each field's menu", async () => {
		await page.eval("(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); return true; })()");
		const open = async (selector, what) => {
			assert(await page.eval(`(() => { const button = ${selector}; button?.focus(); return document.activeElement === button; })()`), `the menu button of ${what} takes focus`);
			await page.press("Enter");
			await page.until("document.activeElement?.closest('[role=menu]')", `the menu of ${what}`);
			assert(await page.eval("(() => { const item = document.activeElement; const box = item.getBoundingClientRect(); return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === item; })()"), `the menu of ${what} is drawn above the panel`);
		};
		const listed = (name) => `[...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === '${name}').querySelector('.pivot-field-menu')`;
		const placed = (place, index) => `$('pivotPanel').querySelector('.pivot-field-menu[data-place="${place}"][data-index="${index}"]')`;
		// choose walks down the open menu to an entry and presses Enter on it.
		const choose = async (label) => {
			for (let presses = 0; presses < 12 && (await page.eval("document.activeElement.textContent")) !== label; presses += 1) await page.press("ArrowDown");
			assert((await page.eval("document.activeElement.textContent")) === label, `the menu offers ${label}`);
			await page.press("Enter");
			await page.until("!document.querySelector('[role=menu].context-menu')", "the menu to close");
		};
		const names = (id) => page.eval(`[...$('${id}').querySelectorAll('.pivot-axis-field > span')].map((s) => s.textContent).join()`);
		assert(await page.eval("(() => { const list = $('pivotFields').getBoundingClientRect(); return [...$('pivotFields').querySelectorAll('.pivot-field-menu')].every((button) => button.getBoundingClientRect().right <= list.right); })()"), "every menu button fits inside the field list");
		await open(listed("Region"), "Region");
		await choose("Add to Rows");
		await open(listed("Status"), "Status");
		await choose("Add to Rows");
		assert((await names("pivotRows")) === "Region,Status", `both rows were added: ${await names("pivotRows")}`);
		assert(await page.eval(`document.activeElement === ${placed("rows", 1)}`), "focus follows the field to its new place");
		await open(placed("rows", 1), "Status in Rows");
		await choose("Move up");
		assert((await names("pivotRows")) === "Status,Region", "Move up reorders the rows");
		await open(placed("rows", 1), "Region in Rows");
		await choose("Move to Columns");
		assert((await names("pivotRows")) === "Status" && (await names("pivotColumns")) === "Region", "a field moves to Columns");
		await open(placed("columns", 0), "Region in Columns");
		await choose("Remove");
		assert((await names("pivotColumns")) === "", "Remove takes it off");
		await open(listed("Net sales"), "Net sales");
		await choose("Add to Values");
		assert((await page.eval("$('pivotMeasures').textContent")).includes("Net sales"), "a field is added to Values");
		await open(listed("Region"), "Region");
		await choose("Add to Filters…");
		assert(await page.eval("$('pivotFilterColumn').selectedOptions[0].textContent === 'Region' && document.activeElement === $('pivotFilterValue')"), "the filter form is ready for a value");
		// Escape closes the menu alone and goes back to its button.
		await open(listed("Region"), "Region");
		await page.press("Escape");
		assert(await page.eval(`!$('pivotPanel').hidden && !document.querySelector('[role=menu].context-menu') && document.activeElement === ${listed("Region")}`), "Escape closes only the menu");
		await page.eval("$('closePivotButton').click(); true");
	});

	await step("lays a pivot out compact or tabular, with subtotals above or below, without another query", async () => {
		await page.eval(`(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Status", "Row")}; ${pivotUi.field("Region", "Row")}; $('applyPivotButton').click(); return true; })()`);
		await page.until("document.querySelectorAll('#gridBody tr.pivot-parent-row').length === 3", "the compact pivot");
		await page.eval("(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); window.pivotCalls = 0; const real = window.fetch; window.restoreFetch = () => { window.fetch = real; }; window.fetch = (url, ...rest) => { if (String(url).includes('/api/v1/pivot')) window.pivotCalls += 1; return real(url, ...rest); }; return true; })()");
		const set = (id, value) => page.eval(`$('${id}').value = '${value}'; fire($('${id}'), 'change'); true`);
		const rows = () => page.eval("[...document.querySelectorAll('#gridBody tr')].map((tr) => ({ kind: tr.className, labels: [...tr.querySelectorAll('.pivot-row-label, .pivot-field-label')].map((td) => [...td.querySelectorAll('.pivot-label > span')].pop()?.textContent ?? td.textContent), total: tr.querySelector('.pivot-total-cell')?.textContent }))");
		const top = await rows();
		assert(top[0].kind === "pivot-parent-row" && top[0].total, `the subtotal starts on the group's row: ${JSON.stringify(top[0])}`);
		await set("pivotSubtotalsAt", "bottom");
		const bottom = await rows();
		const foot = bottom.find((row) => row.kind.includes("pivot-subtotal-row"));
		assert(bottom[0].total === "" && foot.labels[0] === `${top[0].labels[0]} total` && foot.total === top[0].total, `the same subtotal follows the group: ${JSON.stringify([bottom[0], foot])}`);
		await set("pivotLayoutForm", "tabular");
		const tabular = await rows();
		const heads = await page.eval("[...document.querySelectorAll('#gridHead .pivot-row-label, #gridHead .pivot-field-label')].map((th) => th.textContent).join()");
		assert(heads === "Status,Region", `a column per row field: ${heads}`);
		assert(tabular.filter((row) => row.kind === "").every((row) => row.labels.length === 2 && row.labels.every(Boolean)), `every row repeats its labels: ${JSON.stringify(tabular.slice(0, 4))}`);
		const widths = await page.eval("[...document.querySelectorAll('#gridHead tr, #gridBody tr')].map((tr) => tr.children.length)");
		assert(new Set(widths).size === 1, `every row has the same number of cells: ${widths}`);
		// Collapsing still works from the first row of a group.
		await page.eval("document.querySelector('#gridBody .pivot-label button[aria-expanded=true]').click(); true");
		assert((await rows()).length < tabular.length, "a tabular group collapses");
		assert(await page.eval("window.restoreFetch(); window.pivotCalls") === 0, "changing the layout asks Snowflake nothing");
		const rule = await page.eval("(() => { const style = getComputedStyle(document.querySelector('#gridBody tr.pivot-total-row td')); const plain = getComputedStyle(document.querySelector('#gridBody tr:not([class]) td.pivot-total-cell')); return { width: parseFloat(style.borderTopWidth), weight: Number(style.fontWeight), plain: Number(plain.fontWeight) }; })()");
		assert(rule.width >= 1 && rule.weight >= 700 && rule.plain < 600, `the grand total has a rule and weight, not only a shade: ${JSON.stringify(rule)}`);
		await page.eval("$('clearPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("pivots a date column by month and drills into one month", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Business date');
			const bucket = field.querySelector('select'); bucket.value = 'month'; fire(bucket, 'change');
			[...field.querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			await wait(100); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.includes('Business date (month)') && document.querySelectorAll('#gridBody tr').length > 2", "rows by month");
		const labels = await page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row) .pivot-label')].map((l) => l.textContent.replace(/[▶▼↗]/g, '').trim())");
		assert(labels.every((label) => /^[A-Z][a-z]{2} \d{4}$/.test(label)), `every month reads as a month, such as Oct 2025: ${labels.slice(0, 3)}`);
		await page.eval("document.querySelector('#gridBody tr:not(.pivot-total-row) .pivot-drill').click(); true");
		await page.until("$('sheetTabs').children.length === 3 && $('pivotBanner').hidden && dataRows().length > 3 && $('filterChips').textContent.includes('Business date')", "the detail worksheet for that month");
		await page.eval("$('deleteSheetButton').click(); true");
		await page.until("$('deleteWorksheetDialog').open", "the delete confirmation");
		await page.eval("$('confirmDeleteWorksheetButton').click(); true");
		await page.until("$('sheetTabs').children.length === 2 && !$('pivotBanner').hidden", "the pivot to still be on the first worksheet");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("builds a pivot by ticking fields, and unticking removes them", async () => {
		const tick = (name, on) => page.eval(`(() => { const f = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === ${JSON.stringify(name)}); const box = f.querySelector('input[type=checkbox]'); box.checked = ${on}; fire(box, 'change'); return true; })()`);
		const ticked = () => page.eval("[...$('pivotFields').querySelectorAll('.pivot-field')].filter((f) => f.querySelector('input').checked).map((f) => f.querySelector('span').textContent)");
		await page.eval("$('pivotPanel').hidden && $('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden", "the pivot panel");
		await tick("Region", true);
		await tick("Net sales", true);
		assert((await page.eval("[...$('pivotRows').querySelectorAll('.pivot-axis-field span')].map((s) => s.textContent)")).join() === "Region", "ticking a text field adds a row");
		assert((await page.eval("[...$('pivotMeasures').querySelectorAll('.pivot-measure > span')].map((s) => s.textContent)")).join() === "Sum of Net sales", "ticking a number adds a Sum in place of the starting count");
		assert((await ticked()).join() === "Region,Net sales", `the ticked fields: ${await ticked()}`);
		await page.eval("$('applyPivotButton').click(); true");
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.includes('Pivot: Region') && $('gridHead').textContent.includes('Sum of Net sales')", "the pivot with a Sum of Net sales");
		await page.eval("$('pivotPanel').hidden && $('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden", "the pivot panel to reopen");
		await tick("Net sales", false);
		assert((await page.eval("[...$('pivotMeasures').querySelectorAll('.pivot-measure > span')].map((s) => s.textContent)")).join() === "Count of Rows", "unticking a number removes its values");
		await tick("Region", false);
		assert((await page.eval("$('pivotRows').children.length")) === 0 && (await ticked()).length === 0, "unticking a text field removes the row");
		await page.eval("$('clearPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("a sort by a total can be turned off, and new row fields come back in their own order", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			[...field('Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			field('Net sales').querySelector('input[type=checkbox]').click();
			await wait(50); $('applyPivotButton').click(); return true;
		})()`);
		const sumHeading = "[...document.querySelectorAll('#gridHead th.pivot-total-cell')].find((th) => th.textContent.includes('Net sales'))";
		await page.until(`!$('pivotBanner').hidden && Boolean(${sumHeading}) && document.querySelectorAll('#gridBody tr:not(.pivot-total-row)').length === 6`, "a Region pivot with Sum of Net sales", 30000);
		const labels = () => page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row) .pivot-label')].map((l) => l.textContent.replace(/[▶▼↗]/g, '').trim()).join(',')");
		const original = await labels();
		await page.eval(`${sumHeading}.click(); true`);
		await page.until(`${sumHeading}.textContent.includes('↓') && !$('pivotBanner').hidden && document.querySelectorAll('#gridBody tr:not(.pivot-total-row)').length === 6`, "rows sorted by Net sales", 30000);
		const sorted = await labels();
		assert(sorted !== original, `the sort reorders the regions: ${sorted}`);
		// Default row order in the panel turns it off, and the regions come back as they were.
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			$('pivotSortMeasure').value = '-1'; fire($('pivotSortMeasure'), 'change'); await wait(30);
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until(`!${sumHeading}.textContent.includes('↓') && document.querySelectorAll('#gridBody tr:not(.pivot-total-row)').length === 6`, "the sort off", 30000);
		assert(await labels() === original, `the regions are back in their own order: ${await labels()} (was ${original})`);
		// Sorted again, then Status put in place of Region: the statuses come in their own order, unsorted.
		await page.eval(`${sumHeading}.click(); true`);
		await page.until(`${sumHeading}.textContent.includes('↓')`, "sorted again", 30000);
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			field('Region').querySelector('input[type=checkbox]').click(); await wait(30);
			[...field('Status').querySelectorAll('button')].find((b) => b.textContent === 'Row').click(); await wait(30);
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until(`$('pivotBannerText').textContent.includes('Pivot: Status') && document.querySelectorAll('#gridBody tr:not(.pivot-total-row)').length === 3`, "a Status pivot", 30000);
		assert(!(await page.eval(`${sumHeading}.textContent`)).includes("↓"), "the sort made on the regions is not carried to the statuses");
		await page.eval("$('clearPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("shows values as a share of the total, hides totals, and sorts rows by label", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			[...field('Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			[...field('Status').querySelectorAll('button')].find((b) => b.textContent === 'Column').click();
			$('pivotMeasures').querySelectorAll('.pivot-measure-settings')[0].click(); await wait(20);
			$('pivotValueShowAs').value = 'percentOfGrand'; fire($('pivotValueShowAs'), 'change'); $('pivotValueDialog').close(); await wait(30);
			$('pivotGrandTotalColumn').checked = false; fire($('pivotGrandTotalColumn'), 'change');
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && document.querySelector('#gridBody tr:last-child').textContent.includes('Grand total')", "the pivot with shares");
		const head = await page.eval("[...document.querySelectorAll('#gridHead tr:not(.pivot-band) th')].map((th) => th.textContent)");
		assert(!head.some((text) => text.startsWith("Total")) && head.some((text) => text.includes("% of grand total")), `no total column, and headings say how values are shown: ${head}`);
		const shares = await page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row) td.pivot-value')].map((td) => td.textContent).filter((text) => text !== '—')");
		assert(shares.length > 3 && shares.every((text) => /%$/.test(text)), `values are percentages: ${shares.slice(0, 4)}`);
		const labels = () => page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row) .pivot-label')].map((l) => l.textContent.replace(/[▶▼↗]/g, '').trim())");
		const original = await labels();
		await page.eval("document.querySelector('#gridHead th.pivot-row-label').click(); true");
		await page.until("document.querySelector('#gridHead th.pivot-row-label').textContent.includes('↓') === false && document.querySelector('#gridHead th.pivot-row-label').textContent.includes('↑')", "the heading to sort ascending");
		const ascending = await labels();
		assert(JSON.stringify(ascending) === JSON.stringify([...original].sort((a, b) => a.localeCompare(b))), `rows ascend by label: ${ascending}`);
		await page.eval("document.querySelector('#gridHead th.pivot-row-label').click(); true");
		await page.until("document.querySelector('#gridHead th.pivot-row-label').textContent.includes('↓')", "the heading to sort descending");
		assert(JSON.stringify(await labels()) === JSON.stringify([...ascending].reverse()), "rows descend by label");
		// Turning off the grand total row removes it, and the sort survives reopening.
		await page.eval("$('pivotPanel').hidden && $('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden", "the pivot panel");
		await page.eval("$('pivotGrandTotalRow').checked = false; fire($('pivotGrandTotalRow'), 'change'); $('applyPivotButton').click(); true");
		await page.until("!$('pivotBanner').hidden && !document.querySelector('#gridBody').textContent.includes('Grand total') && document.querySelector('#gridHead th.pivot-row-label').textContent.includes('↓')", "the pivot without a grand total row, still sorted");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("colours a pivot's cells by a rule, ranking every value cell and leaving totals plain", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			${pivotUi.field("Region", "Row")}; ${pivotUi.field("Business date", "Column")};
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && document.querySelector('#gridBody tr:last-child').textContent.includes('Grand total')", "the pivot of Region by month");
		await page.eval(`(async () => {
			$('conditionalFormatButton').click(); await wait(50);
			$('conditionalColumn').value = $('conditionalColumn').options[0].value;
			$('conditionalCondition').value = 'top'; fire($('conditionalCondition'), 'change');
			$('conditionalCount').value = '1'; $('conditionalStyle').value = 'green';
			$('conditionalRuleForm').requestSubmit(); return true;
		})()`);
		const painted = "[...document.querySelectorAll('#gridBody td.pivot-value.conditional-format')]";
		await page.until(`${painted}.length >= 1`, "the largest value cell to be coloured");
		const seen = await page.eval(`(() => {
			const values = [...document.querySelectorAll('#gridBody td[data-rule-column]')].filter((td) => td.dataset.ruleColumn === $('conditionalColumn').options[0].value).map((td) => Number(td.dataset.value)).filter(Number.isFinite);
			const marked = ${painted};
			return { largest: Math.max(...values), cells: values.length, marked: marked.map((td) => Number(td.dataset.value)), totals: marked.filter((td) => td.closest('.pivot-total-row') || td.classList.contains('pivot-total-cell')).length, option: $('conditionalColumn').options[0].textContent };
		})()`);
		// The demo repeats its rows, so cells can tie for the largest: each tie is coloured.
		assert(seen.marked.length >= 1 && seen.marked.length < seen.cells && seen.marked.every((value) => value === seen.largest) && seen.totals === 0 && /Count|Sum/.test(seen.option), `Top 1 colours the largest body cell, not a total: ${JSON.stringify(seen)}`);
		// The rule is the pivot worksheet's: leaving the pivot keeps the data plain.
		await page.eval("$('clearConditionalRulesButton').click(); true");
		await page.until(`${painted}.length === 0`, "clearing the rules to clear the colours");
		await page.eval("$('closeConditionalFormatButton').click(); $('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("sums a balance at its last date and divides one sum by another", async () => {
		const dialog = await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			[...field('Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			$('pivotMeasures').querySelectorAll('.pivot-measure-settings')[0].click(); await wait(20);
			const seen = { countHidesRule: $('pivotValueTimeRuleLabel').hidden };
			$('pivotValueFunction').value = 'sum'; fire($('pivotValueFunction'), 'change');
			$('pivotValueColumn').value = 'net_sales'; fire($('pivotValueColumn'), 'change');
			seen.sumShowsRule = !$('pivotValueTimeRuleLabel').hidden;
			seen.dateHiddenUntilRule = $('pivotValueTimeColumnLabel').hidden;
			$('pivotValueTimeRule').value = 'last'; fire($('pivotValueTimeRule'), 'change');
			seen.dateShown = !$('pivotValueTimeColumnLabel').hidden && $('pivotValueTimeColumn').value === 'business_date';
			seen.name = $('pivotValueName').placeholder;
			$('pivotValueDialog').close(); await wait(20);
			$('addPivotMeasureButton').click(); document.querySelector('[role=menu][aria-label="Add a value"] .menu-item').click(); await wait(20);
			const settings = $('pivotMeasures').querySelectorAll('.pivot-measure-settings');
			settings[settings.length - 1].click(); await wait(20);
			$('pivotValueFunction').value = 'ratio'; fire($('pivotValueFunction'), 'change');
			$('pivotValueColumn').value = 'net_sales'; fire($('pivotValueColumn'), 'change');
			$('pivotValueDenominator').value = 'transactions'; fire($('pivotValueDenominator'), 'change');
			seen.ratioShowsDivisor = !$('pivotValueDenominatorLabel').hidden && $('pivotValueTimeRuleLabel').hidden;
			seen.ratioName = $('pivotValueName').placeholder;
			$('pivotValueDialog').close(); await wait(20);
			$('applyPivotButton').click(); return seen;
		})()`);
		assert(dialog.countHidesRule && dialog.sumShowsRule && dialog.dateHiddenUntilRule && dialog.dateShown && dialog.ratioShowsDivisor, `the dialog shows each field when it applies: ${JSON.stringify(dialog)}`);
		assert(dialog.name === "Sum of Net sales (last date)" && dialog.ratioName === "Net sales per Transactions", `default names: ${dialog.name} / ${dialog.ratioName}`);
		await page.until("!$('pivotBanner').hidden && [...document.querySelectorAll('#gridHead th')].some((th) => th.textContent.includes('per Transactions'))", "the pivot with a closing balance and a ratio", 30000);
		const totals = await page.eval("[...document.querySelector('#gridBody tr:last-child').querySelectorAll('td.pivot-value')].map((td) => td.textContent)");
		assert(totals.length >= 2 && totals.every((text) => /\d/.test(text)), `the grand total row has both values: ${totals}`);
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("counts the distinct values of a text field and finds a median", async () => {
		const seen = await page.eval(`(async () => {
			// Clearing closes the panel; open it again on an empty pivot.
			$('clearPivotButton').click(); await wait(50);
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			[...field('Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			$('pivotMeasures').querySelectorAll('.pivot-measure-settings')[0].click(); await wait(20);
			$('pivotValueFunction').value = 'distinct'; fire($('pivotValueFunction'), 'change');
			const offersText = [...$('pivotValueColumn').options].some((option) => option.value === 'status');
			$('pivotValueColumn').value = 'status'; fire($('pivotValueColumn'), 'change');
			const name = $('pivotValueName').placeholder;
			$('pivotValueDialog').close(); await wait(20);
			$('addPivotMeasureButton').click(); document.querySelector('[role=menu][aria-label="Add a value"] .menu-item').click(); await wait(20);
			const settings = $('pivotMeasures').querySelectorAll('.pivot-measure-settings');
			settings[settings.length - 1].click(); await wait(20);
			$('pivotValueFunction').value = 'median'; fire($('pivotValueFunction'), 'change');
			$('pivotValueColumn').value = 'transactions'; fire($('pivotValueColumn'), 'change');
			$('pivotValueDialog').close(); await wait(20);
			$('applyPivotButton').click(); return { offersText, name };
		})()`);
		assert(seen.offersText && seen.name === "Distinct count of Status", `a distinct count takes a text field: ${JSON.stringify(seen)}`);
		await page.until("!$('pivotBanner').hidden && [...document.querySelectorAll('#gridHead th')].some((th) => th.textContent.includes('Median of Transactions'))", "the pivot with a distinct count and a median");
		const rows = await page.eval("[...document.querySelectorAll('#gridBody tr')].map((tr) => [...tr.querySelectorAll('td.pivot-value')].map((td) => td.textContent))");
		// Regions and statuses take turns together (every sixth row is the same
		// pair), so each region has one status, and the whole table has three:
		// the total is the table's distinct count, not the regions' added up.
		const distinct = rows.map(([value]) => value);
		assert(distinct.length === 7 && distinct.slice(0, 6).every((value) => value === "1") && distinct[6] === "3", `one status per region, three in all: ${JSON.stringify(rows)}`);
		assert(rows.every(([, median]) => Number(median.replace(/,/g, "")) > 800 && Number(median.replace(/,/g, "")) < 3300), `a median between the smallest and largest transactions: ${JSON.stringify(rows)}`);
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("selects pivot cells, adds them up in the status bar and copies them", async () => {
		await page.eval(`(async () => {
			$('clearPivotButton').click(); await wait(50);
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			[...field('Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && document.querySelectorAll('#gridBody td.pivot-value').length >= 6", "a Region pivot");
		const seen = await page.eval(`(() => {
			const values = [...document.querySelectorAll('#gridBody td.pivot-value')];
			values[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
			document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
			$('gridWrap').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true, cancelable: true }));
			const picked = document.querySelectorAll('#gridBody td.range-selected').length;
			const summary = $('selectionSummary').textContent;
			// The formula bar shows the active pivot cell, and can't be typed into.
			const bar = { value: $('formulaValue').value, readOnly: $('formulaValue').readOnly, shown: $('formulaValue').getBoundingClientRect().height > 0, reference: $('cellReference').value };
			const data = new DataTransfer();
			const copy = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data });
			$('gridWrap').dispatchEvent(copy);
			const first = Number(values[0].dataset.value), second = Number(values[1].dataset.value);
			return { picked, summary, bar, copied: data.getData('text/plain'), shown: [values[0].textContent, values[1].textContent], numbers: [values[0].dataset.value, values[1].dataset.value].map((value) => String(Number(Number(value).toPrecision(15)))), second, sum: first + second };
		})()`);
		assert(seen.bar.readOnly && seen.bar.value === seen.shown[1].trim(), `the formula bar shows the active value as shown, read-only: ${JSON.stringify(seen.bar)} (${seen.shown[1]})`);
		assert(seen.bar.shown && /^[A-Z]+2:[A-Z]+3$/.test(seen.bar.reference), `the formula bar is on screen and the name box names the block from its headings: ${JSON.stringify(seen.bar)}`);
		assert(seen.picked === 2, `two cells picked: ${JSON.stringify(seen)}`);
		assert(seen.summary.startsWith("Count 2") && seen.summary.includes(`Sum ${seen.sum.toLocaleString("en-US")}`), `the status bar adds them up: ${seen.summary} (${seen.sum})`);
		assert(seen.copied === seen.numbers.join("\n"), `the copy is the cells' plain numbers: ${JSON.stringify(seen.copied)} (${JSON.stringify(seen.numbers)})`);
		const typed = await page.eval("$('gridWrap').dispatchEvent(new KeyboardEvent('keydown', { key: '5', bubbles: true, cancelable: true })); $('toast').textContent");
		assert(/can't be typed in/.test(typed), `typing into a pivot says why nothing changes: ${typed}`);
		// Right-click a value: copy it, sort the rows by it; right-click a label: sort by label.
		const menuOn = (selector) => page.eval(`(() => {
			const cell = document.querySelector(${JSON.stringify(selector)});
			const at = cell.getBoundingClientRect();
			cell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: at.left + 5, clientY: at.top + 5 }));
			const menu = document.querySelector('[role=menu][aria-label="Pivot cell actions"]');
			return menu ? [...menu.querySelectorAll('.menu-item')].map((item) => item.textContent + (item.disabled || item.getAttribute('aria-disabled') === 'true' ? ' (off)' : '')) : null;
		})()`);
		const choose = (label) => page.eval(`[...document.querySelectorAll('[role=menu][aria-label="Pivot cell actions"] .menu-item')].find((item) => item.textContent === ${JSON.stringify(label)}).click(); true`);
		const valueMenu = await menuOn("#gridBody tr:nth-child(3) td.pivot-value");
		assert(JSON.stringify(valueMenu) === JSON.stringify(["Copy", "Copy with headers", "Copy as shown", "Copy as shown with headers", "Sort largest to smallest", "Sort smallest to largest", "Show the rows behind this", "Number format…", "Conditional formatting…", "Value field settings…", "New note…", "Update pivot", "Email this pivot…", "Pivot settings…"]), `a value cell's menu: ${JSON.stringify(valueMenu)}`);
		assert(await page.eval("document.querySelector('#gridBody tr:nth-child(3) td.pivot-value').classList.contains('active-cell')"), "the right-clicked cell is selected");
		await choose("Copy");
		// A scripted click carries no user gesture, so the browser may refuse the copy
		// and the menu then says to press Ctrl+C; a real click copies the cell.
		await page.until("/1 cell copied from the pivot|Press Ctrl\\+C to copy/.test($('toast').textContent)", "Copy from the menu copies the cell, or says how");
		// Formatting is a right-click away: the value's number format, and colour rules.
		await menuOn("#gridBody tr:nth-child(2) td.pivot-value");
		await choose("Number format…");
		await page.until("!$('pivotPanel').hidden && document.activeElement === $('pivotValueFormat')", "Number format… opens the value's format list");
		await page.eval("$('closePivotButton').click(); true");
		await page.until("$('pivotPanel').hidden", "the Pivot panel closed");
		await menuOn("#gridBody tr:nth-child(2) td.pivot-value");
		await choose("Conditional formatting…");
		await page.until("!$('conditionalFormatPanel').hidden", "Conditional formatting… opens the rules panel");
		await page.eval("$('closeConditionalFormatButton').click(); true");
		await page.until("$('conditionalFormatPanel').hidden", "the rules panel closed");
		await menuOn("#gridBody tr:nth-child(2) td.pivot-value");
		await choose("Sort largest to smallest");
		const ordered = "(() => { const v = [...document.querySelectorAll('#gridBody tr:not(.pivot-total-row) td.pivot-value')].map((c) => Number(c.dataset.value)); return v.length > 3 && v.every((x, i) => !i || v[i - 1] >= x); })()";
		await page.until(`!$('pivotBanner').hidden && ${ordered}`, "rows largest first");
		const sortedMenu = await menuOn("#gridBody tr:nth-child(2) td.pivot-value");
		assert(sortedMenu.includes("Sort largest to smallest (off)"), `the current order is not offered again: ${JSON.stringify(sortedMenu)}`);
		await page.eval("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true");
		const labelMenu = await menuOn("#gridBody tr:nth-child(2) td.pivot-row-label");
		assert(labelMenu[1] === "Copy with headers" && labelMenu[2] === "Copy as shown" && labelMenu[3] === "Copy as shown with headers" && labelMenu[4] === "Sort A to Z" && labelMenu[5] === "Sort Z to A", `a label's menu sorts by label: ${JSON.stringify(labelMenu)}`);
		await choose("Sort Z to A");
		const descending = "(() => { const v = [...document.querySelectorAll('#gridBody tr:not(.pivot-total-row) td.pivot-row-label')].map((c) => c.textContent.replace('↗', '').trim()); return v.length > 3 && v.every((x, i) => !i || v[i - 1].localeCompare(x) >= 0); })()";
		await page.until(`!$('pivotBanner').hidden && ${descending}`, "rows Z to A");
		// A note on a value stays on that value when the rows are sorted again.
		const noted = await page.eval("document.querySelector('#gridBody tr:nth-child(2) td.pivot-row-label').textContent.replace('↗', '').trim()");
		await menuOn("#gridBody tr:nth-child(2) td.pivot-value");
		await choose("New note…");
		await page.until("$('noteDialog').open && /^New note on /.test($('noteTitle').textContent)", "New note… opens the note editor on the value");
		await page.eval("$('noteText').value = 'Owner follows this up'; $('noteForm').requestSubmit(); true");
		await page.until("!$('noteDialog').open && document.querySelectorAll('#gridBody td.pivot-value.has-note').length === 1", "the value marked as having a note");
		await menuOn("#gridBody tr:nth-child(2) td.pivot-row-label");
		await choose("Sort A to Z");
		const notedRow = "[...document.querySelectorAll('#gridBody td.pivot-value.has-note')].map((c) => c.parentElement.querySelector('td.pivot-row-label')?.textContent.replace('↗', '').trim())";
		await page.until(`${notedRow}.length === 1 && ${notedRow}[0] === ${JSON.stringify(noted)} && document.querySelector('#gridBody tr:nth-child(2) td.pivot-row-label').textContent.replace('↗', '').trim() !== ${JSON.stringify(noted)}`, "the note still on its value after the rows are sorted again");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
		await page.eval("smokePick(0, 0); true");
		await page.until("!$('formulaValue').readOnly && $('formulaValue').value === cellText(0, 0)", "the formula bar typeable again, on the grid's cell");
	});

	await step("updates the pivot by itself while fields change, until that is turned off", async () => {
		await page.eval("localStorage.setItem('gridline:pivot-live', 'on'); true");
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			[...field('Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			return true;
		})()`);
		assert(await page.eval("$('pivotLive').checked"), "the panel shows automatic updates on");
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.includes('Pivot: Region') && !$('pivotPanel').hidden", "the pivot to appear with no Apply click, panel still open");
		await page.eval("[...[...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Status').querySelectorAll('button')].find((b) => b.textContent === 'Column').click(); true");
		await page.until("$('pivotBannerText').textContent.includes('Pivot: Region by Status')", "the status column to appear by itself");
		// Turning it off stops the updates; Update applies by hand.
		await page.eval("$('pivotLive').checked = false; fire($('pivotLive'), 'change'); true");
		assert(await page.eval("$('applyPivotButton').textContent") === "Update", "the button says Update when updates are manual");
		await page.eval("document.querySelector('#pivotColumns .pivot-axis-field button[title^=Remove]').click(); true");
		await page.eval("new Promise((resolve) => setTimeout(resolve, 1600)).then(() => true)");
		assert((await page.eval("$('pivotBannerText').textContent")).includes("Pivot: Region by Status"), "nothing ran while updates were off");
		await page.eval("$('applyPivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden && $('pivotBannerText').textContent.includes('Pivot: Region') && !$('pivotBannerText').textContent.includes('by Status')", "Update to apply the change, the panel still open");
		await page.eval("$('exitPivotButton').click(); localStorage.setItem('gridline:pivot-live', 'off'); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("narrows a pivot with its own filter and drills through with it, then removes the filter", async () => {
		await page.eval("localStorage.setItem('gridline:pivot-live', 'on'); true");
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			[...[...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && document.querySelectorAll('#gridBody .pivot-row-label').length > 2", "the pivot by region");
		await page.eval(`(async () => {
			$('pivotFilterColumn').value = 'region'; fire($('pivotFilterColumn'), 'change');
			$('pivotFilterOperator').value = 'equals'; fire($('pivotFilterOperator'), 'change');
			$('pivotFilterValue').value = 'Central';
			$('addPivotFilterButton').click();
			return true;
		})()`);
		assert((await page.eval("$('pivotFilterList').textContent")).includes("Central"), "the filter shows as a chip");
		await page.until("$('pivotBannerText').textContent.includes('Only rows matching Region Equals Central') && [...document.querySelectorAll('#gridBody tr:not(.pivot-total-row) .pivot-label span:last-of-type')].map((n) => n.textContent).join() === 'Central'", "only Central to remain in the pivot");
		// Value suggestions cover the rows the pivot does: with Region = Central,
		// Status offers only the statuses found in Central, while Region still
		// offers every region, since a filter's own column does not narrow it.
		const suggested = "[...$('pivotFilterSuggestions').options].map((option) => option.value).sort().join()";
		await page.eval("$('pivotFilterColumn').value = 'status'; fire($('pivotFilterColumn'), 'change'); true");
		await page.until(`${suggested} === 'On plan'`, "only Central's status to be suggested");
		await page.eval("$('pivotFilterColumn').value = 'region'; fire($('pivotFilterColumn'), 'change'); true");
		await page.until(`${suggested} === 'Central,Midwest,Northeast,Southeast,Southwest,West'`, "every region to be suggested for the Region filter");
		await page.eval("document.querySelector('#pivotFilterList .pivot-filter-chip button').click(); true");
		await page.until("!$('pivotBannerText').textContent.includes('Only rows matching Region Equals Central') && document.querySelectorAll('#gridBody .pivot-row-label').length > 3", "all regions to return when the filter is removed");
		await page.eval("$('exitPivotButton').click(); localStorage.setItem('gridline:pivot-live', 'off'); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("inserts a pivot on a worksheet of its own and leaves the data worksheet as it was", async () => {
		await page.eval("$('filterChips').textContent; true");
		await page.eval("$('pivotPanel').hidden && $('pivotButton').click(); true");
		await page.until("$('sheetTabs').children.length === 2 && !$('pivotPanel').hidden && $('sheetTabs').querySelector('.active').textContent.trim().startsWith('Pivot')", "a Pivot worksheet with its panel open");
		// Before any field is chosen the new sheet asks for fields, not the table's rows,
		// and keeps asking with the panel closed; its button opens the panel again.
		await page.until("/Choose fields in the Pivot panel/.test(document.querySelector('#gridBody .pivot-pending')?.textContent || '') && dataRows().length === 0 && $('pivotBannerText').textContent === 'Pivot: no fields yet'", "a prompt for fields instead of rows");
		// In a narrow window the prompt wraps beside the docked panel, its button in view.
		await page.send("Emulation.setDeviceMetricsOverride", { width: 1000, height: 800, deviceScaleFactor: 1, mobile: false });
		try {
			await page.until("(() => { const wrap = $('gridWrap'); const button = document.querySelector('#gridBody .pivot-pending button').getBoundingClientRect(); return wrap.scrollWidth <= wrap.clientWidth + 1 && button.right <= wrap.getBoundingClientRect().right && button.right <= $('pivotPanel').getBoundingClientRect().left; })()", "the prompt and its button in view beside the panel at 1000 pixels wide");
		} finally {
			await page.send("Emulation.clearDeviceMetricsOverride");
		}
		await page.eval("$('closePivotButton').click(); true");
		await page.until("$('pivotPanel').hidden && /Choose fields/.test(document.querySelector('#gridBody .pivot-pending')?.textContent || '') && $('sheetTabs').children.length === 2", "the prompt stays with the panel closed");
		await page.eval("document.querySelector('#gridBody .pivot-pending button').click(); true");
		await page.until("!$('pivotPanel').hidden && $('sheetTabs').children.length === 2", "Choose fields opens the panel on the same sheet");
		await page.eval(`(async () => { ${"[...[...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click()"}; $('applyPivotButton').click(); return true; })()`);
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.includes('Pivot: Region')", "the pivot on the new worksheet");
		// The data worksheet is untouched: no pivot, its rows still there.
		await page.eval("$('sheetTabs').children[0].click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6 && $('sheetTabs').children[0].classList.contains('active')", "the data worksheet without a pivot");
		await page.eval("dropExtraSheets()");
	});

	await step("keeps the ten largest rows with Top 10 on a row field, and raises the cell limit", async () => {
		await page.eval("localStorage.setItem('gridline:pivot-live', 'on'); true");
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			[...[...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Restaurant').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && document.querySelectorAll('#gridBody tr:not(.pivot-total-row) .pivot-label').length > 10", "more than ten restaurants");
		await page.eval("document.querySelector('#pivotRows .pivot-top').click(); true");
		await page.until("$('pivotBannerText').textContent.includes('Top 10') && document.querySelectorAll('#gridBody tr:not(.pivot-total-row) .pivot-label').length === 10", "ten rows with the ranking");
		assert(await page.eval("document.querySelector('#pivotRows .pivot-top').classList.contains('active')"), "the action shows it is on");
		await page.eval("document.querySelector('#pivotRows .pivot-top').click(); true");
		await page.until("!$('pivotBannerText').textContent.includes('Top 10') && document.querySelectorAll('#gridBody tr:not(.pivot-total-row) .pivot-label').length > 10", "all rows again");
		await page.eval("$('pivotLeafLimit').value = '2000'; fire($('pivotLeafLimit'), 'change'); true");
		await page.until("$('pivotHint').textContent.includes('at most 2,000 pivot cells')", "the hint to state the raised limit");
		await page.eval("$('exitPivotButton').click(); localStorage.setItem('gridline:pivot-live', 'off'); true");
	});

	await step("ranks an inner row field within each member of the field above", async () => {
		// Status → Business date by month: every status has all 13 months of the demo data.
		await page.eval("localStorage.setItem('gridline:pivot-live', 'on'); true");
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const row = (name) => [...[...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name).querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			row('Status'); await wait(50); row('Business date'); await wait(50);
			const bucket = $('pivotRows').querySelectorAll('.pivot-bucket')[0];
			bucket.value = 'month'; fire(bucket, 'change');
			return true;
		})()`);
		const labels = "document.querySelectorAll('#gridBody tr:not(.pivot-total-row) .pivot-label').length";
		await page.until(`!$('pivotBanner').hidden && ${labels} === 42`, "three statuses with 13 months each");
		// A date row has no Top 10 button (it would cut a trend); the ranking
		// section still ranks the months, and the button then shows it is on.
		assert(await page.eval("$('pivotRows').querySelectorAll('.pivot-top').length === 1"), "no Top 10 on the month row");
		await page.eval(`(() => {
			$('pivotRankingDetails').open = true;
			$('pivotSortMeasure').value = '0'; $('pivotSortDirection').value = 'desc';
			$('pivotRankField').value = [...$('pivotRankField').options].find((o) => o.text.startsWith('Business date') && o.text.includes(' in each Status')).value;
			$('pivotRankLimit').value = '10'; fire($('pivotRankLimit'), 'change');
			return true;
		})()`);
		await page.until(`/Top 10 .* in each Status/.test($('pivotBannerText').textContent) && ${labels} === 33`, "the ten largest months in each status");
		const covers = await page.eval("({ groups: [...document.querySelectorAll('#gridBody tr.pivot-parent-row td.pivot-row-label')].map((cell) => cell.textContent), total: document.querySelector('#gridBody tr.pivot-total-row .pivot-row-label').textContent, banner: $('pivotBannerText').textContent, foot: $('visibleRows').textContent })");
		assert(covers.groups.length === 3 && covers.groups.every((text) => /total of rows shown/.test(text)) && covers.total === "Total of all rows" && /subtotals only the rows shown/.test(covers.banner), `each total says which rows it covers: ${JSON.stringify(covers)}`);
		assert(covers.foot === "33 values", `the footer counts the values: ${covers.foot}`);
		const buttons = await page.eval("[...$('pivotRows').querySelectorAll('.pivot-top')].map((b) => b.classList.contains('active'))");
		assert(!buttons[0] && buttons[1], `only the ranked field's Top 10 is on: ${buttons}`);
		assert(await page.eval("$('pivotRankField').value === $('pivotRows').children[1].dataset.key || $('pivotRankField').selectedOptions[0].textContent.includes('in each Status')"), "the ranking section names the ranked field");
		// Any number of rows, up to 100; more is refused beside the box and changes nothing.
		await page.eval("$('pivotRankLimit').value = '101'; fire($('pivotRankLimit'), 'change'); true");
		assert(await page.eval("$('pivotRankLimit').validity.rangeOverflow && import('/app/state.js').then(({ state }) => state.pivotDraft.rowRule.limit === 10)"), "101 rows are refused");
		await page.eval("$('pivotRankLimit').value = '3'; fire($('pivotRankLimit'), 'change'); true");
		await page.until(`${labels} === 12`, "three months in each status");
		await page.eval("$('pivotRows').querySelectorAll('.pivot-top')[0].click(); true");
		await page.until(`/Top 3 Status by /.test($('pivotBannerText').textContent) && ${labels} === 42`, "ranking the outer field keeps every month of the kept statuses");
		assert(await page.eval("!document.querySelector('#gridBody .pivot-covers')"), "whole statuses need no such words");
		await page.eval("$('pivotRows').querySelectorAll('.pivot-top')[0].click(); true");
		await page.until(`!/Top/.test($('pivotBannerText').textContent) && ${labels} === 42`, "every row again");
		await page.eval("$('exitPivotButton').click(); localStorage.setItem('gridline:pivot-live', 'off'); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("drags fields into Values and names a value", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			${pivotUi.field("Region", "Row")};
			const drag = (name) => {
				const field = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
				field.dispatchEvent(new DragEvent('dragstart', { bubbles: true }));
				$('pivotValuesZone').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true }));
			};
			drag('Net sales'); await wait(50); drag('Status'); await wait(50);
			return true;
		})()`);
		const values = await page.eval(pivotUi.measures);
		assert(values.map((value) => `${value.fn}:${value.column}`).join() === "sum:net_sales,count:status", `the first value takes the starting count's place; a number is summed and a text field counted: ${JSON.stringify(values)}`);
		// Name the sum in its settings; the name replaces "Sum of Net sales" everywhere.
		await page.eval(`(async () => {
			document.querySelectorAll('#pivotMeasures .pivot-measure-settings')[0].click(); await wait(50);
			$('pivotValueName').value = 'Revenue'; fire($('pivotValueName'), 'input');
			$('pivotValueDone').click(); await wait(50);
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && [...document.querySelectorAll('#gridHead th')].some((th) => th.textContent.startsWith('Revenue'))", "the grid to show the value's name");
		const heads = await page.eval("[...document.querySelectorAll('#gridHead tr:not(.pivot-band) th')].map((th) => th.textContent)");
		assert(heads.some((text) => /^Count of Status/.test(text)) && !heads.some((text) => /Sum of Net sales/.test(text)), `the name replaces the default heading: ${heads}`);
		assert(await page.eval("$('pivotValueName').placeholder") === "Sum of Net sales", "the name box shows the default name until one is typed");
		// The workbook is saved a moment after a change.
		await page.until(`window.GridlineWorkbookStore.getItem('snowflake-spreadsheet:workbook-v2').then((text) => JSON.stringify(JSON.parse(text).worksheets.flatMap((sheet) => sheet.objects).find((object) => object.view?.pivot?.measures?.length)?.view.pivot.measures.map((measure) => measure.name || '')) === '["Revenue",""]')`, "the name saved with the workbook");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("pivots with only rows, then with only columns", async () => {
		const build = (axis) => page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Region');
			[...field.querySelectorAll('button')].find((b) => b.textContent === '${axis}').click();
			await wait(100); $('applyPivotButton').click(); return true;
		})()`);
		await build("Row");
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.includes('Pivot: Region') && document.querySelectorAll('#gridBody tr').length > 3 && document.querySelector('#gridBody tr:last-child').textContent.includes('Grand total')", "a rows-only pivot: one row per region and a grand total");
		const rowsOnlyHeaders = await page.eval("[...document.querySelectorAll('#gridHead tr:not(.pivot-band) th')].map((th) => th.textContent)");
		assert(rowsOnlyHeaders.length === 3 && !rowsOnlyHeaders.some((text) => text.startsWith('Total')), `one value column, no Total block: ${rowsOnlyHeaders}`);
		const grand = await page.eval("[...document.querySelectorAll('#gridBody tr:last-child td')].map((td) => td.textContent.replace(/[^0-9]/g, ''))");
		assert(grand[2] === '1248395172', `the grand total covers the demo rows: ${grand}`);
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
		await build("Column");
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.includes('Pivot: by Region') && document.querySelectorAll('#gridBody tr').length === 1", "a columns-only pivot: a single row of totals");
		assert((await page.eval("document.querySelector('#gridBody tr .pivot-label').textContent")).includes('Total'), "the one row is labelled Total");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("groups a number into bands from its menu, refuses too many, and lists them in order", async () => {
		await page.eval(`(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Net sales", "Row")}; await wait(50); $('pivotPanel').querySelector('.pivot-field-menu[data-place="rows"]').click(); await wait(50); [...document.querySelectorAll('[role=menu] [role=menuitem]')].find((item) => item.textContent.startsWith('Group into bands')).click(); return true; })()`);
		await page.until("$('numberBandsDialog').open && Number($('numberBandsBy').value) > 0 && /runs from \\$[\\d,]+/.test($('numberBandsRange').textContent) && !/loaded rows/.test($('numberBandsRange').textContent)", "a step suggested from the column's range");
		const group = (by, start, end) => page.eval(`(() => { for (const [id, value] of [['numberBandsBy', '${by}'], ['numberBandsStart', '${start}'], ['numberBandsEnd', '${end}']]) { $(id).value = value; fire($(id), 'input'); } $('numberBandsForm').requestSubmit(); return true; })()`);
		await group("1", "", "");
		assert(await page.eval("$('numberBandsDialog').open && /more than the 1,000/.test($('numberBandsHint').textContent)"), "too many bands are refused");
		await group("$5,000", "20000", "38000");
		await page.until("!$('numberBandsDialog').open && $('pivotRows').textContent.includes('Net sales (by $5,000 from $20,000 to $38,000)')", "the grouping on the field");
		await page.eval("$('applyPivotButton').click(); true");
		await page.until("!$('pivotBanner').hidden && document.querySelector('#gridBody .pivot-row-label')?.textContent.startsWith('Under $20,000')", "the bands");
		const bands = await page.eval("[...document.querySelectorAll('#gridBody .pivot-row-label')].map((cell) => cell.textContent.replace('↗', '').trim())");
		assert(JSON.stringify(bands.slice(0, 6)) === JSON.stringify(["Under $20,000", "$20,000 to under $25,000", "$25,000 to under $30,000", "$30,000 to under $35,000", "$35,000 to under $38,000", "$38,000 or more"]), `the bands in order: ${JSON.stringify(bands)}`);
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("pivots with a date column bucketed by quarter", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			const bucket = field('Business date').querySelector('select'); bucket.value = 'quarter'; fire(bucket, 'change');
			[...field('Business date').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			[...field('Status').querySelectorAll('button')].find((b) => b.textContent === 'Column').click();
			await wait(100); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.includes('Business date (quarter)') && $('gridHead').textContent.includes('Total')", "the pivot with quarters");
		// The demo's dates run from late October to late October, so its first
		// and last quarters are partial and say so; the others are whole.
		const quarters = await page.eval("[...$('gridBody').querySelectorAll('tr')].filter((row) => /^Q\\d \\d{4}/.test(row.querySelector('.pivot-row-label')?.textContent || '')).map((row) => [row.querySelector('.pivot-row-label').getAttribute('aria-label'), row.classList.contains('pivot-partial-row'), row.querySelector('.pivot-partial-tag')?.title || '', row.querySelector('.pivot-row-label').textContent])");
		assert(quarters.length >= 3, `the quarters: ${JSON.stringify(quarters)}`);
		assert(quarters[0][1] && quarters.at(-1)[1] && quarters.slice(1, -1).every(([, partial]) => !partial), `only the first and last quarters are partial: ${JSON.stringify(quarters)}`);
		assert(/^Partial quarter: the data covers .* only \(\d+ of 9\d days\)/.test(quarters.at(-1)[2]), `the last quarter says how much it covers: ${quarters.at(-1)[2]}`);
		assert(!quarters.some((quarter) => quarter[3].includes("partial")), "the tag is drawn, not part of the text a copy reads");
		// A change from the quarter before draws on the first, partial quarter in the
		// second quarter's row, and says so; the quarters after it do not.
		await page.eval(`(async () => {
			$('pivotMeasures').querySelectorAll('.pivot-measure-settings')[0].click(); await wait(50);
			$('pivotValueShowAs').value = 'diffFromPreviousRow'; fire($('pivotValueShowAs'), 'change');
			$('pivotValueDialog').close(); await wait(50); $('applyPivotButton').click(); return true;
		})()`);
		const drawn = "[...$('gridBody').querySelectorAll('tr')].filter((row) => /^Q\\d \\d{4}/.test(row.querySelector('.pivot-row-label')?.textContent || '')).map((row) => [...row.querySelectorAll('td.pivot-value:not(.pivot-total-cell)')].some((cell) => cell.classList.contains('pivot-partial-drawn')))";
		await page.until(`${drawn}.length >= 3 && ${drawn}[1] === true`, "the second quarter's change flagged as drawn from a partial quarter");
		const flags = await page.eval(drawn);
		assert(!flags[0] && flags.slice(2, -1).every((flag) => !flag), `only the quarter after the partial one is flagged: ${JSON.stringify(flags)}`);
		const note = await page.eval("[...$('gridBody').querySelectorAll('td.pivot-partial-drawn')][0].getAttribute('aria-description')");
		assert(/^Worked out from a partial quarter \(.*: \d+ of 9\d days\), so it is not like for like with values from whole quarters$/.test(note), `the note says which quarter: ${note}`);
		// Leaving partial periods out keeps the whole quarters only, and says which dates.
		const before = quarters.map((quarter) => quarter[3]);
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click();
			await pivotReady();
			$('pivotMeasures').querySelectorAll('.pivot-measure-settings')[0].click(); await wait(50);
			$('pivotValueShowAs').value = 'normal'; fire($('pivotValueShowAs'), 'change');
			$('pivotValueDialog').close(); await wait(50);
			$('pivotWholePeriods').click(); await wait(50); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("/Whole quarters only, \\w{3} 1, \\d{4} – \\w{3} 3[01], \\d{4}/.test($('pivotBannerText').textContent)", "the banner naming the whole quarters kept", 30000);
		const whole = await page.eval("[...$('gridBody').querySelectorAll('tr')].filter((row) => /^Q\\d \\d{4}/.test(row.querySelector('.pivot-row-label')?.textContent || '')).map((row) => [row.querySelector('.pivot-row-label').textContent, row.classList.contains('pivot-partial-row')])");
		assert(JSON.stringify(whole.map(([label]) => label)) === JSON.stringify(before.slice(1, -1)) && whole.every(([, partial]) => !partial), `the partial first and last quarters are left out: ${JSON.stringify(whole)} (before ${JSON.stringify(before)})`);
		await page.eval("$('pivotWholePeriods').click(); $('applyPivotButton').click(); true");
		await page.until(`!/whole quarters only/i.test($('pivotBannerText').textContent) && [...$('gridBody').querySelectorAll('tr.pivot-partial-row')].length === 2`, "the partial quarters back when it is unticked", 30000);
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("limits the pivot choices, moves fields, and keeps row rules in step with the values", async () => {
		const hint = () => page.eval(pivotUi.hint);
		await page.eval("$('pivotPanel').hidden && $('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden && $('pivotHint').textContent === 'Add a row or column field.'", "the empty pivot panel");
		await page.eval("$('applyPivotButton').click(); true");
		assert(await hint() === "Choose at least one row or column field, and a value." && await page.eval("!$('pivotPanel').hidden"), "applying an empty pivot explains and stays open");
		await page.eval(pivotUi.field("Region", "Row"));
		assert(await hint() === "Add at least one value." || (await hint()).startsWith("Snowflake returns"), "rows alone are a complete pivot");
		await page.eval(pivotUi.field("Status", "Column"));
		assert(await hint() === "Snowflake returns at most 500 pivot cells plus accurate totals.", "a complete pivot states the limit");
		// Searching narrows the field list.
		await page.eval("$('pivotFieldSearch').value = 'reg'; fire($('pivotFieldSearch'), 'input'); true");
		assert((await page.eval("[...$('pivotFields').querySelectorAll('.pivot-field span')].map((s) => s.textContent)")).join() === "Region", "the field search filters by label");
		await page.eval("$('pivotFieldSearch').value = ''; fire($('pivotFieldSearch'), 'input'); true");
		// Putting a field on the other axis moves it.
		await page.eval(pivotUi.field("Region", "Column"));
		assert((await page.eval(pivotUi.axis("pivotRows"))).length === 0 && (await page.eval(pivotUi.axis("pivotColumns"))).join() === "Status,Region", "a field moves between axes instead of appearing on both");
		await page.eval(pivotUi.field("Region", "Row"));
		assert((await page.eval(pivotUi.axis("pivotRows"))).join() === "Region" && (await page.eval(pivotUi.axis("pivotColumns"))).join() === "Status", "and back");
		// At most four row fields, three column fields and six fields in all.
		const limitText = "Use at most four row fields, three column fields, and six fields combined.";
		await page.eval(pivotUi.field("Restaurant", "Row"));
		await page.eval(pivotUi.field("Business date", "Row"));
		assert((await page.eval(pivotUi.axis("pivotRows"))).length === 3, "three row fields fit");
		await page.eval(pivotUi.field("Order ID", "Row"));
		assert((await page.eval(pivotUi.axis("pivotRows"))).length === 4, "a fourth row field fits");
		await page.eval(pivotUi.field("Transactions", "Row"));
		assert(await hint() === limitText && (await page.eval(pivotUi.axis("pivotRows"))).length === 4, "a fifth row field is refused with an explanation");
		await page.eval(pivotUi.field("Transactions", "Column"));
		assert((await page.eval(pivotUi.axis("pivotColumns"))).join() === "Status,Transactions", "a second column field fits beside four rows");
		await page.eval(pivotUi.field("Net sales", "Column"));
		assert((await page.eval(pivotUi.axis("pivotColumns"))).join() === "Status,Transactions" && await hint() === limitText, "the six-field limit also stops a third column field");
		await page.eval("document.querySelectorAll('#pivotColumns .pivot-axis-field')[1].querySelector('button[title^=Remove]').click(); true");
		await page.eval("document.querySelectorAll('#pivotRows .pivot-axis-field')[3].querySelector('button[title^=Remove]').click(); true");
		await page.eval("document.querySelectorAll('#pivotRows .pivot-axis-field')[2].querySelector('button[title^=Remove]').click(); true");
		assert((await page.eval(pivotUi.axis("pivotRows"))).join() === "Region,Restaurant", "removing a field takes it off its axis");
		await page.eval(pivotUi.field("Transactions", "Column"));
		assert((await page.eval(pivotUi.axis("pivotColumns"))).join() === "Status,Transactions", "room again after a removal");
		// Values: eight at most; each has a format and decimals.
		assert((await page.eval(pivotUi.measures)).length === 1 && (await page.eval(pivotUi.measures))[0].format === "automatic" && (await page.eval(pivotUi.measures))[0].decimals === "", "a new pivot counts rows, with automatic formatting");
		await page.eval(pivotUi.setMeasure(0, "sum", "", "currency", 0));
		const sum = (await page.eval(pivotUi.measures))[0];
		assert(sum.fn === "sum" && sum.column === "net_sales" && sum.format === "currency" && sum.decimals === "0", `a value takes a function, column, format and decimals: ${JSON.stringify(sum)}`);
		for (let i = 0; i < 7; i += 1) await page.eval("$('addPivotMeasureButton').click(); document.querySelector('[role=menu][aria-label=\"Add a value\"] .menu-item').click(); true");
		assert((await page.eval(pivotUi.measures)).length === 8 && await page.eval("isOff($('addPivotMeasureButton'))"), "eight values is the limit");
		// A ranking rule follows the value it ranks, even when earlier values are removed.
		assert(await page.eval("$('pivotSortDirection').disabled && $('pivotRankLimit').disabled && $('pivotValueOperator').disabled && $('pivotValueThreshold').disabled"), "ranking controls are off until a value is chosen");
		await page.eval("$('pivotSortMeasure').value = '2'; fire($('pivotSortMeasure'), 'change'); true");
		assert(await page.eval("!$('pivotSortDirection').disabled && !$('pivotRankLimit').disabled && $('pivotSortMeasure').value === '2'"), "choosing a value to rank enables the controls");
		await page.eval("document.querySelectorAll('#pivotMeasures .pivot-measure')[0].lastElementChild.click(); true");
		assert((await page.eval(pivotUi.measures)).length === 7 && await page.eval("$('pivotSortMeasure').value") === "1", "removing an earlier value moves the ranking down with it");
		await page.eval("document.querySelectorAll('#pivotMeasures .pivot-measure')[1].lastElementChild.click(); true");
		assert(await page.eval("$('pivotSortMeasure').value") === "-1" && await page.eval("$('pivotSortDirection').disabled"), "removing the ranked value clears the ranking");
		// Closing before Update keeps the changes, says so, and Discard changes drops them.
		await page.eval("$('closePivotButton').click(); true");
		await page.until("$('toast').textContent.includes('Pivot changes not applied yet')", "a message that the changes are kept");
		await page.eval("$('pivotPanel').hidden && $('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden && !$('discardPivotButton').hidden", "the kept changes to be waiting in the panel");
		await page.eval("$('discardPivotButton').click(); true");
		await page.until("$('pivotHint').textContent === 'Add a row or column field.' && $('discardPivotButton').hidden", "Discard changes to go back to the pivot shown");
		await page.eval("$('closePivotButton').click(); true");
	});

	await step("builds a ranked pivot with accurate totals, drills through, reopens, filters, and exits", async () => {
		const sheetsAfter = async (trigger, label) => {
			await page.eval(trigger + "; true");
			await page.until("$('sheetTabs').children.length === 3 && $('pivotBanner').hidden && dataRows().length > 0", `a detail worksheet (${label})`);
			const chips = await page.eval("$('filterChips').textContent");
			await page.eval("$('deleteSheetButton').click(); true");
			await page.until("$('deleteWorksheetDialog').open", "the delete confirmation");
			await page.eval("$('confirmDeleteWorksheetButton').click(); true");
			await page.until("$('sheetTabs').children.length === 2 && !$('pivotBanner').hidden", "the pivot to still be on the first worksheet");
			return chips;
		};
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			${pivotUi.field("Region", "Row")}; ${pivotUi.field("Status", "Column")};
			// A count given a format of its own was chosen, so the value added next goes beside it.
			await ${pivotUi.setMeasure(0, "count", "", "number", 0)};
			$('addPivotMeasureButton').click(); document.querySelector('[role=menu][aria-label="Add a value"] .menu-item').click();
			await ${pivotUi.setMeasure(1, "sum", "", "currency", 1)};
			$('pivotSortMeasure').value = '1'; fire($('pivotSortMeasure'), 'change');
			$('pivotRankLimit').value = '5'; fire($('pivotRankLimit'), 'change');
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.includes('Pivot: Region by Status') && $('pivotBannerText').textContent.includes('Top 5') && $('pivotBannerText').textContent.includes('by Net sales') && !$('pivotPanel').hidden", "the ranked pivot");
		const rows = "[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row)')]";
		assert(await page.eval(`${rows}.length`) === 5, "the ranking keeps the top five rows");
		assert(await page.eval("document.querySelector('#gridBody tr.pivot-total-row .pivot-row-label').textContent") === "Total of all rows", "the total row says it covers every row because the ranking hides rows");
		const header = await page.eval("[...document.querySelectorAll('#gridHead tr:not(.pivot-band) th')].map((th) => th.textContent)");
		assert(header[1] === "Region" && header.filter((text) => text.startsWith("Total · ")).length === 2, `the header names the row field and a total per value: ${header}`);
		const totals = await page.eval(`${rows}.map((tr) => [...tr.querySelectorAll('td.pivot-total-cell')].map((td) => td.textContent))`);
		const sums = totals.map((pair) => Number(pair[1].replace(/[^0-9.]/g, "")));
		assert(sums.every((sum, index) => index === 0 || sums[index - 1] >= sum), `rows are ordered by the ranked value, largest first: ${sums}`);
		assert(totals.every((pair) => /[.][0-9]$/.test(pair[1]) && pair[1].includes("$")), `the value is shown as currency with one decimal, as chosen: ${totals.map((pair) => pair[1])}`);
		assert(await page.eval("document.querySelectorAll('#gridHead tr:not(.pivot-band) th.pivot-total-cell').length") === 2, "a total column per value");
		assert(await page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row) td.pivot-value:not(.pivot-total-cell)')].some((td) => td.textContent === '—')"), "combinations with no rows show a dash");
		const bodyValue = await page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row) td.pivot-value:not(.pivot-total-cell)')].filter((td) => td.textContent !== '—').map((td) => td.textContent)");
		assert(bodyValue.some((text) => text.includes("$") && /[.][0-9]$/.test(text)) && bodyValue.some((text) => !text.includes("$")), `each value uses its own format: ${bodyValue}`);
		await page.until("$('loadingState').classList.contains('hidden') && GridlineWorkbookStore.getItem('snowflake-spreadsheet:workbook-v2').then((text) => (text || '').includes('\"rows\":[\"region\"]'))", "the loading state to end and the pivot to be saved");
		const grandCount = await page.eval("Number(document.querySelector('#gridBody tr.pivot-total-row td.pivot-total-cell').textContent.replace(/[^0-9]/g, ''))");
		assert(grandCount === 1248395172, `the grand total covers every row, not only the five shown: ${grandCount}`);
		// Drill-through: a value cell, a row's button, a row total, and the grand total.
		const regionStatus = await page.eval("(() => { const tr = document.querySelector('#gridBody tr:not(.pivot-total-row)'); return { region: tr.querySelector('.pivot-label > span:not(:first-child):not(.pivot-drill)')?.textContent || tr.querySelector('.pivot-label').textContent.replace(/[▶▼↗]/g, '').trim() }; })()");
		const cellChips = await sheetsAfter("(() => { const td = [...document.querySelectorAll('#gridBody tr:not(.pivot-total-row) td.pivot-value:not(.pivot-total-cell)')].find((td) => td.textContent !== '—'); td.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); })()", "a value cell");
		assert(cellChips.includes(regionStatus.region) && /Status/.test(cellChips), `a value cell drills into its row and column: ${cellChips}`);
		const rowChips = await sheetsAfter("document.querySelector('#gridBody tr:not(.pivot-total-row) .pivot-drill').click()", "a row");
		assert(rowChips.includes(regionStatus.region) && !/Status/.test(rowChips), `a row's button drills into the row only: ${rowChips}`);
		const totalChips = await sheetsAfter("document.querySelector('#gridBody tr:not(.pivot-total-row) td.pivot-total-cell').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))", "a row total");
		assert(totalChips.includes(regionStatus.region) && !/Status/.test(totalChips), `a row total drills into the row: ${totalChips}`);
		const columnTotalChips = await sheetsAfter("document.querySelector('#gridBody tr.pivot-total-row td.pivot-value:not(.pivot-total-cell)').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))", "a column total");
		assert(/Status/.test(columnTotalChips) && !columnTotalChips.includes(regionStatus.region), `a column total drills into the column: ${columnTotalChips}`);
		const grandChips = await sheetsAfter("document.querySelector('#gridBody tr.pivot-total-row td.pivot-total-cell').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))", "the grand total");
		assert(grandChips.trim() === "", `the grand total drills into every row: ${grandChips}`);
		// Reopening shows the pivot in force.
		await page.eval("$('pivotPanel').hidden && $('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden", "the pivot panel");
		const reopened = { rows: await page.eval(pivotUi.axis("pivotRows")), columns: await page.eval(pivotUi.axis("pivotColumns")), measures: await page.eval(pivotUi.measures), sort: await page.eval("$('pivotSortMeasure').value"), limit: await page.eval("$('pivotRankLimit').value") };
		assert(reopened.rows.join() === "Region" && reopened.columns.join() === "Status" && reopened.measures.length === 2 && reopened.measures[1].format === "currency" && reopened.measures[1].decimals === "1" && reopened.sort === "1" && reopened.limit === "5", `the panel reopens with the current pivot: ${JSON.stringify(reopened)}`);
		await page.eval("$('closePivotButton').click(); true");
		assert(await page.eval("$('pivotButton').classList.contains('active')"), "the Pivot button stays lit while a pivot is applied");
		await page.eval("$('pivotPanel').hidden && $('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden", "the pivot panel again");
		// The region the Top 5 leaves out, added up as Other: the rows and Other make the total.
		await page.eval("$('pivotRankOther').checked = true; fire($('pivotRankOther'), 'change'); $('applyPivotButton').click(); true");
		await page.until("Boolean(document.querySelector('#gridBody tr.pivot-other-row'))", "an Other row under the top five");
		const other = await page.eval(`(() => {
			const count = (tr) => Number(tr.querySelector('td.pivot-total-cell').textContent.replace(/[^0-9]/g, ''));
			const shown = [...document.querySelectorAll('#gridBody tr:not(.pivot-total-row):not(.pivot-other-row)')].map(count);
			return { shown, other: count(document.querySelector('#gridBody tr.pivot-other-row')), total: count(document.querySelector('#gridBody tr.pivot-total-row')), label: document.querySelector('#gridBody tr.pivot-total-row .pivot-row-label').textContent };
		})()`);
		assert(other.shown.length === 5 && other.other > 0 && other.shown.reduce((sum, value) => sum + value, other.other) === other.total && other.label === "Grand total", `the top five and Other add up to the grand total: ${JSON.stringify(other)}`);
		await page.eval("$('pivotPanel').hidden && $('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden", "the pivot panel again");
		await page.eval("$('pivotRankOther').checked = false; fire($('pivotRankOther'), 'change'); true");
		// A value filter that nothing passes leaves only the totals.
		await page.eval("$('pivotValueOperator').value = 'greater_than'; $('pivotValueThreshold').value = '1000000000000000'; fire($('pivotValueOperator'), 'change'); fire($('pivotValueThreshold'), 'change'); $('applyPivotButton').click(); true");
		await page.until("$('pivotBannerText').textContent.includes('no rows matched') && document.querySelectorAll('#gridBody tr:not(.pivot-total-row):not(.pivot-empty-note)').length === 0", "an empty filtered pivot");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6 && !$('pivotButton').classList.contains('active')", "the detail grid to return");
	});
	await step("the pivot panel and value settings sit beside the pivot, which follows them", async () => {
		await page.eval("localStorage.setItem('gridline:pivot-live', 'on'); true");
		await page.eval(`(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Region", "Row")}; return true; })()`);
		await page.until("!$('pivotBanner').hidden && $('gridHead').textContent.includes('Region')", "the pivot beside its panel");
		// Resizing the grid redraws its scrollbar, but leaves the pivot's own footer.
		await page.eval("(async () => { const frame = $('connectedTableFrame'); frame.style.marginRight = (parseFloat(getComputedStyle(frame).marginRight) + 80) + 'px'; await wait(150); return true; })()");
		await page.until("(() => { const ok = /values?\\b|cells read/.test($('visibleRows').textContent); $('connectedTableFrame').style.marginRight = ''; return ok; })()", `the pivot's footer after a resize, not ${await page.eval("$('visibleRows').textContent")}`);
		// The grid settles beside the panel once its resize is redrawn.
		const besidePanel = (id) => `(() => { const grid = $('connectedTableFrame').getBoundingClientRect(); const panel = $('${id}').getBoundingClientRect(); return grid.width > 300 && panel.width > 250 && panel.left >= grid.right && panel.right <= innerWidth && Math.abs(panel.top - grid.top) < 2; })()`;
		await page.until(besidePanel("pivotPanel"), "the panel beside the pivot, not over it");
		await page.eval("(() => { const button = $('pivotMeasures').querySelector('.pivot-measure-settings'); button.focus(); button.click(); return true; })()");
		await page.until(`$('pivotValueDialog').open && !$('pivotPanel').hidden && ${besidePanel("pivotValueDialog")}`, "value settings in the panel's place");
		// A scroll while the pivot is worked out again must not draw the data rows over it.
		assert(await page.eval("(async () => { const { state } = await import('/app/state.js'); const result = state.pivotResult; state.pivotResult = null; $('gridWrap').dispatchEvent(new Event('scroll')); await wait(80); const kept = Boolean(document.querySelector('#gridBody .pivot-total-row')); state.pivotResult = result; return kept; })()"), "the last pivot stays on screen while the next one is worked out");
		await page.eval("$('pivotValueShowAs').value = 'percentOfGrand'; fire($('pivotValueShowAs'), 'change'); true");
		await page.until("$('pivotValueDialog').open && /% of grand total/.test($('gridHead').textContent)", "the pivot to change while the settings are open");
		await page.press("Escape");
		await page.until("!$('pivotValueDialog').open && !$('pivotPanel').hidden && document.activeElement?.classList.contains('pivot-measure-settings')", "Escape to return to the value's button");
		await page.eval("localStorage.setItem('gridline:pivot-live', 'off'); $('clearPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && $('pivotPanel').hidden && !document.body.classList.contains('panel-docked') && dataRows().length > 6", "the detail grid to return");
	});

	await step("a pivot worksheet follows its data worksheet's filters, and keeps the search it was made with", async () => {
		// A pivot worksheet with no fields shows a prompt, not rows, so on it the
		// search and filters are read from the query it would build.
		const prompt = "/Choose fields/.test(document.querySelector('#gridBody .pivot-pending')?.textContent || '') && dataRows().length === 0";
		const onPivotSheet = (search, region, more = "true") => `(async () => { const { state } = await import('/app/state.js'); return state.search === '${search}' && $('searchInput').value === '${search}' && (state.filters[0]?.value || '') === '${region}' && ${prompt} && ${more}; })()`;
		const search = async (text) => {
			await page.eval(`$('searchInput').value = '${text}'; fire($('searchInput'), 'input'); true`);
			await page.until(`$('searchInput').value === '${text}' && dataRows().length > 3 && dataRows().every((tr) => tr.textContent.includes('${text}'))`, `the ${text} search`);
		};
		const filter = (region) => page.eval(`(async () => { const { state } = await import('/app/state.js'); const { actions } = await import('/app/actions.js'); state.filters = [{ column: 'region', operator: 'equals', value: '${region}' }]; await actions.resetPaging('Filtering…'); return true; })()`);
		await page.eval("[...$('sheetTabs').querySelectorAll('button')].find((b) => b.textContent.includes('Worksheet 1')).click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 3", "the data worksheet");
		await search("Midwest");
		const tabsBefore = await page.eval("$('sheetTabs').children.length");
		await page.eval("$('pivotPanel').hidden && $('pivotButton').click(); true");
		await page.until(onPivotSheet("Midwest", "", `$('sheetTabs').children.length === ${tabsBefore + 1}`), "the new pivot worksheet with the data worksheet's search");
		const pivotName = await page.eval("$('sheetTabs').lastElementChild.textContent.trim()");
		const open = (label) => page.eval(`[...$('sheetTabs').querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)})).click(); true`);
		await open("Worksheet 1");
		await page.until("$('pivotBanner').hidden && $('searchInput').value === 'Midwest'", "the data worksheet again");
		await search("Central");
		await filter("Central");
		await open(pivotName);
		await page.until(onPivotSheet("Midwest", "Central"), "the pivot worksheet to keep its search and take the new filter");
		// Its own filter ends the link.
		await filter("Midwest");
		await page.until("!$('followBar').hidden && $('pivotRelink').textContent === 'Follow Worksheet 1 again'", "the bar to offer following Worksheet 1 again");
		await page.eval("$('pivotRelink').click(); true");
		await page.until(onPivotSheet("Midwest", "Central", "$('followBar').hidden"), "the pivot worksheet to follow Worksheet 1's filters again");
		await page.eval("(async () => { const { state } = await import('/app/state.js'); const { actions } = await import('/app/actions.js'); [...$('sheetTabs').querySelectorAll('button')].find((b) => b.textContent.includes('Worksheet 1')).click(); await wait(100); state.filters = []; state.search = ''; $('searchInput').value = ''; await actions.resetPaging('Clearing…'); return true; })()");
	});

	// firstrun (round 33): a filter on the data sheet changed a finished pivot, or marked it out of date.
	await step("a finished pivot keeps its filters when its data sheet is filtered, and takes them on request", async () => {
		const open = (label) => page.eval(`[...$('sheetTabs').querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)})).click(); true`);
		const total = "document.querySelector('#gridBody .pivot-total-row')?.textContent";
		const whole = `!$('pivotBanner').hidden && ${total}?.includes('1,248,395,172') && !/Out of date|Only rows/.test($('pivotBannerText').textContent)`;
		const offered = "!$('followBar').hidden && $('pivotRelink').textContent === \"Use Worksheet 1's filters\"";
		await open("Worksheet 1");
		await page.until("$('pivotBanner').hidden && dataRows().length > 3", "the data worksheet");
		await page.eval(`(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Region", "Row")}; $('applyPivotButton').click(); return true; })()`);
		await page.until(`${whole} && $('followBar').hidden`, "the pivot of every region", 30000);
		await page.eval("$('pivotPanel').hidden || $('closePivotButton').click(); true");
		const pivotName = await page.eval("$('sheetTabs').querySelector('[aria-selected=true], .active').textContent.trim()");
		await open("Worksheet 1");
		await page.until("$('pivotBanner').hidden && dataRows().length > 3", "the data worksheet again");
		await page.eval("(async () => { const { state } = await import('/app/state.js'); const { actions } = await import('/app/actions.js'); state.filters = [{ column: 'region', operator: 'equals', value: 'Central' }]; await actions.resetPaging('Filtering…'); return true; })()");
		await page.until("dataRows().length > 3 && dataRows().every((tr) => tr.textContent.includes('Central'))", "the data sheet filtered");
		await open(pivotName);
		await page.until(`${whole} && ${offered}`, "the pivot as it was, with the offer above it");
		await page.eval("wait(600)");
		await page.reload();
		await page.eval(helpers);
		await page.until(`${whole} && ${offered}`, "the same pivot after a reload", 30000);
		await page.eval("$('pivotRelink').click(); true");
		await page.until(`$('followBar').hidden && ${total} && !${total}.includes('1,248,395,172') && /Only rows matching Region Equals Central/.test($('pivotBannerText').textContent)`, "the pivot built over the data sheet's filters", 30000);
		await page.eval("document.activeElement?.blur?.(); pressKey('z', { ctrlKey: true }); true");
		await page.until(`${whole} && ${offered}`, "one Ctrl+Z to bring the pivot back", 30000);
		await open("Worksheet 1");
		await page.until("$('pivotBanner').hidden && dataRows().length > 3", "the data worksheet once more");
		await page.eval("(async () => { const { state } = await import('/app/state.js'); const { actions } = await import('/app/actions.js'); state.filters = []; await actions.resetPaging('Clearing…'); return true; })()");
		await page.until("dataRows().some((tr) => tr.textContent.includes('Midwest'))", "every region again");
	});

	// firstrun and scale (round 32): the reload rebuilt the pivot, over a search typed on the data sheet or without waiting for Update.
	await step("a search on the data sheet leaves a finished pivot alone through a reload, and one out of date waits for Update", async () => {
		const open = (label) => page.eval(`[...$('sheetTabs').querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)})).click(); true`);
		const banner = "$('pivotBannerText').textContent";
		const total = "document.querySelector('#gridBody .pivot-total-row')?.textContent";
		await open("Worksheet 1");
		await page.until("$('pivotBanner').hidden && dataRows().length > 3", "the data worksheet");
		await page.eval(`(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Region", "Row")}; $('applyPivotButton').click(); return true; })()`);
		await page.until(`!$('pivotBanner').hidden && ${total}?.includes('1,248,395,172')`, "the pivot of every region", 30000);
		await page.eval("$('pivotPanel').hidden || $('closePivotButton').click(); true");
		const pivotName = await page.eval("$('sheetTabs').querySelector('[aria-selected=true], .active').textContent.trim()");
		const search = (text) => page.eval(`$('searchInput').value = '${text}'; fire($('searchInput'), 'input'); true`);
		const reload = async () => {
			await page.eval("wait(600)");
			await page.reload();
			await page.eval(helpers);
		};
		await open("Worksheet 1");
		await page.until("$('pivotBanner').hidden && dataRows().length > 3", "the data worksheet again");
		await search("18500");
		await page.until("document.querySelector('#gridBody mark.search-match')", "the rows found, each with its match marked");
		await reload();
		await page.until("dataRows().length > 0", "the data worksheet after the reload", 30000);
		await open(pivotName);
		await page.until(`!$('pivotBanner').hidden && ${total}?.includes('1,248,395,172')`, "the pivot still of every region", 30000);
		assert(!/Out of date|Only rows/.test(await page.eval(banner)) && await page.eval("$('pivotClearSearchButton').hidden"), `the bar says nothing narrows it: ${await page.eval(banner)}`);
		// Its own search, on a very large table, waits for Update: so does a reload.
		await search("Central");
		await page.until(`/^Out of date/.test(${banner})`, "the pivot out of date");
		await reload();
		await page.until(`/^Out of date/.test(${banner}) && !$('pivotStaleButton').hidden && ${total}?.includes('1,248,395,172')`, "the same pivot, still out of date, after the reload", 30000);
		await page.eval("$('pivotStaleButton').click(); true");
		await page.until(`/Only rows matching the search “Central”/.test(${banner}) && !$('pivotClearSearchButton').hidden && !/Out of date/.test(${banner})`, "Update to take the search, and the bar to name it", 30000);
		await page.eval("$('pivotClearSearchButton').click(); true");
		await page.until(`/^Out of date/.test(${banner}) && $('pivotClearSearchButton').hidden && $('searchInput').value === ''`, "Clear search to take it away");
		await page.eval("$('pivotStaleButton').click(); true");
		await page.until(`!/Out of date|Only rows/.test(${banner}) && ${total}?.includes('1,248,395,172')`, "the pivot of every region again", 30000);
		await open("Worksheet 1");
		await page.until("$('pivotBanner').hidden", "the data worksheet");
		await search("");
		await page.until("(async () => (await import('/app/state.js')).state.search === '' && dataRows().length > 6 && !document.querySelector('#gridBody mark'))()", "every row again");
	});

	await step("a summary sheet reads a pivot's cells by their address, =Pivot!B2", async () => {
		await page.eval("[...$('sheetTabs').querySelectorAll('button')].find((b) => b.textContent.includes('Worksheet 1')).click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 3", "the data worksheet");
		await page.eval("$('searchInput').value = ''; fire($('searchInput'), 'input'); true");
		await page.until("$('searchInput').value === '' && dataRows().length > 3 && new Set(dataRows().map((tr) => tr.children[3]?.textContent)).size > 1", "every region again");
		const tabsBefore = await page.eval("$('sheetTabs').children.length");
		await page.eval("$('pivotPanel').hidden && $('pivotButton').click(); true");
		// The new sheet takes the data sheet's columns, so its panel opens at once.
		await page.until(`$('sheetTabs').children.length === ${tabsBefore + 1} && !$('pivotPanel').hidden`, "a new pivot worksheet");
		await page.eval("$('pivotPanel').hidden && $('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden && $('pivotFields').querySelectorAll('.pivot-field').length > 3", "the pivot panel");
		await page.eval(`(async () => {
			await wait(200);
			${pivotUi.field("Region", "Row")};
			const sales = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Net sales').querySelector('input');
			if (!sales.checked) sales.click();
			await wait(50); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && document.querySelectorAll('#gridBody td.pivot-value').length >= 6 && /Net sales/.test($('gridHead').textContent)", "a pivot of net sales by region");
		const pivot = await page.eval("({ name: $('sheetTabs').lastElementChild.textContent.trim(), first: Number(document.querySelector('#gridBody td.pivot-value').dataset.value), firstLabel: document.querySelector('#gridBody td:not(.row-number)').getAttribute('aria-label') || document.querySelector('#gridBody td:not(.row-number)').textContent.trim(), heading: $('gridHead').querySelectorAll('tr').length })");
		// A blank sheet beside it.
		await page.eval("$('addSheetButton').click(); true");
		await page.until("!$('sourceSetup').hidden && !$('blankSheetButton').hidden", "the new worksheet's picker");
		await page.eval("$('blankSheetButton').click(); true");
		await page.until("$('sourceSetup').hidden && document.querySelectorAll('#gridHead th .column-label').length > 5 && document.activeElement === $('gridWrap') && $('cellReference').value === 'A1' && !$('formulaValue').readOnly", "a blank sheet, ready to type into");
		const quoted = `'${pivot.name.replaceAll("'", "''")}'`;
		const enter = (row, column, input) => page.eval(`(async () => {
			smokePick(${row}, ${column}); await wait(80);
			const bar = $('formulaValue'); bar.focus(); bar.value = ${JSON.stringify(input)};
			bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(80); return true;
		})()`);
		const row = pivot.heading + 1;
		await enter(0, 0, `=${quoted}!B${row}`);
		await enter(1, 0, `=${quoted}!A${row}`);
		await enter(2, 0, `=COUNT(${quoted}!B:B)`);
		// Billions are shortened as the pivot shows them: $6,138.3B.
		const number = (text) => Number(String(text).replace(/[^\d.-]/g, "")) * (/B$/.test(text) ? 1e9 : /M$/.test(text) ? 1e6 : 1);
		const near = (text, value) => Math.abs(number(text) - value) <= (/[BM]$/.test(text) ? number("0.05" + text.at(-1)) : 1);
		await page.until(`cellText(0, 0) !== '' && cellText(1, 0) === ${JSON.stringify(pivot.firstLabel)}`, "the pivot's first value and label read from the summary sheet");
		const read = await page.eval("({ value: cellText(0, 0), count: cellText(2, 0) })");
		assert(near(read.value, pivot.first), `=${pivot.name}!B${row} is the pivot's first value: ${read.value} (${pivot.first})`);
		assert(number(read.count) >= 7, `COUNT over the pivot's value column counts its values and total: ${read.count}`);
		// GETPIVOTDATA names the value and its region rather than an address.
		await enter(3, 0, `=GETPIVOTDATA("Sum of Net sales", ${quoted}!A1, "Region", ${JSON.stringify(pivot.firstLabel)})`);
		await enter(4, 0, `=GETPIVOTDATA("Sum of Net sales", ${quoted}!A1)`);
		await enter(5, 0, `=GETPIVOTDATA("Sum of Net sales", ${quoted}!A1, "Region", "Atlantis")`);
		await page.until("cellText(3, 0) !== '' && cellText(4, 0) !== '' && cellText(5, 0) !== ''", "the GETPIVOTDATA cells");
		const looked = await page.eval("({ region: cellText(3, 0), grand: cellText(4, 0), missing: cellText(5, 0) })");
		assert(near(looked.region, pivot.first), `GETPIVOTDATA finds ${pivot.firstLabel}'s sales: ${looked.region} (${pivot.first})`);
		assert(/^\$/.test(read.value) && /^\$/.test(looked.region), `a pivot cell and GETPIVOTDATA show in the pivot's currency: ${read.value}, ${looked.region}`);
		assert(number(looked.grand) > number(looked.region) * 5, `with no fields it is the grand total: ${looked.grand}`);
		assert(looked.missing === "#REF!", `a region the pivot does not show is #REF!: ${looked.missing}`);
		// After a reload the pivot has not been drawn: #N/A until its sheet is opened.
		await page.eval("(async () => { await (await import('/app/workbook-persistence.js')).workbookWritten(); return true; })()");
		await page.reload();
		await page.eval(helpers);
		await page.until("document.querySelectorAll('#gridHead th .column-label').length > 5 && cellText(1, 0) !== null", "the summary sheet after a reload");
		await page.until("cellText(0, 0) === '#N/A'", "#N/A before the pivot is drawn");
		const open = (label) => page.eval(`[...$('sheetTabs').querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)})).click(); true`);
		const summary = await page.eval("[...$('sheetTabs').children].find((t) => t.classList.contains('active')).textContent.trim()");
		await open(pivot.name);
		await page.until("!$('pivotBanner').hidden && document.querySelectorAll('#gridBody td.pivot-value').length >= 6", "the pivot drawn again");
		await open(summary);
		await page.until(`cellText(0, 0) === ${JSON.stringify(read.value)}`, "the value back once the pivot is drawn");
	});

	await step("schedules a pivot's export, runs it now and lists the file it wrote", async () => {
		await page.eval(`(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Region", "Row")}; await wait(50); $('applyPivotButton').click(); return true; })()`);
		await page.until("!$('pivotBanner').hidden && document.querySelectorAll('#gridBody td.pivot-value').length >= 6", "a pivot by region");
		await page.until("!$('scheduledExportsButton').hidden", "the Scheduled exports item on a local run");
		await page.eval("fileMenu('#scheduledExportsButton'); true");
		await page.until("$('scheduledExportsDialog').open && /No scheduled exports yet/.test($('scheduledExportsStatus').textContent)", "the empty list");
		// A pivot starts as Excel, laid out as shown; CSV has every cell.
		assert(await page.eval("$('scheduleHeading').textContent === 'Schedule this pivot' && $('scheduleFormat').value === 'xlsx' && /^No chart: this pivot has none\\.This pivot laid out as it is shown/.test($('scheduleWhat').textContent) && !$('scheduleMore').hidden && !$('scheduleMore').open"), "the form schedules the pivot, as Excel to start with");
		await page.eval("$('scheduleFormat').value = 'csv'; fire($('scheduleFormat'), 'change'); true");
		assert(await page.eval("/^No chart: only an Excel file has one\\.Every cell of this pivot/.test($('scheduleWhat').textContent)"), "as CSV, every cell of the pivot");
		// firstrun (round 35): Schedule before email was set up only said so out of view.
		await page.eval("$('scheduleName').value = 'Region pack'; $('scheduleEmailTo').value = 'ana@example.com'; $('scheduleAdd').click(); true");
		await page.until("$('mailSettingsDialog').open && /What you typed there is kept/.test($('mailSettingsStatus').textContent)", "Email settings, saying why");
		await page.eval("$('mailClose').click(); true");
		await page.until("!$('mailSettingsDialog').open && document.activeElement.id === 'scheduleAdd' && $('scheduleName').value === 'Region pack' && $('scheduleEmailTo').value === 'ana@example.com' && /Email is not set up yet/.test($('scheduledExportsStatus').textContent)", "the form again, as typed");
		assert(await page.eval("$('scheduledExportsList').children.length === 0"), "nothing was scheduled");
		await page.eval("$('scheduleEmailTo').value = ''; true");
		await page.eval("$('scheduleName').value = 'Region pack'; $('scheduleEvery').value = 'week'; fire($('scheduleEvery'), 'change'); $('scheduleWeekday').value = '1'; $('scheduleAt').value = '06:30'; $('scheduleAdd').click(); true");
		await page.until("$('scheduledExportsList').children.length === 1", "the new schedule in the list");
		const line = await page.eval("$('scheduledExportsList').textContent");
		assert(/Region pack — Pivot of RESTAURANT_PERFORMANCE, on demo data/.test(line) && /Every Monday at 6:30/.test(line) && /not run yet/.test(line), `the schedule says what, when and that it has not run: ${line}`);
		// firstrun (round 33): an empty form with its own Schedule button stayed below, as if there were more to do.
		assert(await page.eval("$('scheduleForm').hidden && $('scheduleAdd').hidden && $('scheduleAnother').textContent === 'Schedule another pivot…' && document.activeElement.textContent === 'Edit…'"), "the form folds away once the schedule is saved");
		await page.eval("$('scheduleAnother').click(); true");
		assert(await page.eval("!$('scheduleForm').hidden && !$('scheduleAdd').hidden && $('scheduleAnother').hidden && document.activeElement.id === 'scheduleName'"), "Schedule another opens it again");
		// firstrun (round 32): Schedule was out of view, and one list scrolled inside another.
		const fits = await page.eval("(() => { const add = $('scheduleAdd').getBoundingClientRect(); const scrolls = [...$('scheduledExportsDialog').querySelectorAll('*'), $('scheduledExportsDialog')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && !e.matches('input, select')); return { shown: add.height > 0 && add.bottom <= innerHeight, scrolls: scrolls.map((e) => e.id).join() }; })()");
		assert(fits.shown && fits.scrolls === "scheduledExportsBody", `Schedule is in view and one part scrolls: ${JSON.stringify(fits)}`);
		// With the form out of sight below the list, Schedule goes to the form and saves nothing.
		const reached = await page.eval("(async () => { const body = $('scheduledExportsBody'); const first = $('scheduledExportsList').firstElementChild; first.style.minHeight = '1500px'; body.scrollTop = 0; $('scheduleName').value = 'Unseen'; $('scheduleAdd').click(); await wait(300); const seen = { count: $('scheduledExportsList').children.length, focus: document.activeElement.id, scrolled: body.scrollTop > 0 }; first.style.minHeight = ''; $('scheduleName').value = ''; return seen; })()");
		assert(reached.count === 1 && reached.focus === "scheduleName" && reached.scrolled, `Schedule first shows the form: ${JSON.stringify(reached)}`);
		await page.eval("[...$('scheduledExportsList').querySelectorAll('button')].find((b) => b.textContent === 'Run now').click(); true");
		await page.until("/^Region pack: File saved — Region-pack .*\\.csv$/.test($('scheduledExportsStatus').textContent)", "the run written to the folder");
		assert(/last run .*: File saved, \d+ rows/.test(await page.eval("$('scheduledExportsList').textContent")), "the list says how the last run went");
		assert(await page.eval("![...$('scheduledExportsList').querySelectorAll('button')].some((b) => /^Add this/.test(b.textContent))"), "a CSV schedule takes no more sheets");
		await page.eval("[...$('scheduledExportsList').querySelectorAll('button')].find((b) => b.textContent === 'Delete').click(); true");
		assert(await page.eval("$('scheduledExportsList').children.length === 1 && document.activeElement.textContent === 'Keep' && /Delete this schedule\\?/.test($('scheduledExportsList').textContent)"), "Delete asks first, in the row, with Keep focused");
		await page.eval("[...$('scheduledExportsList').querySelectorAll('button')].find((b) => b.textContent === 'Delete schedule').click(); true");
		await page.until("$('scheduledExportsList').children.length === 0 && /Deleted the schedule Region pack/.test($('scheduledExportsStatus').textContent)", "the schedule deleted");
		// steward (round 33): a Top N pivot's record and runs said nothing of its rule.
		const top = await page.eval(`(async () => {
			const json = { method: 'POST', headers: { 'Content-Type': 'application/json' } };
			const definition = { format: 'csv', pivot: { source: 'DEMO.PUBLIC.RESTAURANT_PERFORMANCE', rows: ['region'], columns: [], measures: [{ function: 'sum', column: 'net_sales' }], rowRule: { measureIndex: 0, direction: 'desc', limit: 2 } } };
			const { record } = await (await fetch('/api/v1/exports', { ...json, body: JSON.stringify({ ...definition, fileName: 'top' }) })).json();
			const saved = await (await fetch('/api/v1/export-schedules', { ...json, body: JSON.stringify({ name: 'Smoke top', every: 'day', at: '03:00', export: definition }) })).json();
			await fetch('/api/v1/export-schedules/' + saved.id + '/run', { method: 'POST' });
			let run = null;
			for (let tries = 0; tries < 60 && !run; tries += 1) {
				await wait(100);
				run = (await (await fetch('/api/v1/export-schedules')).json()).schedules.find((each) => each.id === saved.id)?.runs?.[0];
			}
			await fetch('/api/v1/export-schedules/' + saved.id, { method: 'DELETE' });
			return { record: JSON.stringify(record), run };
		})()`);
		assert(/Rows kept/.test(top.record) && /Top 2 Region by Sum of Net sales/.test(top.record), `a Top N pivot's record says its rule: ${top.record}`);
		assert(top.run?.rows === 2 && /^Top 2 Region by Sum of Net sales; 2 kept of 6; the others are not in the file/.test(top.run.kept), `and so does its run: ${JSON.stringify(top.run)}`);
		// An Excel schedule takes more sheets: the same pivot again is named once.
		await page.eval("$('scheduleName').value = 'Monday pack'; $('scheduleFormat').value = 'xlsx'; $('scheduleAdd').click(); true");
		await page.until("$('scheduledExportsList').children.length === 1 && [...$('scheduledExportsList').querySelectorAll('button')].some((b) => b.textContent === 'Add this pivot')", "an Excel schedule offers Add this pivot");
		// It already sends this pivot as it is, so adding it again is not offered, and the row says why;
		// the form starts afresh, with no ready-made name for the same schedule again.
		assert(await page.eval("[...$('scheduledExportsList').querySelectorAll('button')].find((b) => b.textContent === 'Add this pivot').disabled && $('scheduleForm').hidden && /Already in this schedule/.test($('scheduledExportsList').textContent) && $('scheduleName').value === '' && $('scheduleHeading').textContent === 'Schedule another pivot'"), "the pivot already in the schedule is not added twice");
		await page.eval("[...$('scheduledExportsList').querySelectorAll('button')].find((b) => b.textContent === 'Delete').click(); true");
		await page.eval("[...$('scheduledExportsList').querySelectorAll('button')].find((b) => b.textContent === 'Delete schedule').click(); true");
		await page.until("$('scheduledExportsList').children.length === 0", "the pack deleted");
		// firstrun (round 28): with none left it still said "Schedule another pivot", with no name.
		assert(await page.eval("$('scheduleHeading').textContent === 'Schedule this pivot' && $('scheduleName').value !== ''"), "with no schedules left the form is a first schedule's again, with a name");
		await page.eval("$('scheduledExportsClose').click(); $('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("says above the sheet that a scheduled export was not emailed, until its list is opened", async () => {
		const send = (method, path, body) => `await fetch('${path}', { method: '${method}', headers: { 'Content-Type': 'application/json' }${body ? `, body: JSON.stringify(${body})` : ""} })`;
		try {
			// Nothing listens on port 1, so the file is written and its email fails.
			await page.eval(`(async () => {
				${send("PUT", "/api/v1/mail-server", "{ host: '127.0.0.1', port: 1, security: 'none', from: 'reports@example.com' }")};
				const pivot = { source: 'DEMO.PUBLIC.RESTAURANT_PERFORMANCE', rows: ['region'], columns: [], measures: [{ function: 'sum', column: 'net_sales' }], filters: [{ column: 'business_date', operator: 'between', value: '2026-10-19', valueTo: '2026-10-25' }] };
				const saved = await (${send("POST", "/api/v1/export-schedules", "{ name: 'Smoke unsent', every: 'day', at: '03:00', emailTo: ['ana@example.com'], export: { format: 'csv', pivot } }")}).json();
				${send("POST", "/api/v1/export-schedules/' + saved.id + '/run")};
				return true;
			})()`);
			await page.until("(async () => { await (await import('/app/schedule-notice.js')).checkScheduleFailures(); return !$('scheduleNotice').hidden; })()", "the notice of the email that failed", 15000);
			const said = await page.eval("$('scheduleNoticeText').textContent + ' | ' + $('scheduleNoticeLive').textContent");
			assert(/“Smoke unsent” was written but not emailed on .* \| .*“Smoke unsent”/.test(said) && !/127\.0\.0\.1/.test(said), `the notice names the schedule, is read out and gives no server: ${said}`);
			await page.reload();
			await page.eval(helpers);
			await agreeToPivots(page);
			await page.until("!$('scheduleNotice').hidden && /Smoke unsent/.test($('scheduleNoticeText').textContent) && dataRows().length > 6", "the notice still there after a reload", 20000);
			await page.eval("$('scheduleNoticeOpen').click(); true");
			await page.until("$('scheduledExportsDialog').open && /Not emailed/.test($('scheduledExportsList').textContent) && $('scheduleNotice').hidden", "the list that says why, and the notice gone");
			await page.eval("$('scheduledExportsClose').click(); true");
			assert(await page.eval("(async () => { await (await import('/app/schedule-notice.js')).checkScheduleFailures(); return $('scheduleNotice').hidden; })()"), "looked at, it does not come back");
		} finally {
			await page.eval("(async () => { if ($('scheduledExportsDialog').open) $('scheduledExportsClose').click(); for (const each of (await (await fetch('/api/v1/export-schedules')).json()).schedules) if (each.name === 'Smoke unsent') await fetch('/api/v1/export-schedules/' + each.id, { method: 'DELETE' }); await fetch('/api/v1/mail-server', { method: 'DELETE' }); return true; })()");
		}
	});

	await step("adds a value's % difference from another value from its menu, as Var %", async () => {
		const tick = (name) => `[...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === '${name}').querySelector('input[type="checkbox"]').click()`;
		await page.eval(`(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Region", "Row")}; ${tick("Net sales")}; await wait(50); ${tick("Transactions")}; await wait(50); $('pivotPanel').querySelector('.pivot-field-menu[data-place="values"][data-index="0"]').click(); return true; })()`);
		await page.until("[...document.querySelectorAll('.context-menu .menu-item')].some((b) => b.textContent === 'Add % difference from Sum of Transactions')", "the % difference in the value's menu");
		await page.eval("[...document.querySelectorAll('.context-menu .menu-item')].find((b) => b.textContent === 'Add % difference from Sum of Transactions').click(); true");
		await page.until("$('pivotMeasures').children.length === 3 && /Var %/.test($('pivotMeasures').children[2].textContent)", "Var % after both values");
		assert(await page.eval("document.activeElement.dataset.place === 'values' && document.activeElement.dataset.index === '2'"), "the keyboard is on the new value");
		await page.eval("$('applyPivotButton').click(); true");
		await page.until("!$('pivotBanner').hidden && /Var %/.test($('gridHead').textContent) && /^\\+[\\d,.]+% · better$/.test(document.querySelector('#gridBody td.pivot-value[data-measure=\"2\"]')?.textContent.trim() || '')", "the % difference as a percentage");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("a pivot of thousands of rows draws only those in view, and still covers them all", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			${pivotUi.field("Region", "Row")}; await wait(50);
			${pivotUi.field("Restaurant", "Row")}; await wait(50);
			const date = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Business date');
			const bucket = date.querySelector('select'); bucket.value = 'month'; fire(bucket, 'change'); await wait(50);
			[...date.querySelectorAll('button')].find((b) => b.textContent === 'Column').click(); await wait(50);
			$('pivotLeafLimit').value = '5000'; fire($('pivotLeafLimit'), 'change'); await wait(50);
			$('applyPivotButton').click(); return true;
		})()`);
		const all = "Number($('gridWrap').getAttribute('aria-rowcount'))";
		await page.until(`!$('pivotBanner').hidden && ${all} > 4000`, "the pivot of thousands of rows", 30000);
		const cells = "document.querySelectorAll('#gridBody td').length";
		const few = async (when) => {
			const drawn = await page.eval(cells);
			assert(drawn > 100 && drawn < 2500, `${when}, ${drawn} cells are drawn`);
		};
		await few("at the top");
		// The view is never blank, wherever it is scrolled to.
		const blank = "(() => { const grid = $('gridWrap').getBoundingClientRect(); const rows = [...document.querySelectorAll('#gridBody tr:not(.virtual-spacer)')].map((row) => row.getBoundingClientRect()); return Math.max(0, rows[0].top - grid.top - 60) + Math.max(0, grid.bottom - rows.at(-1).bottom - 30); })()";
		await page.eval("$('gridWrap').scrollTop = 40000; true");
		await page.until(`${blank} === 0`, "rows drawn in the middle");
		await few("in the middle");
		await page.eval("$('gridWrap').focus(); true");
		await page.press("End", { ctrl: true });
		await page.until("/Grand total/.test(document.querySelector('#gridBody td.active-cell')?.parentElement.textContent || '')", "Ctrl+End on the grand total");
		const last = await page.eval(`(() => { const row = document.querySelector('#gridBody td.active-cell').parentElement; return JSON.stringify([Number(row.getAttribute('aria-rowindex')), ${all}]); })()`);
		assert(new Set(JSON.parse(last)).size === 1, `the grand total is the last row for a screen reader too: ${last}`);
		await few("at the end");
		// Closing the group above the total, from a row at the foot of the pivot.
		const rowsBefore = await page.eval(all);
		await page.press("ArrowUp");
		const left = await page.eval("document.querySelector('#gridBody td.active-cell').parentElement.textContent");
		assert(/[\d,]+ more rows not shown$/.test(left) && /[\d,]+ of [\d,]+ rows are missing;/.test(await page.eval("$('pivotBannerText').textContent")), `the rows past the cell limit are said to be missing: ${left}`);
		await page.press("ArrowUp");
		await page.press("ArrowLeft", { alt: true, shift: true });
		await page.until(`${all} < ${rowsBefore} - 50 && document.querySelector('#gridBody td.active-cell')?.parentElement.querySelector('button[data-group]')?.getAttribute('aria-expanded') === 'false'`, "the group closed, its own row the active one");
		await page.press("ArrowRight", { alt: true, shift: true });
		await page.until(`${all} === ${rowsBefore}`, "the group opened again");
		// Everything is selected, summed and copied, not only what is drawn.
		await page.press("a", { ctrl: true });
		await page.until("/^Count [\\d,]{6,}/.test($('selectionSummary').textContent)", "the status bar counting the whole pivot");
		const lines = await page.eval("import('/app/pivot-selection.js').then(({ writePivotSelection }) => { let text = ''; writePivotSelection({ setData: (kind, value) => { if (kind === 'text/plain') text = value; } }); return text.split('\\n').length; })");
		assert(lines === rowsBefore - 1, `every row is copied: ${lines} of ${rowsBefore - 1}`);
		await few("with everything selected");
		// Ctrl+F finds a row of the pivot that is not drawn, and goes to it.
		await page.press("f", { ctrl: true });
		await page.until("!$('findBar').hidden", "the find bar over the pivot");
		await page.eval("$('findInput').value = 'Grand total'; fire($('findInput'), 'input'); $('gridWrap').scrollTop = 0; true");
		await page.until("/^1 of 1$/.test($('findStatus').textContent)", "the one match in the pivot");
		await page.eval("$('findNext').click(); true");
		await page.until("/Grand total/.test(document.querySelector('#gridBody td.active-cell')?.parentElement.textContent || '')", "Find on the grand total's row");
		await page.eval("$('findInput').value = 'no such row'; fire($('findInput'), 'input'); true");
		await page.until("$('findStatus').textContent === 'No matches in this pivot'", "Find saying the pivot has none");
		await page.eval("$('findInput').value = ''; $('findClose').click(); true");
		// With two values the headings take two lines; a row reached from below
		// is still wholly under them, and each row keeps its number.
		await page.eval("(async () => { const { state } = await import('/app/state.js'); const { actions } = await import('/app/actions.js'); state.pivot = { ...state.pivot, measures: [...state.pivot.measures, { function: 'count', column: '' }] }; state.pivotResult = null; await actions.loadPivot(); return true; })()");
		await page.until(`Boolean(document.querySelector('#gridHead tr.pivot-band')) && ${all} === ${rowsBefore}`, "two lines of headings", 30000);
		await page.eval("$('gridWrap').focus(); true");
		await page.press("End", { ctrl: true });
		await page.press("Home", { ctrl: true });
		const place = JSON.parse(await page.eval("(() => { const cell = document.querySelector('#gridBody td.active-cell'); const heading = document.querySelector('#gridHead tr:not(.pivot-band) th:nth-child(2)'); return JSON.stringify([Math.round(cell.getBoundingClientRect().top - heading.getBoundingClientRect().bottom), cell.parentElement.children[0].textContent, cell.parentElement.getAttribute('aria-rowindex')]); })()"));
		assert(Math.abs(place[0]) <= 1 && place[1] === "2" && place[2] === "2", `the first row is right under the headings, numbered 2: ${place.join(", ")}`);
		// scale (round 29): a rebuild left the totals cut to "$3,93…", the panel or
		// a rebuild could hide the active cell, and a new order was followed down.
		const settled = "import('/app/state.js').then(async ({ state }) => { await wait(400); return !state.pivotController && Boolean(state.pivotResult) && document.querySelectorAll('#gridBody td.pivot-value').length > 0; })";
		const where = async () => JSON.parse(await page.eval(`(() => { const grid = $('gridWrap'); const view = grid.getBoundingClientRect(); const cell = document.querySelector('#gridBody td.active-cell'); const box = cell?.getBoundingClientRect(); return JSON.stringify({ ref: $('cellReference').value, label: cell?.parentElement.querySelector('.pivot-label')?.textContent || '', top: grid.scrollTop, left: grid.scrollLeft, seen: Boolean(box) && box.top >= $('gridHead').getBoundingClientRect().bottom - 1 && box.bottom <= view.top + grid.clientHeight + 1 && box.left >= view.left && box.right <= view.left + grid.clientWidth + 1 }); })()`));
		const rebuild = async (change) => {
			await page.eval(`(async () => { const { state } = await import('/app/state.js'); const { actions } = await import('/app/actions.js'); state.pivot = { ...state.pivot, ...(${change}) }; await actions.loadPivot(); return true; })()`);
			await page.until(settled, "the pivot built again", 30000);
		};
		// Values the right edge cuts are drawn in the part that shows when they
		// all fit there, and run off the edge otherwise; never as #####.
		const cut = "(() => { const grid = $('gridWrap'); const edge = grid.getBoundingClientRect().left + grid.clientWidth; const cell = [...document.querySelector('#gridBody td.active-cell').parentElement.querySelectorAll('td.pivot-value')].find((each) => { const box = each.getBoundingClientRect(); return box.left < edge - 1 && box.right > edge + 1; }); return JSON.stringify(cell ? [Math.round(cell.getBoundingClientRect().right - edge), Math.round(parseFloat(getComputedStyle(cell).paddingRight)), cell.classList.contains('runs-past-edge'), document.querySelectorAll('#gridBody .does-not-fit').length] : null); })()";
		await page.eval(`(async () => { const grid = $('gridWrap'); grid.scrollLeft = 200; await wait(200); const edge = grid.getBoundingClientRect().left + grid.clientWidth; const cell = [...document.querySelectorAll('#gridBody tr:nth-child(3) td.pivot-value')].find((each) => each.getBoundingClientRect().right > edge + 1); grid.scrollLeft += Math.round(cell.getBoundingClientRect().right - edge) - 30; await wait(200); return true; })()`);
		for (const when of ["scrolled there", "built again"]) {
			const [hidden, padding, runs, marked] = JSON.parse(await page.eval(cut)) || [];
			assert(hidden > 0 && (runs || padding >= hidden) && marked === 0, `${when}, the half-seen value is drawn clear of the edge or runs past it: ${hidden} px hidden, ${padding} px of room, ${marked} marked`);
			if (when === "scrolled there") await rebuild("{}");
		}
		// The active cell is followed while the order stays, and a new order opens on its first row.
		await page.eval("$('gridWrap').scrollLeft = 0; $('gridWrap').scrollTop = 1500; true");
		await page.until(`${blank} === 0`, "rows drawn further down");
		await page.eval("(() => { const cell = document.querySelectorAll('#gridBody tr:not(.virtual-spacer)')[20].querySelectorAll('td.pivot-value')[1]; for (const type of ['mousedown', 'mouseup', 'click']) cell.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 })); })(); true");
		const picked = await where();
		await rebuild("{ measures: state.pivot.measures.slice(0, 1) }");
		const followed = await where();
		assert(followed.seen && followed.label === picked.label && followed.top > 1000, `another value keeps the active cell, in view: ${JSON.stringify([picked, followed])}`);
		await rebuild("{ rowRule: { measureIndex: 0, direction: 'asc', limit: 0, operator: '', value: 0 } }");
		const ranked = await where();
		assert(ranked.seen && ranked.top === 0 && ranked.left === 0 && /^A\d$/.test(ranked.ref), `a new order opens at its top left: ${JSON.stringify([followed, ranked])}`);
		// The panel opening over the active cell's room moves the view with it, and not one left behind.
		await page.eval("$('pivotPanel').hidden || $('closePivotButton').click(); $('gridWrap').focus(); true");
		await page.press("End");
		await page.eval("wait(400)");
		await page.eval("$('pivotButton').click(); true");
		await page.eval("wait(600)");
		assert((await where()).seen, `the active cell stays in view beside the panel: ${JSON.stringify(await where())}`);
		await page.eval("$('closePivotButton').click(); wait(600)");
		await page.eval("$('gridWrap').scrollTop = 3000; wait(300)");
		await page.eval("$('pivotButton').click(); true");
		await page.eval("wait(600)");
		assert((await where()).top === 3000, `a view scrolled away from the active cell stays where it is: ${JSON.stringify(await where())}`);
		// Other fields open at the top left.
		await rebuild("{ rows: ['region', 'status'], rowRule: null }");
		const reshaped = await where();
		assert(reshaped.seen && reshaped.top === 0 && reshaped.left === 0, `a pivot of other fields opens at its top left: ${JSON.stringify(reshaped)}`);
		// Update in the banner applies what waits in the panel, open or closed.
		const rows = "import('/app/state.js').then(({ state }) => state.pivot.rows.concat(state.pivot.columns).join())";
		const stale = "import('/app/state.js').then(async ({ state }) => { const { actions } = await import('/app/actions.js'); state.pivotStale = true; actions.render(); $('pivotStaleButton').click(); return true; })";
		await page.eval(`(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); if (!$('discardPivotButton').hidden) $('discardPivotButton').click(); await wait(100); ${pivotUi.field("Status", "Row")}; await wait(50); return true; })()`);
		await page.eval(stale);
		await page.until(`${rows}.then((text) => text === 'region,business_date@month')`, "the panel's change applied by the banner's Update");
		await page.until(settled, "the pivot by region", 30000);
		await page.eval(`(async () => { ${pivotUi.field("Status", "Row")}; await wait(50); $('closePivotButton').click(); await wait(200); return true; })()`);
		await page.eval(stale);
		await page.until(`${rows}.then((text) => text === 'region,status,business_date@month')`, "and with the panel closed");
		await page.until(settled, "the pivot by region and status", 30000);
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("after Update the panel has no changes waiting, even when a sort by a value was let go", async () => {
		await page.eval(`(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Region", "Row")}; await wait(50); $('applyPivotButton').click(); return true; })()`);
		await page.until("!$('pivotBanner').hidden && document.querySelectorAll('#gridBody td.pivot-value').length >= 6", "a pivot by region");
		// Sorted by its value, as a click on the value's heading does.
		await page.eval("$('pivotPanel').hidden || $('closePivotButton').click(); true");
		const sorted = "import('/app/state.js').then(({ state }) => Boolean(state.pivot?.rowRule))";
		for (let tries = 0; tries < 3 && !(await page.eval(sorted)); tries += 1) {
			await page.eval("[...document.querySelectorAll('#gridHead th')].find((th) => /Count/.test(th.textContent)).click(); true");
			await page.until("!$('pivotBanner').hidden", "the sorted pivot", 5000);
		}
		assert(await page.eval(sorted), "the pivot is sorted by its value");
		// A new row field lets that sort go, from the pivot and the panel alike.
		await page.eval(`(async () => { $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Status", "Row")}; await wait(50); $('applyPivotButton').click(); return true; })()`);
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.includes('Status')", "the pivot by region and status");
		await page.until("$('pivotPanelNote').textContent === 'Summarized in Snowflake' && $('discardPivotButton').hidden", "no changes waiting after Update");
		// A group closes and opens from the keyboard, and stays closed after Update.
		const groupRows = "document.querySelectorAll('#gridBody tr').length";
		await page.eval("$('gridWrap').focus(); true");
		await page.press("ArrowDown");
		const before = await page.eval(groupRows);
		await page.press("ArrowLeft", { alt: true, shift: true });
		await page.until(`${groupRows} < ${before} && / collapsed$/.test($('gridAnnouncer').textContent)`, "a group collapsed and announced");
		const after = await page.eval(groupRows);
		// The rows look the same before and after: wait for the update to start and end.
		await page.eval("(async () => { const grid = $('gridWrap'); window.smokeUpdates = 0; new MutationObserver((_, observer) => { if (grid.getAttribute('aria-busy') === 'false') { window.smokeUpdates += 1; observer.disconnect(); } }).observe(grid, { attributes: true, attributeFilter: ['aria-busy'] }); $('applyPivotButton').click(); return true; })()");
		await page.until(`window.smokeUpdates > 0 && !$('pivotBanner').hidden && ${groupRows} === ${after}`, "still collapsed after Update");
		await page.eval("$('gridWrap').focus(); true");
		await page.press("ArrowRight", { alt: true, shift: true });
		await page.until(`${groupRows} === ${before}`, "expanded again");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("keeps the latest whole months, holds the row labels when scrolled, and names each month once above its values", async () => {
		const build = (rows, columns) => page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const { state } = await import('/app/state.js');
			state.pivotDraft = { rows: ${JSON.stringify(rows)}, columns: ${JSON.stringify(columns)}, layout: "tabular", wholePeriods: true, latestPeriods: 2, measures: ["net_sales", "transactions", "labor_pct"].map((column) => ({ function: "sum", column })) };
			$('applyPivotButton').click(); return true;
		})()`);
		await build(["region", "business_date@month"], []);
		await page.until("/Aug and Sep 2026, the latest two whole months/.test($('pivotBannerText').textContent) && document.querySelectorAll('#gridBody td.pivot-value').length > 30", "the latest two whole months", 30000);
		assert(await page.eval("$('pivotWholePeriods').checked && $('pivotLatestPeriods').value === '2' && !/Jul 2026|Oct 2026/.test($('gridBody').textContent)"), "the panel shows the choice and no other month is in the pivot");
		const edges = `(() => { const grid = $('gridWrap').getBoundingClientRect(); const box = (cell) => { const at = cell.getBoundingClientRect(); return { left: at.left - grid.left, right: at.right - grid.left }; }; const heads = [...document.querySelectorAll('#gridHead tr:last-child th')]; const active = document.querySelector('#gridBody .active-cell'); return { width: $('gridWrap').clientWidth, scrollable: $('gridWrap').scrollWidth > $('gridWrap').clientWidth + 1, labels: heads.slice(1, 3).map(box), last: box(heads.at(-1)), active: box(active) }; })()`;
		await page.eval("document.querySelector('#gridBody td.pivot-value').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); $('gridWrap').focus(); pressKey('End'); true");
		await page.eval("wait(400)");
		const end = await page.eval(edges);
		assert(!end.scrollable || Math.abs(end.last.right - end.width) <= 2, `the last column ends at the edge: ${JSON.stringify(end)}`);
		assert(end.labels[0].left >= 0 && end.labels[1].left >= end.labels[0].right - 1, `the row labels stay in view: ${JSON.stringify(end)}`);
		await build(["region"], ["business_date@month"]);
		await page.until("document.querySelector('#gridHead tr.pivot-band')", "the months above their values");
		const heads = await page.eval("({ rows: document.querySelectorAll('#gridHead tr').length, band: [...document.querySelectorAll('#gridHead .pivot-band-text')].map((text) => text.textContent), first: document.querySelector('#gridHead tr:last-child').children[2].textContent, number: document.querySelector('#gridBody .row-number').textContent })");
		assert(heads.rows === 2 && heads.band.join() === "Aug 2026,Sep 2026,Total" && heads.first === "Aug 2026 · Sum of Net sales" && heads.number === "2", `each month once, its values named in full for copying, and row numbers as before: ${JSON.stringify(heads)}`);
		const moved = await page.eval(edges);
		assert(Math.abs(moved.active.left - moved.labels[0].left) <= 2 && await page.eval("$('gridWrap').scrollLeft === 0 && $('gridWrap').scrollTop === 0"), `the pivot opens at its top left after the month moved to Columns: ${JSON.stringify(moved)}`);
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("keeps the old pivot greyed while a new one is built, undoes updates and sorts without a read, and Refresh reads again", async () => {
		const build = (columns) => page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const { state } = await import('/app/state.js');
			state.pivotDraft = { ...state.pivotDraft, rows: ["region"], columns: ${JSON.stringify(columns)}, measures: [{ function: "sum", column: "net_sales" }] };
			$('applyPivotButton').click(); return true;
		})()`);
		const built = (columns) => page.until(`import('/app/state.js').then(({ state }) => !state.pivotController && Boolean(state.pivotResult) && state.pivot.columns.join() === ${JSON.stringify(columns.join())} && document.querySelectorAll('#gridBody td.pivot-value').length > 5)`, `the pivot by ${columns.join() || "rows only"}`, 30000);
		await build([]);
		await built([]);
		const labels = "[...document.querySelectorAll('#gridBody tr')].map((row) => row.textContent).join('|')";
		const first = await page.eval(labels);
		// The next request to Snowflake waits until it is let go, and each is counted.
		await page.eval("(() => { window.pivotReads = []; window.letGo = null; const real = window.fetch; window.plainFetch = real; window.fetch = async (url, options = {}) => { if (!/\\/api\\/v1\\/pivot$/.test(String(url))) return real(url, options); window.pivotReads.push(JSON.parse(options.body).fresh === true); if (window.holdPivots) await new Promise((resolve, reject) => { window.letGo = resolve; options.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))); }); return real(url, options); }; window.holdPivots = true; return true; })()");
		await build(["status"]);
		await page.until("Boolean(window.letGo)", "the new pivot being read");
		const during = await page.eval(`({ text: ${labels}, greyed: Boolean(document.querySelector('.connected-table-frame.pivot-updating')), inert: $('gridBody').inert, banner: $('pivotBannerText').textContent })`);
		assert(during.text === first && during.greyed && during.inert && /^Updating… the numbers below are from before the change/.test(during.banner), `the old pivot stays, greyed: ${JSON.stringify(during)}`);
		await page.eval("$('loadingCancel').click(); true");
		await built([]);
		const cancelled = await page.eval(`({ text: ${labels}, greyed: Boolean(document.querySelector('.connected-table-frame.pivot-updating')), inert: $('gridBody').inert })`);
		assert(cancelled.text === first && !cancelled.greyed && !cancelled.inert, `Cancel puts it back: ${JSON.stringify(cancelled)}`);
		await page.eval("window.holdPivots = false; true");
		await build(["status"]);
		await built(["status"]);
		// Undo and redo through the update draw the results kept, with no read.
		const reads = await page.eval("window.pivotReads.length");
		await page.eval("$('gridWrap').focus(); true");
		await page.press("z", { ctrl: true });
		await built([]);
		assert(await page.eval(labels) === first, "undo puts the earlier pivot back");
		await page.press("y", { ctrl: true });
		await built(["status"]);
		const unsorted = await page.eval(labels);
		await page.eval("import('/app/pivot-grid.js').then(({ sortPivotRowsBy }) => { sortPivotRowsBy(0, 'asc'); return true; })");
		await page.until(`${labels} !== ${JSON.stringify(unsorted)}`, "the rows sorted");
		await page.eval("$('gridWrap').focus(); true");
		await page.press("z", { ctrl: true });
		await page.until(`${labels} === ${JSON.stringify(unsorted)}`, "the sort undone");
		assert(await page.eval("window.pivotReads.length") === reads, "undo, redo and the sort asked Snowflake nothing");
		// Refresh reads again rather than showing the answer held for a few minutes.
		await page.eval("$('refreshButton').click(); true");
		await page.until(`window.pivotReads.length > ${reads}`, "Refresh reading the pivot");
		await built(["status"]);
		const refreshed = await page.eval("({ fresh: window.pivotReads.at(-1), time: $('queryTime').textContent })");
		assert(refreshed.fresh && refreshed.time !== "Cached", `Refresh reads again: ${JSON.stringify(refreshed)}`);
		await page.eval("window.fetch = window.plainFetch; $('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("compares the latest whole month with the one before in one step from the date's chip or its heading", async () => {
		const compared = "(() => { const text = $('gridHead').textContent; return (text.match(/% change/g) || []).length === 1 && document.querySelectorAll('#gridHead .pivot-band-cell').length === 2; })()";
		const chip = "document.querySelector('#pivotColumns .pivot-compare')";
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const { state } = await import('/app/state.js');
			state.pivotDraft = { rows: ["region"], columns: ["business_date@month"], measures: [{ function: "sum", column: "net_sales" }] };
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until(`document.querySelectorAll('#gridHead th').length > 12 && ${chip}?.getAttribute('aria-pressed') === 'false'`, "every month, and the button to compare", 30000);
		await page.eval(`${chip}.click(); true`);
		assert(await page.eval(`${chip}.textContent === 'Compared with the previous month' && ${chip}.getAttribute('aria-pressed') === 'true' && document.activeElement === ${chip}`), "the button says it is on, and keeps the keyboard");
		await page.eval("$('applyPivotButton').click(); true");
		await page.until(compared, "two whole months and one change", 30000);
		assert(/Aug and Sep 2026/.test(await page.eval("$('pivotBannerText').textContent")), "the latest whole months");
		await page.eval("(() => { const head = [...document.querySelectorAll('#gridHead .pivot-band-cell')].find((each) => each.textContent.includes('Sep 2026')); head.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 })); return true; })()");
		await page.until("[...document.querySelectorAll('[role=menuitem]')].some((item) => item.offsetParent && item.textContent === 'Stop comparing with the previous month')", "the heading's menu");
		await page.eval("[...document.querySelectorAll('[role=menuitem]')].find((item) => item.offsetParent && item.textContent === 'Stop comparing with the previous month').click(); true");
		await page.until("!$('gridHead').textContent.includes('% change') && document.querySelectorAll('#gridHead th').length > 12", "every month again", 30000);
		await page.eval("$('gridWrap').focus(); true");
		await page.press("z", { ctrl: true });
		await page.until(compared, "one undo to bring the comparison back", 30000);
		// A chart with no title of its own names the two months, and its settings say why its bars look alike.
		await page.eval("$('chartButton').click(); true");
		await page.until("$('chartDialog').open && /by Region, Aug 2026 and Sep 2026$/.test($('chartTitle').placeholder)", "the default title with its months");
		assert(/^Bars start at zero/.test(await page.eval("$('chartLabelsHint').textContent")), "the note on bars that look the same height");
		await page.eval("$('deleteChartButton').click(); true");
	});

	await step("sorts by one month through a reload at once, marks the partial total, folds the bar and keeps the latest two months from the menu", async () => {
		const labels = "[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row) .pivot-label span:last-of-type')].map((n) => n.textContent).join()";
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const { state } = await import('/app/state.js');
			state.pivotDraft = { rows: ["region"], columns: ["business_date@month"], measures: [{ function: "sum", column: "net_sales" }, { function: "sum", column: "net_sales", name: "% change", showAs: "percentDiffFromPreviousColumn" }] };
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("document.querySelector('#gridBody .pivot-total-row') && /worked out from a partial period/.test($('pivotBannerText').textContent)", "the pivot by month", 30000);
		const change = await page.eval("(() => { const cell = document.querySelector('#gridBody .pivot-total-row').children[4]; return { text: cell.textContent, marks: cell.className }; })()");
		assert(/%$/.test(change.text) && /pivot-partial-drawn/.test(change.marks) && !/favourable/.test(change.marks), `the grand total's change from a partial month is marked as the rows' are: ${JSON.stringify(change)}`);
		// The first month and the total have no month before them: no blank change is drawn there.
		const laid = await page.eval("(() => { const heads = [...document.querySelectorAll('#gridHead tr:last-child th')]; const rows = [...document.querySelectorAll('#gridBody tr')]; return { changes: heads.filter((head) => head.dataset.measure === '1').map((head) => head.textContent), first: heads[2].textContent, last: heads.at(-1).textContent, even: rows.every((row) => row.children.length === heads.length), spans: [...document.querySelectorAll('#gridHead .pivot-band-cell')].map((cell) => cell.colSpan).join('') }; })()");
		assert(!laid.changes.some((text) => text.startsWith(laid.first.split(" · ")[0]) || text.startsWith("Total")) && laid.changes.length > 5 && /^Total · Sum/.test(laid.last) && laid.even && /^12+1$/.test(laid.spans), `no blank change columns: ${JSON.stringify(laid)}`);
		const bar = "({ shown: $('pivotBannerText').innerText, expanded: $('pivotBannerDetails').getAttribute('aria-expanded') })";
		const folded = await page.eval(bar);
		assert(folded.expanded === "false" && /Data ends/.test(folded.shown) && /partial period/.test(folded.shown) && !/totals cover/.test(folded.shown), `warnings stay in view and the rest is folded: ${JSON.stringify(folded)}`);
		await page.eval("$('pivotBannerDetails').focus(); true");
		await page.press("Enter");
		const open = await page.eval(bar);
		assert(open.expanded === "true" && /totals cover the whole table/.test(open.shown), `Details opens from the keyboard: ${JSON.stringify(open)}`);
		await page.press("Enter");
		// Reloaded in the same task as the sort, so its write has not finished.
		const total = await page.eval(labels);
		await page.eval("(async () => { const { sortPivotRowsBy } = await import('/app/pivot-grid.js'); const cell = [...document.querySelectorAll('#gridBody td.pivot-value')].find((each) => each.pivotColumn?.label === 'Sep 2026'); sortPivotRowsBy(0, 'desc', cell.pivotColumn); location.reload(); return true; })()");
		await page.eval("new Promise((resolve) => setTimeout(resolve, 500))").catch(() => {});
		await page.until("document.readyState === 'complete' && !!window.GridlineApi", "the page to reload");
		await page.eval(helpers);
		await page.until("/sorted by Net sales in Sep 2026, largest first/.test($('pivotBannerText').textContent) && document.querySelector('#gridBody .pivot-total-row')", "the sort by Sep 2026 after the reload", 30000);
		assert((await page.eval(labels)).startsWith("Northeast") && !total.startsWith("Northeast"), "the rows are in September's order");
		// firstrun (round 31): a month heading's menu sorted by the total of every month, and by a blank change's.
		const headingMenu = async (month, measure) => {
			await page.eval(`(() => { const head = [...document.querySelectorAll('#gridHead th')].find((each) => (each.pivotColumn?.label || 'Total') === ${JSON.stringify(month)} && each.dataset.measure === '${measure}'); head.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 })); return true; })()`);
			await page.until("[...document.querySelectorAll('[role=menuitem]')].some((item) => item.offsetParent && item.textContent === 'Sort largest to smallest')", `the menu of ${month}`);
			return page.eval("[...document.querySelectorAll('[role=menuitem]')].filter((item) => item.offsetParent && /^Sort /.test(item.textContent)).map((item) => item.getAttribute('aria-disabled') === 'true')");
		};
		const pick = (label) => page.eval(`[...document.querySelectorAll('[role=menuitem]')].find((item) => item.offsetParent && item.textContent === ${JSON.stringify(label)}).click(); true`);
		assert((await headingMenu("Sep 2026", 0)).join() === "true,false", "September's order is in place, for its heading too");
		await pick("Sort smallest to largest");
		await page.until("/sorted by Net sales in Sep 2026, smallest first/.test($('pivotBannerText').textContent)", "September's heading sorting by September");
		await headingMenu("Sep 2026", 1);
		await pick("Sort largest to smallest");
		await page.until("/sorted by % change in Sep 2026, largest first/.test($('pivotBannerText').textContent)", "the sort by September's change");
		const changes = await page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row)')].map((row) => [...row.children].find((cell) => cell.pivotColumn?.label === 'Sep 2026' && cell.dataset.measure === '1')).filter(Boolean).map((cell) => parseFloat(cell.textContent.replace('\u2212', '-')))");
		assert(changes.length > 2 && changes.every((value, index) => !index || value <= changes[index - 1]), `largest change first: ${changes.join()}`);
		await page.eval("$('gridWrap').scrollLeft = 5000; if ($('pivotPanel').hidden) $('pivotButton').click(); pivotReady().then(() => wait(500))"); // A scroll closes an open menu: let it settle.
		await page.eval("document.querySelector('#pivotPanel .pivot-field-menu[data-place=columns]').click(); true");
		const menu = await page.eval("[...document.querySelectorAll('[role=menuitem]')].filter((item) => item.offsetParent).map((item) => item.textContent)");
		assert(menu.includes("Latest 2 whole months"), `the month's menu offers its latest two: ${JSON.stringify(menu)}`);
		await page.eval("(async () => { [...document.querySelectorAll('[role=menuitem]')].find((item) => item.textContent === 'Latest 2 whole months').click(); await wait(100); $('applyPivotButton').click(); return true; })()");
		await page.until("/the latest two whole months/.test($('pivotBannerText').textContent)", "the latest two whole months", 30000);
		await page.until("$('gridWrap').scrollLeft === 0", "the first month in view again");
		await page.eval("$('closePivotButton').click(); true");
		await page.eval("$('chartButton').click(); true");
		await page.until("$('chartDialog').open", "the chart settings");
		assert(await page.eval("$('chartType').value === 'bar' && !$('chartSwitch').checked"), "two months of six regions start as bars by region");
		await page.eval("$('deleteChartButton').click(); $('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	// scale (round 32): every column of a year of days was drawn, which froze the page for seconds.
	await step("draws a wide pivot by the columns near the view, with every one to scroll, select and hear", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const { state } = await import('/app/state.js');
			state.pivotDraft = { rows: ["region", "status"], columns: ["business_date"], measures: [{ function: "sum", column: "net_sales" }], leafLimit: 25000 };
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("document.querySelector('#gridBody .pivot-total-row') && document.querySelectorAll('#gridHead .virtual-column-spacer').length === 2", "the pivot by day", 30000);
		// Every drawn value stands under the heading with its place, wherever the view is.
		const seen = "(() => { const heads = new Map([...document.querySelectorAll('#gridHead th[aria-colindex]')].map((head) => [head.getAttribute('aria-colindex'), head])); const cells = [...document.querySelectorAll('#gridBody td.pivot-value')]; const grid = $('gridWrap'); const right = Math.max(...cells.map((cell) => cell.getBoundingClientRect().right)); return { cells: cells.length, count: Number(grid.getAttribute('aria-colcount')), under: cells.every((cell) => Math.abs(cell.getBoundingClientRect().left - heads.get(cell.getAttribute('aria-colindex')).getBoundingClientRect().left) < 1), filled: right >= grid.getBoundingClientRect().left + grid.clientWidth - 1, last: heads.has(grid.getAttribute('aria-colcount')) }; })()";
		const start = await page.eval(seen);
		assert(start.count > 300 && start.cells < 600 && start.under && start.filled && !start.last, `only the columns near the view: ${JSON.stringify(start)}`);
		await page.eval("$('gridWrap').scrollLeft = 20000; true");
		await page.until(`(() => { const seen = ${seen}; return seen.under && seen.filled; })()`, "the columns further along");
		await page.eval("$('gridWrap').focus(); true");
		await page.press("End", { ctrl: true });
		await page.until(`(() => { const seen = ${seen}; return seen.last && seen.under && $('gridActiveCell')?.getAttribute('aria-colindex') === String(seen.count); })()`, "the last column, selected");
		await page.press("Home", { ctrl: true });
		await page.until("$('gridWrap').scrollLeft === 0 && $('gridActiveCell')?.getAttribute('aria-colindex') === '2'", "the first column again");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	// scale (round 32): the rest of a Top N inside each region could not be shown as Other, and nothing said why.
	await step("shows the rest of each group of a Top N as its own Other, on the grid and in a chart", async () => {
		const apply = (rule) => page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const { state } = await import('/app/state.js');
			state.pivotDraft = { rows: ["region", "restaurant"], columns: [], measures: [{ function: "sum", column: "net_sales" }], rowRule: { measureIndex: 0, direction: "desc", limit: 5, field: "restaurant", ...${JSON.stringify(rule)} } };
			$('applyPivotButton').click(); return true;
		})()`);
		await apply({ other: true });
		await page.until("document.querySelectorAll('#gridBody .pivot-other-row').length === 6 && !$('pivotRankOther').disabled && $('pivotRankOtherNote').hidden", "an Other in each region", 30000);
		const groups = await page.eval("(() => { const groups = []; const value = (row) => Number(row.querySelector('.pivot-value').textContent.replace(/[^0-9.-]/g, '')); for (const row of document.querySelectorAll('#gridBody tr:not(.pivot-total-row)')) { if (row.classList.contains('pivot-parent-row')) groups.push({ label: row.children[1].textContent, total: value(row), sum: 0, rows: 0 }); else { groups.at(-1).sum += value(row); groups.at(-1).rows += 1; } } return groups; })()");
		assert(groups.length === 6 && groups.every((group) => group.rows === 6 && Math.abs(group.total - group.sum) <= 6 && !/rows shown/.test(group.label)), `five restaurants and Other make each region's total: ${JSON.stringify(groups)}`);
		assert(await page.eval("document.querySelector('#gridBody .pivot-total-row').textContent.includes('Grand total') && /^Other \\([\\d,]+ items\\)$/.test(document.querySelector('.pivot-other-row').children[1].textContent)"), "Other says how many it holds, and the total is the rows' total");
		await page.eval("$('closePivotButton').click(); $('chartButton').click(); true");
		await page.until("$('chartDialog').open && !$('chartIncludeOtherLabel').hidden", "the chart settings, with Include Other");
		await page.eval("$('chartType').value = 'bar'; fire($('chartType'), 'change'); $('chartTitle').value = 'Group Other'; $('chartForm').requestSubmit(); true");
		const bars = "[...[...document.querySelectorAll('#chartDock .chart-card')].find((card) => card.textContent.includes('Group Other'))?.querySelectorAll('rect.chart-mark') || []]";
		const others = `${bars}.filter((bar) => /Other \\(/.test(bar.querySelector('title').textContent))`;
		// scale (round 33): they dwarf the five shown, so a new chart starts without them and says so.
		await page.until(`${bars}.length > 0 && ${others}.length === 0 && !$('chartIncludeOther').checked && /Other in each group left out, .*% of the total/.test(document.querySelector('#chartDock').textContent)`, "the chart without the Others, saying so");
		if (!await page.eval("$('chartDialog').open")) await page.eval("[...document.querySelectorAll('#chartDock .chart-card')].find((card) => card.textContent.includes('Group Other')).querySelector('.chart-card-header button').click(); true");
		await page.until("$('chartDialog').open", "its settings");
		await page.eval("$('chartIncludeOther').checked = true; fire($('chartIncludeOther'), 'change'); $('chartForm').requestSubmit(); true");
		await page.until(`${others}.length >= 4`, "a bar for each region's Other");
		const sheets = await page.eval("import('/app/state.js').then(({ state }) => state.worksheets.length)");
		await page.eval(`${others}[0].dispatchEvent(new MouseEvent('click', { bubbles: true })); true`);
		await page.until("/Other adds up several items/.test(document.body.textContent)", "why Other opens no rows");
		assert(await page.eval("import('/app/state.js').then(({ state }) => state.worksheets.length)") === sheets, "no worksheet is made for Other");
		await page.eval("(async () => { const { state } = await import('/app/state.js'); [...document.querySelectorAll('#chartDock .chart-card')].find((card) => card.textContent.includes('Group Other')).querySelector('.chart-card-header button').click(); return true; })()");
		await page.until("$('chartDialog').open && $('chartTitle').value === 'Group Other'", "its settings");
		await page.eval("$('chartIncludeOther').checked = false; $('chartForm').requestSubmit(); true");
		await page.until(`${bars}.length > 0 && ${others}.length === 0`, "the chart without them");
		await page.eval("[...document.querySelectorAll('#chartDock .chart-card')].find((card) => card.textContent.includes('Group Other')).querySelector('.chart-card-header button').click(); true");
		await page.until("$('chartDialog').open", "its settings again");
		await page.eval("$('deleteChartButton').click(); true");
		await apply({ other: true, operator: "greater_than", value: 5 });
		await page.until("!document.querySelector('#gridBody .pivot-other-row') && $('pivotRankOther').disabled && !$('pivotRankOtherNote').hidden && /value filter can leave out whole groups/.test($('pivotRankOtherNote').textContent)", "why a value filter has none, beside the box", 30000);
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});
	await step("shows on screen only, on another worksheet, a figure that a pivot hiding small groups shows", async () => {
		await fresh(page, baseUrl);
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const { state } = await import('/app/state.js');
			state.pivotDraft = { rows: ["region"], columns: [], measures: [{ function: "count", column: "" }, { function: "sum", column: "net_sales" }], hideBelow: 5 };
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && document.querySelectorAll('#gridBody tr').length > 6", "the pivot that hides small groups", 30000);
		const west = await page.eval("[...[...document.querySelectorAll('#gridBody tr')].find((row) => /^[^A-Za-z]*West(?![a-z])/.test(row.textContent)).querySelectorAll('td.pivot-value')].map((cell) => cell.textContent.replace(/[^0-9]/g, ''))");
		await page.eval("$('addSheetButton').click(); true");
		await page.until("!$('sourceSetup').hidden && !$('blankSheetButton').hidden", "the new worksheet's picker");
		await page.eval("$('blankSheetButton').click(); true");
		await page.until("$('sourceSetup').hidden && document.activeElement === $('gridWrap')", "the blank sheet");
		const type = (row, input) => page.eval(`(async () => { smokePick(${row}, 0); await wait(80); const bar = $('formulaValue'); bar.focus(); bar.value = ${JSON.stringify(input)}; bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(80); return true; })()`);
		await type(0, `=COUNTIFS('Worksheet 1'!C:C, "West")`);
		await type(1, `=SUMIFS('Worksheet 1'!E:E, 'Worksheet 1'!C:C, "West")`);
		await type(2, "=A1*2");
		await type(3, `=COUNTIFS('Worksheet 1'!C:C, "<>West")`);
		const digits = (row) => `document.querySelector('td[data-row="${row}"][data-column="0"]')?.textContent.replace(/[^0-9]/g, '')`;
		await page.until(`${digits(0)} === ${JSON.stringify(west[0])} && ${digits(1)}.startsWith(${JSON.stringify(west[1].slice(0, 4))})`, "the pivot's count and sum of West", 20000);
		await page.until("cellText(2, 0) === 'hidden' && cellText(3, 0) === 'hidden'", "what reads the figure, and any other condition, stays hidden");
		const copied = await page.eval("(async () => { const { cellShownText } = await import('/app/grid-render.js'); const { getCellValue } = await import('/app/cell-values.js'); return [cellShownText(0, 0), getCellValue(0, 0), getCellValue(1, 0)]; })()");
		assert(copied.every((value) => value === "hidden"), `a copy and every other reader get hidden: ${JSON.stringify(copied)}`);
		assert(/Shown on screen only/.test(await page.eval(`document.querySelector('td[data-row="0"][data-column="0"]').title`)), "the cell says so");
	});
}

runFeature(import.meta.url, { name, run });
