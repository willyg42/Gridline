// Smoke test: the space above the grid, the shortcut sheet, the SQL view and row density.
// Run on its own with: node scripts/smoke/layout.mjs
import { assert, fresh, runFeature, step } from "./harness.mjs";

export const name = "layout";

export async function run(page, baseUrl) {
	await fresh(page, baseUrl);

	await step("keeps the controls above the grid to a few short rows", async () => {
		const layout = JSON.parse(await page.eval(`JSON.stringify({
			width: innerWidth,
			toolbar: Math.round(document.querySelector('.toolbar').getBoundingClientRect().height),
			firstRow: Math.round(document.querySelector('#gridBody td[data-column="0"]').getBoundingClientRect().top),
			titles: document.querySelectorAll('#connectedTableName').length,
			saved: document.getElementById('savedStateText').textContent,
			strip: !document.getElementById('datasetMetrics').hidden && !document.getElementById('datasetMetrics').classList.contains('empty'),
			rail: document.querySelectorAll('.rail').length,
		})`));
		assert(layout.titles === 1, "the table name is shown once");
		// Default widths fit each column's name: none is cut off.
		const cut = await page.eval(`JSON.stringify([...document.querySelectorAll('#gridHead th[data-column-key] .column-label')].filter((label) => {
			const range = document.createRange(); range.selectNodeContents(label);
			return range.getBoundingClientRect().width > label.clientWidth + 0.5;
		}).map((label) => label.textContent))`);
		assert(cut === "[]", `every column name should show in full: ${cut}`);
		assert(layout.saved === "Saved in this browser", `the saved label says where: ${layout.saved}`);
		assert(layout.strip && layout.rail === 0, `the status tiles show and there is no side rail: ${JSON.stringify(layout)}`);
		if (layout.width >= 1400) {
			assert(layout.toolbar <= 48, `the toolbar should be one row at ${layout.width} px: ${layout.toolbar} px tall`);
			assert(layout.firstRow <= 205, `the first data row should start near the top: ${layout.firstRow} px`);
		}
	});

	await step("shows Help: the keyboard shortcuts with ?, and Start here from the help button", async () => {
		await page.eval("document.activeElement?.blur(); pressKey('?'); true");
		await page.until("$('shortcutDialog').open", "the shortcut sheet from ? outside the grid");
		assert(await page.eval("$('helpTabShortcuts').getAttribute('aria-selected') === 'true' && $('helpStart').hidden"), "? opens Help on its Keyboard shortcuts tab");
		const sheet = JSON.parse(await page.eval("JSON.stringify({ groups: [...document.querySelectorAll('#shortcutList h3')].map((h) => h.textContent), rows: document.querySelectorAll('#shortcutList dd').length })"));
		assert(sheet.groups.join() === "Move around,Edit,File,Help and panels" && sheet.rows > 20, `the sheet lists the shortcuts: ${JSON.stringify(sheet)}`);
		await page.eval("$('closeShortcutsButton').click(); true");
		await page.until("!$('shortcutDialog').open", "the sheet to close");
		// Typing ? into a field types it.
		await page.eval("$('searchInput').focus(); pressKey('?'); true");
		assert(!(await page.eval("$('shortcutDialog').open")), "? typed into the search box does not open the sheet");
		// On the grid, ? is typed into the cell; Escape leaves it unchanged.
		await page.eval("smokePick(0, 0); pressKey('?'); true");
		assert(await page.eval("!$('shortcutDialog').open && $('formulaValue').value === '?' && document.activeElement === $('formulaValue')"), "? on the grid starts typing into the cell");
		await page.eval("pressKey('Escape'); true");
		await page.eval("$('gridWrap').focus(); true");
		await page.press("/", { ctrl: true });
		await page.until("$('shortcutDialog').open", "the shortcut sheet from Ctrl+/ on the grid");
		await page.eval("$('shortcutDialog').close(); true");
		await page.eval("$('searchInput').blur(); $('helpButton').click(); true");
		await page.until("$('shortcutDialog').open", "the shortcut sheet from the help button");
		assert(await page.eval("$('helpTabStart').getAttribute('aria-selected') === 'true' && !$('helpStart').hidden && $('shortcutList').hidden && document.querySelectorAll('#helpStart h3').length >= 6"), "the help button opens Help on Start here");
		await page.eval("$('shortcutDialog').close(); true");
	});

	await step("every unavailable control says why, and a click on one says it again", async () => {
		// Visible controls that are off, in the grid and in the columns panel.
		const unexplained = `[...document.querySelectorAll('button, input, select')].filter((e) => e.offsetParent !== null && isOff(e) && !(e.title || '').trim()).map((e) => e.id || e.className || e.textContent.trim())`;
		await page.until("dataRows().length > 5 && isOff($('previousButton'))", "the first page");
		assert(/\nThis is the first page$/.test(await page.eval("$('previousButton').title")), `Previous gives its reason: ${await page.eval("$('previousButton').title")}`);
		assert(await page.eval("document.activeElement !== $('previousButton') && ($('previousButton').focus(), document.activeElement === $('previousButton'))"), "an unavailable button can still take focus");
		const pageBefore = await page.eval("$('visibleRows').textContent");
		await page.eval("$('previousButton').click(); true");
		await page.until("$('toast').textContent.includes('This is the first page')", "the reason when clicked");
		assert(await page.eval("$('visibleRows').textContent") === pageBefore, "a click on an unavailable button does nothing else");
		let missing = await page.eval(unexplained);
		assert(missing.length === 0, `controls off without a reason: ${JSON.stringify(missing)}`);
		await page.eval("$('columnsButton').click(); true");
		await page.until("!$('columnsPanel').hidden", "the columns panel");
		missing = await page.eval(unexplained);
		assert(missing.length === 0, `controls off without a reason in the columns panel: ${JSON.stringify(missing)}`);
		await page.eval("$('closeColumnsButton').click(); true");
	});

	await step("shows what SQL ran, or says there is none for demo data", async () => {
		await page.eval("$('sqlButton').click(); true");
		await page.until("$('sqlDialog').open", "the query dialog");
		assert((await page.eval("$('sqlText').textContent")).includes("not produced by a SQL query"), "demo data has no SQL to show");
		assert(await page.eval("isOff($('sqlCopy'))"), "copy should be disabled with no SQL");
		await page.eval("$('sqlClose').click(); true");
		await page.until("!$('sqlDialog').open", "the query dialog to close");
	});

	await step("standard rows are the default and the density button steps through comfortable and compact", async () => {
		const sizes = "(() => { const td = document.querySelector('#gridBody tr td'); return [Math.round(td.getBoundingClientRect().height), Math.round(document.querySelector('#gridHead th').getBoundingClientRect().height), getComputedStyle(td).fontSize].join(' '); })()";
		assert(await page.eval(sizes) === "28 36 12px", `standard rows, header and text by default: ${await page.eval(sizes)}`);
		await page.eval("$('densityButton').click(); true");
		await page.until(`${sizes} === "34 40 13px" && /Comfortable/.test($('densityButton').title)`, "comfortable rows");
		await page.eval("$('densityButton').click(); true");
		await page.until(`${sizes} === "24 32 12px"`, "compact rows");
		await page.eval("$('densityButton').click(); true");
		await page.until(`${sizes} === "28 36 12px"`, "standard rows again");
	});

	await step("in a short window the page scrolls and the grid keeps its rows, and on a phone nothing is cut off", async () => {
		try {
			await page.send("Emulation.setDeviceMetricsOverride", { width: 700, height: 450, deviceScaleFactor: 2, mobile: false });
			await page.until("$('gridWrap').clientHeight >= 160", "a usable grid at 700 by 450");
			await page.eval("document.querySelector('.workspace').scrollTop = 0; smokePick(0, 0); $('gridWrap').focus(); true");
			await page.press("ArrowDown");
			await page.until("$('gridWrap').getBoundingClientRect().bottom <= innerHeight + 1", "the grid in view once the keyboard is on it");
			await page.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 450, deviceScaleFactor: 2, mobile: false });
			await page.until("[...document.querySelectorAll('.toolbar button, .toolbar input, .toolbar select, .toolbar summary, .topbar button, .formula-bar input')].filter((e) => e.checkVisibility()).every((e) => { const box = e.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth; })", "every control inside 320 pixels");
		} finally {
			await page.send("Emulation.clearDeviceMetricsOverride");
			await page.eval("document.querySelector('.workspace').scrollTop = 0; true");
		}
	});

	await step("zoomed to 200%, the page does not scroll sideways and its controls stay in view", async () => {
		// A 1280-pixel window at 200% is 640 CSS pixels wide.
		await page.send("Emulation.setDeviceMetricsOverride", { width: 640, height: 450, deviceScaleFactor: 2, mobile: false });
		try {
			const outside = `(() => { const width = document.documentElement.clientWidth; return document.documentElement.scrollWidth <= width
				&& ['connectionButton', 'fileMenuButton', 'nextButton', 'zoomInButton'].every((id) => { const box = $(id).getBoundingClientRect(); return box.width > 0 && box.right <= width + 1; }); })()`;
			await page.until(outside, "every control within the 640-pixel page");
		} finally {
			await page.send("Emulation.clearDeviceMetricsOverride");
		}
	});
}

runFeature(import.meta.url, { name, run });
