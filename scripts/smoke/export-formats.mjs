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
				await page.until("!document.querySelector('[data-export-format]').disabled", "the export items to be ready", 8000);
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
}

runFeature(import.meta.url, { name, run });
