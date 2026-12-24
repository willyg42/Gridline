// Smoke test: every "Export all rows" file type is a valid file of that type.
// The smoke server caps exports at 2,000 rows, so nothing here scans the whole demo table.
// Run on its own with: node scripts/smoke/export-formats.mjs
import { assert, fresh, runFeature, step } from "./harness.mjs";

export const name = "export-formats";

export async function run(page, baseUrl) {
	await fresh(page, baseUrl);

	await step("filters to Central and exports Excel, JSON Lines and TSV that match", async () => {
		await page.eval(`(async () => {
			$('filterButton').click(); await wait(200);
			$('filterColumn').value = 'region'; fire($('filterColumn'), 'change'); await wait(200);
			$('filterOperator').value = 'equals'; fire($('filterOperator'), 'change');
			$('filterValue').value = 'Central'; fire($('filterValue'), 'input');
			$('applyFilterButton').click(); return true;
		})()`);
		try {
			await page.until("$('filterChips').textContent.includes('Central') && dataRows().length > 3", "the filtered rows");
			// The smoke server stops exports at 2,000 rows (GRIDLINE_EXPORT_MAX_ROWS).
			const shown = 2000;
			// Capture each download link instead of letting the browser save a file.
			await page.eval("window.__exportLink = null; const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.href.includes('/api/v1/exports/')) { window.__exportLink = this.href; return; } return click.call(this); }; true");
			const download = async (format) => {
				await page.until("!isOff(document.querySelector('[data-export-format]'))", "the export items to be ready", 8000);
				await page.eval(`window.__exportLink = null; fileMenu('[data-export-format="${format}"]')`);
				const link = await page.until("window.__exportLink", `the ${format} download link`);
				return link;
			};

			const jsonl = await page.eval(`fetch(${JSON.stringify(await download("jsonl"))}).then((r) => r.text())`);
			const records = jsonl.split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
			assert(records.length === shown, `JSON Lines should hold ${shown} rows, got ${records.length}`);
			assert(records.every((record) => Object.values(record).includes("Central")), "every JSON Lines record should match the filter");

			const tsv = await page.eval(`fetch(${JSON.stringify(await download("tsv"))}).then((r) => r.text())`);
			const tsvLines = tsv.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
			assert(tsvLines.length === shown + 1, `TSV should hold a header and ${shown} rows, got ${tsvLines.length}`);
			assert(tsvLines[0].split("\t").length > 3 && tsvLines.slice(1).every((line) => line.split("\t").length === tsvLines[0].split("\t").length), "TSV rows should be tab separated with the header's column count");

			const xlsxLink = await download("xlsx");
			const zip = await page.eval(`fetch(${JSON.stringify(xlsxLink)}).then((r) => r.arrayBuffer()).then((b) => { const bytes = new Uint8Array(b); return { head: String.fromCharCode(bytes[0], bytes[1]), size: bytes.length, names: new TextDecoder('latin1').decode(bytes) }; })`);
			assert(zip.head === "PK" && zip.size > 500, `an Excel file is a zip archive: ${zip.head} ${zip.size}`);
			assert(zip.names.includes("xl/workbook.xml") && zip.names.includes("xl/worksheets/"), "an Excel file should hold a workbook and a worksheet");
			assert(zip.names.includes("xl/worksheets/sheet2.xml"), "an Excel file carries a second sheet that records where it came from");

			// File types that stay plain data offer the record as a note instead.
			await page.eval("(() => { window.__recordName = null; const original = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download.endsWith('-record.txt')) { window.__recordName = this.download; return; } return original.call(this); }; return true; })()");
			await page.eval("if (!$('fileMenu').open) $('fileMenuButton').click(); true");
			await page.until("!$('exportRecordButton').hidden", "Save export record to be offered after an export");
			await page.eval("fileMenu('#exportRecordButton')");
			const recordName = await page.until("window.__recordName", "the record note to be saved");
			assert(/-record\.txt$/.test(recordName), `the note is a text file named for the export: ${recordName}`);
		} finally {
			await page.eval("$('clearAllFiltersButton').click(); $('closeFilterButton').click(); true");
		}
	});

	await step("prints the loaded rows or the selection as the grid shows them, from Ctrl+P", async () => {
		// The browser's own print dialog would stop the test, so the page is read where it would print.
		await page.eval(`(() => { window.__printed = null; window.print = () => { const view = $('printView'); window.__printed = { rows: view.querySelectorAll('tbody tr').length, headings: [...view.querySelectorAll('thead th')].map((th) => th.textContent), subtitle: view.querySelector('.print-subtitle')?.textContent || '', rule: $('printPageRule').textContent, money: view.querySelector('tbody td.currency')?.textContent || '', gridlines: view.classList.contains('print-gridlines'), zoom: Number(view.style.zoom || 1) }; }; return true; })()`);
		await page.eval("$('gridWrap').focus(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true, cancelable: true })); true");
		await page.until("$('printDialog').open && $('printScopeFieldset').hidden && /^Prints the \\d[\\d,]* rows loaded on this page/.test($('printScopeNote').textContent)", "the print dialog, printing the loaded rows");
		await page.eval("$('printPaper').value = 'a4'; $('printOrientation').value = 'landscape'; $('printSubmitButton').click(); true");
		const all = await page.until("window.__printed", "the page to print");
		const loaded = await page.eval("dataRows().length");
		assert(all.rows >= loaded && all.rows > 10, `every loaded row prints: ${all.rows}`);
		assert(all.headings.includes("Net sales") && /^\$[\d,]+\.\d\d$/.test(all.money) && all.gridlines, `headings and formatted values print: ${all.headings.slice(0, 3)} ${all.money}`);
		assert(/size: A4 landscape/.test(all.rule) && /^Rows 1–/.test(all.subtitle), `the page setup and what was printed: ${all.rule} / ${all.subtitle}`);
		// A selected block prints on its own, and the page setup is kept.
		await page.eval("window.dispatchEvent(new Event('afterprint')); window.__printed = null; (async () => { const { state } = await import('/app/state.js'); state.selection = { mode: 'cells', anchorRow: 0, anchorColumn: 0, focusRow: 4, focusColumn: 2 }; $('printButton').click(); return true; })()");
		await page.until("$('printDialog').open && !$('printScopeFieldset').hidden && $('printScopeSelection').checked && $('printPaper').value === 'a4'", "the selection offered, with the paper kept");
		await page.eval("$('printSubmitButton').click(); true");
		const block = await page.until("window.__printed", "the selection to print");
		assert(block.rows === 5 && block.headings.length === 3, `5 rows and 3 columns print: ${block.rows} × ${block.headings.length}`);
		// Fit to one page shrinks every loaded row, title and all, onto one A4 landscape page.
		await page.eval("window.dispatchEvent(new Event('afterprint')); window.__printed = null; $('printButton').click(); true");
		await page.until("$('printDialog').open", "the print dialog again");
		await page.eval("$('printScopeLoaded').checked = true; fire($('printScopeLoaded'), 'change'); $('printFit').value = 'page'; fire($('printFit'), 'change'); $('printSubmitButton').click(); true");
		const page1 = await page.until("window.__printed", "the one-page printout");
		assert(page1.rows > 10 && page1.zoom < 1 && page1.zoom >= 0.1, `every loaded row shrunk onto the page, down to 10% at most: ${page1.rows} rows, zoom ${page1.zoom}`);
		assert(/Printed /.test(page1.subtitle), `the printout is dated: ${page1.subtitle}`);
		await page.eval("window.dispatchEvent(new Event('afterprint')); true");
		await page.until("!$('printView')", "the print-only copy to be removed after printing");
	});
}

runFeature(import.meta.url, { name, run });
