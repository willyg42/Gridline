// Regenerates the README screenshots in docs/images from the demo data, using
// the smoke test's browser driver. Run it after a visible change:
//
//   node scripts/screenshots.mjs            (add --headed to watch)
//   node scripts/screenshots.mjs --out <dir>  (to compare, without touching docs/images)
//
// It needs Go and Chrome or Edge, like the smoke test.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Page, accessToken, buildBinary, entryUrl, findBrowser, freePort, helpers, sleep, waitForHttp } from "./smoke/harness.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outFlag = process.argv.indexOf("--out");
const outDir = outFlag > 0 ? path.resolve(process.argv[outFlag + 1]) : path.join(root, "docs", "images");
const width = 1440;
const height = 900;

async function capture(page, name) {
	// Let notices fade so they do not cover the picture.
	await page.until("!$('toast').classList.contains('show')", "notices to fade", 15000);
	await sleep(400);
	const shot = await page.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width, height, scale: 1 } });
	const file = path.join(outDir, name + ".png");
	fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
	console.log("wrote " + path.relative(root, file));
}

// openDemoTable goes from a fresh start to the demo table, as a first-time visitor does.
async function openDemoTable(page) {
	await page.until("!$('welcome').hidden", "the welcome card");
	await page.eval("$('welcomeDemo').click(); true");
	await page.until("!$('sourceSetup').hidden", "the table picker");
	await page.eval("$('sourceSearchInput').value = 'restaur'; fire($('sourceSearchInput'), 'input'); true");
	await page.until("document.querySelector('#sourceSearchResults .source-result')", "the demo table in the results");
	await page.eval("document.querySelector('#sourceSearchResults .source-result').click(); true");
	await page.until("$('sourceTableSelect').value.includes('RESTAURANT_PERFORMANCE') && $('openWorksheetButton').getAttribute('aria-disabled') !== 'true'", "the table's columns");
	await page.eval("$('openWorksheetButton').click(); true");
	await page.until("dataRows().length > 5", "rows");
	await page.until("/[0-9]/.test($('rowCount').textContent)", "a row count");
}

async function scenes(page, baseUrl) {
	await page.navigate(entryUrl(baseUrl));
	await page.eval("localStorage.clear(); GridlineWorkbookStore.clear().then(() => true)");
	await page.reload();
	await page.eval(helpers);

	await openDemoTable(page);
	await page.eval("$('connectedTableName').value = 'Restaurant performance'; fire($('connectedTableName'), 'change'); true");
	await capture(page, "grid");

	// A pivot of net sales by region, on its own worksheet, with a chart.
	await page.eval(`(async () => {
		$('pivotButton').click(); await pivotReady();
		const tick = (name) => { const box = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name).querySelector('input[type=checkbox]'); box.checked = true; fire(box, 'change'); };
		tick('Region'); tick('Net sales');
		await wait(100); $('applyPivotButton').click(); return true;
	})()`);
	await page.until("!$('pivotBanner').hidden && $('gridHead').textContent.includes('Sum of Net sales')", "the pivot");
	await page.eval("$('chartButton').click(); true");
	await page.until("$('chartDialog').open", "the chart dialog");
	await page.eval(`(() => {
		const measure = [...$('chartMeasure').options].find((option) => option.textContent.includes('Net sales'));
		$('chartMeasure').value = measure.value; fire($('chartMeasure'), 'change');
		$('chartTitle').value = 'Net sales by region'; $('chartForm').requestSubmit(); return true;
	})()`);
	await page.until("!$('chartDialog').open && document.querySelectorAll('#chartDock rect').length >= 6", "the chart");
	await capture(page, "pivot-chart");
}

async function main() {
	const browser = findBrowser();
	if (!browser) throw new Error("no Chrome or Edge found");
	fs.mkdirSync(outDir, { recursive: true });
	const temp = fs.mkdtempSync(path.join(os.tmpdir(), "gridline-screenshots-"));
	const children = [];
	let page;
	try {
		const binary = buildBinary(temp);
		const appPort = await freePort();
		const debugPort = await freePort();
		children.push(spawn(binary, [], {
			env: { ...process.env, GRIDLINE_LISTEN_ADDR: `127.0.0.1:${appPort}`, GRIDLINE_OPEN_BROWSER: "false", GRIDLINE_SIGN_IN_FOLDER: path.join(temp, "sign-in"), APP_DATA_MODE: "demo", "GRIDLINE_ACCESS_TOKEN": accessToken, APPDATA: temp, XDG_CONFIG_HOME: temp, HOME: temp },
			stdio: "ignore",
		}));
		const baseUrl = `http://127.0.0.1:${appPort}`;
		await waitForHttp(baseUrl + "/api/v1/health");
		const args = [`--remote-debugging-port=${debugPort}`, `--user-data-dir=${path.join(temp, "profile")}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--hide-scrollbars", `--window-size=${width},${height}`, "about:blank"];
		if (!process.argv.includes("--headed")) args.unshift("--headless=new");
		children.push(spawn(browser, args, { stdio: "ignore" }));
		page = await Page.connect(debugPort);
		await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
		await scenes(page, baseUrl);
	} finally {
		page?.close();
		for (const child of children) { try { child.kill(); } catch { /* gone */ } }
		setTimeout(() => { try { fs.rmSync(temp, { recursive: true, force: true }); } catch { /* still releasing */ } }, 500).unref();
	}
}

main().catch((error) => { console.error(error.stack || error); process.exit(1); });
