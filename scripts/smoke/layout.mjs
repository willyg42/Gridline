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

	await step("shows the keyboard shortcuts with ? and from the help button", async () => {
		await page.eval("document.activeElement?.blur(); pressKey('?'); true");
		await page.until("$('shortcutDialog').open", "the shortcut sheet from ? outside the grid");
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
		await page.eval("$('gridWrap').focus(); pressKey('/', { ctrlKey: true }); true");
		await page.until("$('shortcutDialog').open", "the shortcut sheet from Ctrl+/ on the grid");
		await page.eval("$('shortcutDialog').close(); true");
		await page.eval("$('searchInput').blur(); $('helpButton').click(); true");
		await page.until("$('shortcutDialog').open", "the shortcut sheet from the help button");
		await page.eval("$('shortcutDialog').close(); true");
	});

	await step("shows what SQL ran, or says there is none for demo data", async () => {
		await page.eval("$('sqlButton').click(); true");
		await page.until("$('sqlDialog').open", "the query dialog");
		assert((await page.eval("$('sqlText').textContent")).includes("not produced by a SQL query"), "demo data has no SQL to show");
		assert(await page.eval("$('sqlCopy').disabled"), "copy should be disabled with no SQL");
		await page.eval("$('sqlClose').click(); true");
		await page.until("!$('sqlDialog').open", "the query dialog to close");
	});

	await step("compact rows are the default and the toggle restores comfortable rows", async () => {
		const height = () => page.eval("Math.round(document.querySelector('#gridBody tr td').getBoundingClientRect().height)");
		assert(await height() === 30, "rows should be 30 px tall by default");
		await page.eval("$('densityButton').click(); true");
		await page.until("Math.round(document.querySelector('#gridBody tr td').getBoundingClientRect().height) === 43", "comfortable rows");
		await page.eval("$('densityButton').click(); true");
		await page.until("Math.round(document.querySelector('#gridBody tr td').getBoundingClientRect().height) === 30", "compact rows again");
	});
}

runFeature(import.meta.url, { name, run });
