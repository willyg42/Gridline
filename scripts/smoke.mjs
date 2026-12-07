#!/usr/bin/env node
// Browser smoke test: drives the real UI against the built-in demo dataset in a
// headless Chrome or Edge and checks the main workflows end to end.
//
//   node scripts/smoke.mjs              run; skip (exit 0) if no browser is found
//   node scripts/smoke.mjs --require    fail instead of skipping (use in CI)
//   node scripts/smoke.mjs --headed     show the browser window while it runs
//   node scripts/smoke.mjs --bin PATH   test an existing gridline binary
//   node scripts/smoke.mjs --browser P  use a specific Chrome/Edge executable
//
// No dependencies: it speaks the Chrome DevTools Protocol over Node's built-in
// WebSocket. It exists as a safety net for refactoring web/app.js, so it checks
// behavior a user would notice rather than implementation details.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const isWindows = process.platform === "win32";

// ---------------------------------------------------------------- environment

function findBrowser() {
	const explicit = option("--browser") || process.env.GRIDLINE_SMOKE_BROWSER;
	if (explicit) return fs.existsSync(explicit) ? explicit : null;
	const candidates = {
		win32: [
			"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
			"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
			"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
			"C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
		],
		darwin: [
			"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
			"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
			"/Applications/Chromium.app/Contents/MacOS/Chromium",
		],
		linux: [],
	}[process.platform] || [];
	for (const candidate of candidates) if (fs.existsSync(candidate)) return candidate;
	for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"]) {
		const found = spawnSync(isWindows ? "where" : "which", [name], { encoding: "utf8" });
		if (found.status === 0 && found.stdout.trim()) return found.stdout.split(/\r?\n/)[0].trim();
	}
	return null;
}

function freePort() {
	return new Promise((resolve, reject) => {
		const server = net.createServer();
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address();
			server.close(() => resolve(port));
		});
		server.on("error", reject);
	});
}

function buildBinary(directory) {
	const output = path.join(directory, isWindows ? "gridline.exe" : "gridline");
	const localGo = path.join(root, ".runtime", "go", "bin");
	const env = { ...process.env };
	if (fs.existsSync(localGo)) env.PATH = localGo + path.delimiter + env.PATH;
	const build = spawnSync("go", ["build", "-o", output, "."], { cwd: root, env, encoding: "utf8" });
	if (build.status !== 0) throw new Error("go build failed:\n" + (build.stderr || build.stdout || build.error));
	return output;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHttp(url, timeout = 15000) {
	const deadline = Date.now() + timeout;
	for (;;) {
		try {
			const response = await fetch(url);
			if (response.ok) return response;
		} catch { /* not up yet */ }
		if (Date.now() > deadline) throw new Error("timed out waiting for " + url);
		await sleep(100);
	}
}

// ------------------------------------------------------------------ CDP client

class Page {
	constructor(socket) {
		this.socket = socket;
		this.nextId = 0;
		this.pending = new Map();
		this.problems = [];
		socket.onmessage = (event) => this.onMessage(JSON.parse(event.data));
	}

	// connect waits for the browser to expose a page it can drive. A cold browser
	// on a busy CI runner can take well over ten seconds to start, so wait a
	// generous time, fail fast if the process dies, and ask for a tab ourselves
	// if the browser comes up without one.
	static async connect(debugPort, browserState = { exited: false, stderr: () => "" }) {
		const started = Date.now();
		const deadline = started + 60000;
		let target;
		let askedForTab = false;
		while (!target) {
			if (browserState.exited) throw new Error(`the browser exited before it could be driven (code ${browserState.exitCode})\n${browserState.stderr()}`);
			try {
				const list = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
				target = list.find((entry) => entry.type === "page");
				if (!target && !askedForTab && Date.now() - started > 5000) {
					askedForTab = true;
					await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: "PUT" }).catch(() => {});
				}
			} catch { /* browser still starting */ }
			if (!target) {
				if (Date.now() > deadline) throw new Error(`the browser did not expose a page to drive within 60 seconds\n${browserState.stderr()}`);
				await sleep(200);
			}
		}
		const socket = new WebSocket(target.webSocketDebuggerUrl);
		await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
		const page = new Page(socket);
		await page.send("Runtime.enable");
		await page.send("Page.enable");
		await page.send("Network.enable");
		await page.send("Log.enable");
		return page;
	}

	onMessage(message) {
		if (message.id && this.pending.has(message.id)) {
			this.pending.get(message.id)(message);
			this.pending.delete(message.id);
			return;
		}
		const params = message.params || {};
		if (message.method === "Runtime.exceptionThrown") {
			this.problems.push("uncaught exception: " + (params.exceptionDetails?.exception?.description || params.exceptionDetails?.text));
		} else if (message.method === "Runtime.consoleAPICalled" && params.type === "error") {
			this.problems.push("console.error: " + params.args.map((arg) => arg.value ?? arg.description).join(" "));
		} else if (message.method === "Log.entryAdded" && params.entry.level === "error") {
			this.problems.push(`${params.entry.source}: ${params.entry.text} ${params.entry.url || ""}`.trim());
		} else if (message.method === "Network.responseReceived" && params.response.status >= 400) {
			this.problems.push(`HTTP ${params.response.status}: ${params.response.url}`);
		}
	}

	send(method, params = {}) {
		return new Promise((resolve, reject) => {
			const id = ++this.nextId;
			this.pending.set(id, (message) => (message.error ? reject(new Error(method + ": " + message.error.message)) : resolve(message.result)));
			this.socket.send(JSON.stringify({ id, method, params }));
		});
	}

	// eval runs JavaScript in the page and returns its JSON-serializable value.
	async eval(expression) {
		const result = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
		if (result.exceptionDetails) {
			throw new Error("page script failed: " + (result.exceptionDetails.exception?.description || result.exceptionDetails.text));
		}
		return result.result.value;
	}

	// until polls an expression until it is truthy and returns its value.
	async until(expression, what, timeout = 10000) {
		const deadline = Date.now() + timeout;
		let last;
		for (;;) {
			try { last = await this.eval(expression); } catch (error) { last = error.message; }
			if (last && typeof last !== "string") return last;
			if (typeof last === "string" && last !== "" && !last.startsWith("page script failed")) return last;
			if (Date.now() > deadline) throw new Error(`timed out waiting for ${what} (last value: ${JSON.stringify(last)})`);
			await sleep(100);
		}
	}

	// snapshot saves a screenshot and returns a short description of what is on
	// screen, so a failing step can be diagnosed without re-running it by hand.
	async snapshot(label) {
		const summary = await this.eval(`(async () => {
			const storedWorkbook = await window.GridlineWorkbookStore?.getItem("snowflake-spreadsheet:workbook-v2").catch(() => null);
			const text = (id) => document.getElementById(id)?.textContent.trim().replace(/\\s+/g, " ").slice(0, 80);
			return JSON.stringify({
				rows: document.querySelectorAll("#gridBody tr").length,
				setupVisible: !document.getElementById("sourceSetup")?.hidden,
				pivotBanner: text("pivotBannerText"),
				status: text("sourceSetupStatus"), toast: text("toast"), rowCount: text("rowCount"),
				openDialogs: [...document.querySelectorAll("dialog[open]")].map((d) => d.id),
				activeTab: [...document.querySelectorAll("#sheetTabs .active")].map((t) => t.textContent.trim()).join(","),
				workbook: (() => {
					try {
						const saved = JSON.parse(storedWorkbook || "null");
						return saved?.worksheets?.map((sheet) => ({
							name: sheet.name,
							objects: (sheet.objects || []).map((object) => object.type + ":" + (object.source || "(no source)")),
						}));
					} catch (error) { return String(error); }
				})(),
			});
		})()`).catch((error) => String(error.message));
		let file = "";
		try {
			const shot = await this.send("Page.captureScreenshot", { format: "png" });
			file = path.join(os.tmpdir(), `gridline-smoke-${label.replace(/[^a-z0-9]+/gi, "-").slice(0, 40)}.png`);
			fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
		} catch { /* the page may be gone */ }
		return { summary, file };
	}

	async navigate(url) {
		await this.send("Page.navigate", { url });
		await this.until("document.readyState === 'complete' && !!window.GridlineApi", "the page to load");
	}

	async reload() {
		await this.send("Page.reload");
		await sleep(200);
		await this.until("document.readyState === 'complete' && !!window.GridlineApi", "the page to reload");
	}

	close() { try { this.socket.close(); } catch { /* already closed */ } }
}

// --------------------------------------------------------------------- the app

// Small helpers evaluated inside the page.
const helpers = `
	window.$ = (id) => document.getElementById(id);
	window.wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
	window.cell = (row, column) => document.querySelector('#gridBody td[data-row="' + row + '"][data-column="' + column + '"]');
	window.cellText = (row, column) => window.cell(row, column)?.textContent ?? null;
	// The grid keeps empty filler rows for virtual scrolling; these are the real ones.
	window.dataRows = () => [...document.querySelectorAll('#gridBody tr')].filter((tr) => tr.querySelector('td[data-column="0"]')?.textContent.trim());
	window.sortLabel = (name) => [...document.querySelectorAll('#gridHead th.sortable .column-label')].find((label) => label.textContent.includes(name));
	window.fire = (element, type, init) => element.dispatchEvent(new Event(type, { bubbles: true, ...(init || {}) }));
	// fileMenu opens the File menu the way a person does and chooses an item in it.
	window.fileMenu = (selector) => {
		if (!$('fileMenu').open) $('fileMenuButton').click();
		const item = document.querySelector('#fileMenuList ' + selector);
		if (!item || item.offsetParent === null) throw new Error('File menu item not shown: ' + selector);
		item.click();
		return true;
	};
	window.smokePick = (row, column) => {
		const target = window.cell(row, column);
		for (const type of ["mousedown", "mouseup", "click"]) target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }));
	};
	window.pressKey = (key, init) => (document.activeElement || document.body).dispatchEvent(
		new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...(init || {}) }));
	// Opening a pivot from a data worksheet inserts a worksheet for it; wait for its panel.
	window.pivotReady = async () => { for (let i = 0; i < 150 && $('pivotPanel').hidden; i++) await new Promise((resolve) => setTimeout(resolve, 100)); };
	// dropExtraSheets deletes every worksheet but the first, and shows the first.
	window.dropExtraSheets = async () => {
		const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
		for (let guard = 0; guard < 12 && $('sheetTabs').children.length > 1; guard++) {
			$('sheetTabs').children[$('sheetTabs').children.length - 1].click(); await pause(250);
			$('deleteSheetButton').click(); await pause(100);
			$('confirmDeleteWorksheetButton').click(); await pause(250);
		}
		const first = $('sheetTabs').children[0];
		if (first && !first.classList.contains('active')) { first.click(); await pause(250); }
		return true;
	};
	window.money = (text) => Number(String(text).replace(/[^0-9.\\-]/g, ""));
	true;
`;

const results = [];
let activePage;
async function step(name, fn) {
	const started = Date.now();
	try {
		await fn();
		if (!/worksheet|linked chart/i.test(name) && activePage) await activePage.eval("dropExtraSheets()");
		results.push({ name, ok: true, ms: Date.now() - started });
		console.log(`  ok   ${name} (${Date.now() - started} ms)`);
	} catch (error) {
		results.push({ name, ok: false, ms: Date.now() - started, error });
		if (!/worksheet/i.test(name) && activePage) await activePage.eval("dropExtraSheets()").catch(() => {});
		console.log(`  FAIL ${name}\n       ${String(error.message).split("\n").join("\n       ")}`);
		if (activePage) {
			const { summary, file } = await activePage.snapshot(name);
			console.log(`       page: ${summary}${file ? `\n       screenshot: ${file}` : ""}`);
		}
	}
}

function assert(condition, message) {
	if (!condition) throw new Error(message);
}

async function runFlows(page, baseUrl) {
	await step("loads the app and lists the demo database", async () => {
		await page.navigate(baseUrl);
		await page.eval("localStorage.clear(); GridlineWorkbookStore.clear().then(() => true)");
		await page.reload();
		await page.eval(helpers);
		await page.until("!$('sourceSetup').hidden && $('sourceDatabase').value === 'DEMO' && document.querySelectorAll('#sourceColumnList input').length > 0", "the source picker");
	});

	await step("welcomes a first-time visitor and reaches the demo picker", async () => {
		await page.until("!$('welcome').hidden && $('welcome').dataset.mode === 'first'", "the welcome card on first run");
		assert(await page.eval("getComputedStyle(document.querySelector('.sheet-card')).display") === "none", "the grid area should wait behind the welcome card");
		assert((await page.eval("$('welcomeConnect').textContent")).includes("Connect"), "the card should offer to connect");
		await page.eval("$('welcomeDemo').click(); true");
		await page.until("$('welcome').hidden && !$('sourceSetup').hidden && getComputedStyle(document.querySelector('.sheet-card')).display !== 'none'", "the demo picker after dismissing the welcome card");
	});

	await step("finds a table by typing and lists it as recent afterwards", async () => {
		await page.eval("$('sourceSearchInput').value = 'restaur'; $('sourceSearchInput').dispatchEvent(new Event('input', { bubbles: true })); true");
		await page.until("document.querySelectorAll('#sourceSearchResults button').length === 1", "one search result for the demo table");
		assert((await page.eval("$('sourceSearchResults').textContent")).includes("RESTAURANT_PERFORMANCE"), "the result should name the table");
		await page.eval("document.querySelector('#sourceSearchResults button').click(); true");
		await page.until("$('sourceTableSelect').value.includes('RESTAURANT_PERFORMANCE')", "the chosen table selected in the picker");
		await page.until("!$('openWorksheetButton').disabled", "columns discovered for the chosen table");
	});

	await step("opens a worksheet with rows and an exact count", async () => {
		await page.eval("$('openWorksheetButton').click(); true");
		await page.until("dataRows().length > 5", "rows in the grid");
		const count = await page.until("/\\d/.test($('rowCount').textContent) && $('rowCount').textContent", "the row count");
		assert(/^[\d,]+$/.test(count), `row count looks wrong: ${count}`);
		const headers = await page.eval("[...document.querySelectorAll('#gridHead th.sortable')].length");
		assert(headers === 8, `expected 8 sortable columns, got ${headers}`);
	});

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
		await page.eval("$('gridWrap').focus(); pressKey('?'); true");
		await page.until("$('shortcutDialog').open", "the shortcut sheet from ?");
		const sheet = JSON.parse(await page.eval("JSON.stringify({ groups: [...document.querySelectorAll('#shortcutList h3')].map((h) => h.textContent), rows: document.querySelectorAll('#shortcutList dd').length })"));
		assert(sheet.groups.join() === "Move around,Edit,File,Help and panels" && sheet.rows > 20, `the sheet lists the shortcuts: ${JSON.stringify(sheet)}`);
		await page.eval("$('closeShortcutsButton').click(); true");
		await page.until("!$('shortcutDialog').open", "the sheet to close");
		// Typing ? into a field types it.
		await page.eval("$('searchInput').focus(); pressKey('?'); true");
		assert(!(await page.eval("$('shortcutDialog').open")), "? typed into the search box does not open the sheet");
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

	await step("sorts by a column in both directions", async () => {
		const firstThree = "[money(cellText(0, 4)), money(cellText(1, 4)), money(cellText(2, 4))]";
		// The demo rows are generated in an order where net sales rise more steeply
		// than the sort order would, so the first click must visibly change them.
		const unsorted = await page.eval(firstThree);
		await page.eval("sortLabel('Net sales').click(); true");
		await page.until(`(() => { const v = ${firstThree}; return v[0] <= v[1] && v[1] <= v[2] && v[1] !== ${unsorted[1]}; })()`, "ascending order");
		const ascending = await page.eval(firstThree);
		await page.eval("sortLabel('Net sales').click(); true");
		await page.until(`(() => { const v = ${firstThree}; return v[0] >= v[1] && v[1] >= v[2] && v[0] > ${ascending[2]}; })()`, "descending order");
		// Return to the default order so later steps see predictable rows.
		await page.eval("sortLabel('Order ID').click(); true");
		await page.until("cellText(0, 0) === 'ORD-0000000001' && cellText(1, 0) === 'ORD-0000000002'", "the default order to return");
	});

	await step("filters by region and clears the filter", async () => {
		await page.eval(`(async () => {
			$('filterButton').click(); await wait(200);
			$('filterColumn').value = 'region'; fire($('filterColumn'), 'change'); await wait(200);
			$('filterOperator').value = 'equals'; fire($('filterOperator'), 'change');
			$('filterValue').value = 'Central'; fire($('filterValue'), 'input');
			$('applyFilterButton').click(); return true;
		})()`);
		await page.until("$('filterChips').textContent.includes('Central') && dataRows().length > 3 && dataRows().every((tr) => tr.querySelector('td[data-column-key=region]').textContent === 'Central')", "only Central rows");
		await page.eval("$('clearAllFiltersButton').click(); true");
		await page.until("$('filterChips').textContent.trim() === '' && new Set([...document.querySelectorAll('#gridBody td[data-column-key=region]')].map((td) => td.textContent)).size > 1", "all regions to return");
		await page.eval("$('closeFilterButton').click(); true");
	});

	await step("offers operators and inputs that fit each column type", async () => {
		const describe = (column, operator = "equals") => page.eval(`(async () => {
			if ($('filterPanel').hidden) { $('filterButton').click(); await wait(100); }
			$('filterColumn').value = ${JSON.stringify(column)}; fire($('filterColumn'), 'change'); await wait(50);
			$('filterOperator').value = ${JSON.stringify(operator)}; fire($('filterOperator'), 'change'); await wait(50);
			return {
				operators: [...$('filterOperator').options].map((option) => option.value),
				labels: [...$('filterOperator').options].map((option) => option.textContent),
				type: $('filterValue').type, toType: $('filterValueTo').type,
				valueHidden: $('filterValueLabel').hidden, toHidden: $('filterValueToLabel').hidden,
				valueLabel: $('filterValueLabel').firstChild.textContent, hint: $('filterHint').textContent,
				valueRequired: $('filterValue').required, toRequired: $('filterValueTo').required,
			};
		})()`);
		const text = await describe("region");
		for (const operator of ["equals", "contains", "starts_with", "in_list", "is_blank", "is_not_blank"]) assert(text.operators.includes(operator), `text columns should offer ${operator}: ${text.operators}`);
		assert(text.type === "text" && text.toHidden, "a text column uses a text input and no second value");
		const list = await describe("region", "in_list");
		assert(list.type === "text" && /50 values/.test(list.hint), `a list condition explains the 50 value limit: ${list.hint}`);
		const money = await describe("net_sales");
		for (const operator of ["greater_than", "less_than_or_equal", "between", "not_between", "is_blank"]) assert(money.operators.includes(operator), `currency columns should offer ${operator}: ${money.operators}`);
		assert(!money.operators.includes("contains") && money.type === "number", "a currency column uses number input and no text operators");
		const between = await describe("net_sales", "between");
		assert(!between.toHidden && between.toRequired && between.toType === "number", "between shows a required second number input");
		const blank = await describe("net_sales", "is_blank");
		assert(blank.valueHidden && !blank.valueRequired && blank.toHidden, "is_blank asks for no value");
		const percent = await describe("labor_pct");
		assert(/0\.205/.test(percent.hint), `a percent column explains the decimal value: ${percent.hint}`);
		const date = await describe("business_date");
		for (const operator of ["equals", "after", "between", "today", "this_week", "last_n_days"]) assert(date.operators.includes(operator), `date columns should offer ${operator}: ${date.operators}`);
		assert(date.type === "date" && date.labels[date.operators.indexOf("equals")] === "On", `a date column says On rather than Equals: ${date.labels}`);
		const days = await describe("business_date", "last_n_days");
		assert(days.type === "number" && days.valueLabel === "Days", `last N days takes a number of days: ${days.type} ${days.valueLabel}`);
		const today = await describe("business_date", "today");
		assert(today.valueHidden, "today asks for no value");
		// A column change keeps the chosen condition when the new column also offers it.
		await page.eval(`(async () => { $('filterColumn').value = 'region'; fire($('filterColumn'), 'change'); $('filterOperator').value = 'contains'; fire($('filterOperator'), 'change'); $('filterColumn').value = 'status'; fire($('filterColumn'), 'change'); await wait(50); return true; })()`);
		assert(await page.eval("$('filterOperator').value") === "contains", "the condition should carry over to a column that offers it");
		await page.eval("$('closeFilterButton').click(); true");
	});

	await step("combines conditions in any/all groups, edits and removes chips", async () => {
		const submit = (column, operator, value, { group = "", logic = "", valueTo = "" } = {}) => page.eval(`(async () => {
			if ($('filterPanel').hidden) { $('filterButton').click(); await wait(150); }
			$('filterColumn').value = ${JSON.stringify(column)}; fire($('filterColumn'), 'change'); await wait(80);
			$('filterOperator').value = ${JSON.stringify(operator)}; fire($('filterOperator'), 'change'); await wait(50);
			$('filterValue').value = ${JSON.stringify(value)}; $('filterValueTo').value = ${JSON.stringify(valueTo)};
			${group ? `$('filterGroup').value = ${JSON.stringify(group)}; fire($('filterGroup'), 'change');` : ""}
			${logic ? `$('filterGroupLogic').value = ${JSON.stringify(logic)};` : ""}
			$('filterForm').requestSubmit(); return true;
		})()`);
		const regionsOnScreen = "[...new Set([...document.querySelectorAll('#gridBody td[data-column-key=region]')].map((td) => td.textContent).filter(Boolean))].sort()";
		const regions = await page.eval(regionsOnScreen);
		assert(regions.length >= 3, `the demo data should show at least three regions: ${regions}`);
		const [first, second, third] = regions;
		// The group controls stay out of the way until there is a condition to combine with.
		assert(await page.eval("$('filterChips').hidden && $('filterGroupControls').hidden"), "no group controls before the first condition");
		// Group 1 matches any of two regions.
		await submit("region", "equals", first, { logic: "or" });
		await page.until(`$('filterChips').textContent.includes('Group 1 · Any') && dataRows().length > 3 && ${regionsOnScreen}.join() === ${JSON.stringify(first)}`, "the first region only");
		assert(await page.eval("(async () => { $('filterButton').click(); await wait(150); const shown = !$('filterGroupControls').hidden; $('closeFilterButton').click(); return shown; })()"), "the group controls appear once a condition exists");
		await submit("region", "equals", second, { logic: "or" });
		await page.until(`${regionsOnScreen}.join() === ${JSON.stringify([first, second].join())} && document.querySelectorAll('#filterChips .filter-chip').length === 2`, "rows from either region");
		// A second group is combined with the first by AND.
		await submit("region", "not_equals", second, { group: "__new__", logic: "and" });
		await page.until(`document.querySelectorAll('#filterChips .filter-group-chip').length === 2 && $('filterChips').textContent.includes('Group 2 · All') && ${regionsOnScreen}.join() === ${JSON.stringify(first)}`, "the groups to be combined with AND");
		assert((await page.eval("$('filterChips').textContent")).includes("Does not equal"), "chips use the operator's label");
		// Editing a chip reopens the panel on that condition and updates it in place.
		await page.eval("document.querySelectorAll('#filterChips .filter-edit')[1].click(); true");
		await page.until("!$('filterPanel').hidden && $('applyFilterButton').textContent === 'Update filter' && !$('cancelFilterEditButton').hidden", "the panel to open for editing");
		const editing = await page.eval("({ column: $('filterColumn').value, operator: $('filterOperator').value, value: $('filterValue').value, group: $('filterGroup').value })");
		assert(editing.column === "region" && editing.operator === "equals" && editing.value === second && editing.group === "group-1", `editing shows the chip's condition: ${JSON.stringify(editing)}`);
		await page.eval(`$('filterValue').value = ${JSON.stringify(third)}; $('filterForm').requestSubmit(); true`);
		await page.until(`document.querySelectorAll('#filterChips .filter-edit')[1].textContent.endsWith(${JSON.stringify(third)}) && document.querySelectorAll('#filterChips .filter-chip').length === 3 && !$('filterChips').textContent.includes('undefined')`, "the edited condition");
		await page.until(`${regionsOnScreen}.join() === ${JSON.stringify([first, third].join())}`, "rows to follow the edited condition");
		// After a submit the form is empty again.
		await page.eval("$('filterButton').click(); true");
		await page.until("!$('filterPanel').hidden && $('filterValue').value === '' && $('cancelFilterEditButton').hidden && $('applyFilterButton').textContent === 'Apply filter'", "the add panel to open empty");
		await page.eval("$('closeFilterButton').click(); true");
		// Cancel closes the panel without changing anything.
		await page.eval("document.querySelectorAll('#filterChips .filter-edit')[0].click(); true");
		await page.until("$('applyFilterButton').textContent === 'Update filter'", "the editor to open");
		await page.eval("$('cancelFilterEditButton').click(); true");
		await page.until("$('filterPanel').hidden && document.querySelectorAll('#filterChips .filter-chip').length === 3", "cancel to leave the filters alone");
		// Editing a condition that is not "equals" preselects its own condition.
		await page.eval("document.querySelectorAll('#filterChips .filter-edit')[2].click(); true");
		await page.until("$('applyFilterButton').textContent === 'Update filter'", "the second group's editor to open");
		assert(await page.eval("$('filterOperator').value") === "not_equals", "editing preselects the chip's own condition");
		await page.eval("$('cancelFilterEditButton').click(); true");
		// Removing one condition, then clearing a whole group.
		await page.eval("document.querySelectorAll('#filterChips .filter-chip button[title=\"Remove filter\"]')[1].click(); true");
		await page.until(`document.querySelectorAll('#filterChips .filter-chip').length === 2 && ${regionsOnScreen}.join() === ${JSON.stringify(first)}`, "the removed condition to stop applying");
		await page.eval("document.querySelectorAll('#filterChips .filter-group-clear')[1].click(); true");
		await page.until(`document.querySelectorAll('#filterChips .filter-group-chip').length === 1 && document.querySelectorAll('#filterChips .filter-chip').length === 1`, "group 2 to be cleared");
		// Range conditions show both ends in the chip.
		await submit("net_sales", "between", "100", { group: "group-1", valueTo: "200" });
		await page.until("$('filterChips').textContent.includes('Net sales Between 100 and 200')", "a range chip");
		await page.eval("$('clearAllFiltersButton').click(); true");
		await page.until("$('filterChips').textContent.trim() === '' && $('filterChips').hidden && dataRows().length > 5", "all filters to clear");
	});

	await step("suggests values from the full dataset as you type", async () => {
		await page.eval(`(async () => {
			if ($('filterPanel').hidden) { $('filterButton').click(); await wait(100); }
			$('filterColumn').value = 'region'; fire($('filterColumn'), 'change'); await wait(50);
			$('filterOperator').value = 'equals'; fire($('filterOperator'), 'change');
			$('filterValue').value = 'Cen'; fire($('filterValue'), 'input'); return true;
		})()`);
		await page.until("[...$('filterValueSuggestions').options].some((option) => option.value === 'Central') && /^\\d[\\d,]* values/.test($('filterValueStatus').textContent)", "value suggestions for the typed prefix");
		const suggestion = await page.eval("[...$('filterValueSuggestions').options].find((option) => option.value === 'Central').label");
		assert(/^[\d,]+ rows$/.test(suggestion), `each suggestion shows how many rows it covers: ${suggestion}`);
		// Suggestions follow the typed text.
		await page.eval("(async () => { $('filterValue').value = 'zzzzqq'; fire($('filterValue'), 'input'); return true; })()");
		await page.until("$('filterValueSuggestions').options.length === 0 && /^0 values/.test($('filterValueStatus').textContent)", "no suggestions for text that matches nothing");
		// A condition that needs no value loads no suggestions and leaves the old ones alone.
		await page.eval(`(async () => { $('filterOperator').value = 'is_blank'; fire($('filterOperator'), 'change'); await wait(400); return true; })()`);
		await page.eval("$('closeFilterButton').click(); true");
	});

	await step("suggests functions and columns while typing a formula in the formula bar", async () => {
		await page.eval("smokePick(0, 4); true");
		const type = (text) => page.eval(`(async () => { const input = $('formulaValue'); input.focus(); input.value = ${JSON.stringify(text)}; input.setSelectionRange(input.value.length, input.value.length); fire(input, 'input'); await wait(80); return true; })()`);
		await type("=SU");
		await page.until("!$('cellFormulaAssistant').hidden && [...$('cellFormulaAssistant').querySelectorAll('.formula-suggestion strong')].some((item) => item.textContent.startsWith('SUM'))", "SUM to be suggested");
		// The cell formula bar does not offer source column names; only the calculated column dialog does.
		await type("=[");
		assert(await page.eval("$('cellFormulaAssistant').querySelectorAll('.formula-suggestion').length") === 0, "cell formulas offer no source columns");
		await type("=SUM(");
		await page.until("$('cellFormulaAssistant').querySelector('.formula-assistant-help')?.textContent.includes('SUM')", "help for the function being typed");
		await type("=SUM(A1:A2");
		await page.until("$('cellFormulaAssistant').querySelector('.formula-diagnostic.incomplete')", "an incomplete formula to be flagged");
		await type("=SUM(1,2)");
		await page.until("$('cellFormulaAssistant').querySelector('.formula-diagnostic.ready')", "a finished formula to be ready");
		await type("5 + 5");
		await page.until("$('cellFormulaAssistant').hidden", "the assistant to hide for a plain value");
		// Choosing a suggestion with the keyboard completes the function; Escape hides the list.
		await type("=SU");
		// Known quirk, not fixed by the refactor: after a render with no suggestions the selected
		// index stays at -1, so Tab does nothing until an arrow key moves the selection.
		await page.eval("pressKey('ArrowDown'); pressKey('Tab'); true");
		await page.until("/^=SU[A-Z]*[(]$/.test($('formulaValue').value)", "Tab to accept the suggestion");
		await type("=SU");
		await page.eval("pressKey('Escape'); true");
		await page.until("$('cellFormulaAssistant').hidden", "Escape to hide the suggestions");
		// Clicking a suggestion other than the first inserts that one.
		await type("=S");
		await page.until("$('cellFormulaAssistant').querySelectorAll('.formula-suggestion').length > 1", "several suggestions for S");
		const second = await page.eval("$('cellFormulaAssistant').querySelectorAll('.formula-suggestion strong')[1].textContent");
		await page.eval("$('cellFormulaAssistant').querySelectorAll('.formula-suggestion')[1].click(); true");
		await page.until(`$('formulaValue').value === ${JSON.stringify(`=${second}(`)}`, "the clicked suggestion to be inserted");
		await page.eval("$('formulaValue').value = ''; $('formulaValue').blur(); smokePick(0, 0); true");
	});

	await step("adds, edits, and deletes a calculated column", async () => {
		const open = () => page.eval("document.querySelector('.calculated-add-header button').click(); true");
		const fill = (name, formula) => page.eval(`(async () => {
			$('calculatedColumnName').value = ${JSON.stringify(name)};
			const input = $('calculatedColumnFormula'); input.focus(); input.value = ${JSON.stringify(formula)};
			input.setSelectionRange(input.value.length, input.value.length); fire(input, 'input'); await wait(80); return true;
		})()`);
		const hint = () => page.eval("({ text: $('calculatedColumnHint').textContent, error: $('calculatedColumnHint').classList.contains('error') })");
		await open();
		await page.until("$('calculatedColumnDialog').open && $('calculatedColumnDialogTitle').textContent === 'Add calculated column' && $('deleteCalculatedColumnButton').hidden", "the add dialog");
		// While typing, the assistant offers columns for [ and functions for =.
		await fill("Average ticket", "=[Net");
		await page.until("[...$('calculatedFormulaAssistant').querySelectorAll('.formula-suggestion strong')].some((item) => item.textContent.includes('Net sales'))", "source column suggestions");
		await page.eval("pressKey('Tab'); true");
		await page.until("$('calculatedColumnFormula').value.includes('[Net sales]')", "Tab to complete the column reference");
		// Accepting a suggestion re-checks the formula straight away.
		await page.until("/^Valid/.test($('calculatedColumnHint').textContent)", "the completed reference to validate");
		// Enter accepts too, instead of submitting the dialog.
		await fill("Average ticket", "=[Trans");
		await page.until("[...$('calculatedFormulaAssistant').querySelectorAll('.formula-suggestion strong')].some((item) => item.textContent.includes('Transactions'))", "column suggestions for Trans");
		await page.eval("pressKey('ArrowDown'); pressKey('Enter'); true"); // ArrowDown: see the known selection quirk above
		await page.until("$('calculatedColumnFormula').value.includes('[Transactions]') && $('calculatedColumnDialog').open", "Enter to complete the reference without submitting");
		// An invalid formula is explained and cannot be saved.
		await fill("Average ticket", "=[Missing] + 1");
		assert((await hint()).error, "an unknown column is flagged");
		await page.eval("$('calculatedColumnForm').requestSubmit(); true");
		await page.until("$('calculatedColumnDialog').open && /Unknown column/.test($('calculatedColumnHint').textContent)", "the dialog to stay open with the error");
		assert(await page.eval("!document.querySelector('#gridHead [data-calculated-column-key]')"), "nothing was added");
		// A valid formula is accepted and the column appears with computed values.
		await fill("Average ticket", "=[Net sales] / [Transactions]");
		await page.until("/^Valid/.test($('calculatedColumnHint').textContent)", "the formula to validate");
		await page.eval("$('calculatedColumnType').value = 'currency'; $('calculatedColumnForm').requestSubmit(); true");
		await page.until("!$('calculatedColumnDialog').open && !!document.querySelector('#gridHead th [data-calculated-column-key]') && dataRows().length > 3", "the new column in the grid");
		const column = await page.eval("(() => { const key = document.querySelector('#gridHead [data-calculated-column-key]').dataset.calculatedColumnKey; const tds = [...document.querySelectorAll('#gridBody td[data-column-key=\"' + key + '\"]')].filter((td) => td.textContent.trim()); return { key, count: tds.length, first: tds[0]?.textContent }; })()");
		assert(column.count > 3 && Number(String(column.first).replace(/[^0-9.-]/g, "")) > 0, `every row shows the computed value: ${JSON.stringify(column)}`);
		assert(/Average ticket/.test(await page.eval("document.querySelector('#gridHead').textContent")), "the header shows the name");
		// A second column cannot reuse the name, in any letter case.
		await open();
		await page.until("$('calculatedColumnDialog').open", "the dialog to reopen");
		await fill("average TICKET", "=[Transactions] * 2");
		await page.eval("$('calculatedColumnForm').requestSubmit(); true");
		await page.until("/already exists/.test($('calculatedColumnHint').textContent)", "the duplicate name to be refused");
		await page.eval("$('cancelCalculatedColumnButton').click(); true");
		await page.until("!$('calculatedColumnDialog').open", "Cancel to close the dialog");
		// Editing reopens the saved definition; saving updates the column in place.
		await page.eval("document.querySelector('#gridHead [data-calculated-column-key]').click(); true");
		await page.until("$('calculatedColumnDialog').open && $('calculatedColumnDialogTitle').textContent === 'Edit calculated column' && !$('deleteCalculatedColumnButton').hidden", "the edit dialog");
		const saved = await page.eval("({ name: $('calculatedColumnName').value, formula: $('calculatedColumnFormula').value, type: $('calculatedColumnType').value })");
		assert(saved.name === "Average ticket" && saved.formula === "=[Net sales] / [Transactions]" && saved.type === "currency",`editing shows the saved definition: ${JSON.stringify(saved)}`);
		await fill("Double transactions", "=[Transactions] * 2");
		await page.eval("$('calculatedColumnType').value = 'number'; $('calculatedColumnForm').requestSubmit(); true");
		await page.until("!$('calculatedColumnDialog').open && /Double transactions/.test($('gridHead').textContent) && !/Average ticket/.test($('gridHead').textContent) && document.querySelectorAll('#gridHead [data-calculated-column-key]').length === 1", "the column to be renamed in place");
		// The column can be hidden from the Columns panel like any other.
		assert(/Double transactions/.test(await page.eval("$('columnList').textContent || (($('columnsButton').click(), $('columnList').textContent))")), "the Columns panel lists the calculated column");
		await page.eval("if (!$('columnsPanel').hidden) $('closeColumnsButton').click(); true");
		// A calculated column is not offered as a pivot field.
		await page.eval("$('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden", "the pivot panel");
		assert(!(await page.eval("$('pivotFields').textContent")).includes("Double transactions") && (await page.eval("$('pivotFields').textContent")).includes("Region"), "calculated columns cannot be pivoted");
		await page.eval("$('closePivotButton').click(); dropExtraSheets()");
		// Give the column an edited cell and a pin, so deleting has something to forget.
		const columnIndex = await page.eval("Number(document.querySelector('#gridBody td[data-column-key=\"' + document.querySelector('#gridHead [data-calculated-column-key]').dataset.calculatedColumnKey + '\"]').dataset.column)");
		await page.eval(`(async () => { smokePick(0, ${columnIndex}); await wait(50); const input = $('formulaValue'); input.focus(); input.value = '777'; fire(input, 'input'); pressKey('Enter'); await wait(100); return true; })()`);
		await page.until(`cellText(0, ${columnIndex}) === '777'`, "the edited calculated cell");
		await page.eval("(async () => { $('columnsButton').click(); await wait(100); [...$('columnList').querySelectorAll('.column-list-item')].find((item) => item.textContent.includes('Double transactions')).querySelector('.column-pin-button').click(); await wait(100); $('closeColumnsButton').click(); return true; })()");
		await page.until("document.querySelector('#gridHead [data-calculated-column-key]').closest('th').classList.contains('pinned-column')", "the calculated column to be pinned");
		// Deleting removes the column from the grid, the layout, and the saved workbook.
		const deletedKey = await page.eval("document.querySelector('#gridHead [data-calculated-column-key]').dataset.calculatedColumnKey");
		await page.until(`GridlineWorkbookStore.getItem("snowflake-spreadsheet:workbook-v2").then((text) => (text || "").includes(${JSON.stringify(deletedKey)}))`, "the column to be saved in the workbook");
		await page.eval("document.querySelector('#gridHead [data-calculated-column-key]').click(); true");
		await page.until("$('calculatedColumnDialog').open", "the dialog to open for deletion");
		await page.eval("$('deleteCalculatedColumnButton').click(); true");
		await page.until("!$('calculatedColumnDialog').open && !document.querySelector('#gridHead [data-calculated-column-key]') && !/Double transactions/.test($('gridHead').textContent) && dataRows().length > 3", "the column to be deleted");
		await page.until(`GridlineWorkbookStore.getItem("snowflake-spreadsheet:workbook-v2").then((text) => !(text || "").includes(${JSON.stringify(deletedKey)}))`, "no trace of the deleted column in the saved workbook");
		// Adding a column with the same name starts fresh: no old edits, no old pin.
		await open();
		await page.until("$('calculatedColumnDialog').open", "the dialog to reopen");
		await fill("Double transactions", "=[Transactions] * 2");
		await page.eval("$('calculatedColumnForm').requestSubmit(); true");
		await page.until("!$('calculatedColumnDialog').open && !!document.querySelector('#gridHead [data-calculated-column-key]') && dataRows().length > 3", "the column to be added again");
		const fresh = await page.eval("(() => { const key = document.querySelector('#gridHead [data-calculated-column-key]').dataset.calculatedColumnKey; const first = document.querySelector('#gridBody td[data-column-key=\"' + key + '\"][data-row=\"0\"]'); return { pinned: document.querySelector('#gridHead [data-calculated-column-key]').closest('th').classList.contains('pinned-column'), text: first?.textContent }; })()");
		assert(!fresh.pinned && fresh.text !== "777" && Number(String(fresh.text).replace(/[^0-9.-]/g, "")) > 0, `a re-added column has no old edits or pin: ${JSON.stringify(fresh)}`);
		await page.eval("document.querySelector('#gridHead [data-calculated-column-key]').click(); true");
		await page.until("$('calculatedColumnDialog').open", "the dialog to open for the final deletion");
		await page.eval("$('deleteCalculatedColumnButton').click(); true");
		await page.until("!$('calculatedColumnDialog').open && !document.querySelector('#gridHead [data-calculated-column-key]') && dataRows().length > 3", "the column to be deleted again");
		await page.eval("(async () => { $('columnsButton').click(); await wait(100); return true; })()");
		assert(!/Double transactions/.test(await page.eval("$('columnList').textContent")), "the layout forgets the deleted column");
		await page.eval("$('closeColumnsButton').click(); true");
	});

	await step("searches across the visible data", async () => {
		try {
			await page.eval("$('searchInput').value = 'Midwest'; fire($('searchInput'), 'input'); true");
			await page.until("dataRows().length > 3 && dataRows().every((tr) => tr.textContent.includes('Midwest'))", "only Midwest rows");
		} finally {
			await page.eval("$('searchInput').value = ''; fire($('searchInput'), 'input'); true");
		}
		await page.until("new Set(dataRows().map((tr) => tr.querySelector('td[data-column-key=region]').textContent)).size > 1", "the search to clear");
	});

	await step("hides and shows a column from the column panel", async () => {
		await page.eval("$('columnsButton').click(); true");
		await page.until("!$('columnsPanel').hidden", "the columns panel");
		const toggle = "document.querySelector('#columnList [data-column-key=restaurant] input[type=checkbox]')";
		await page.eval(`${toggle}.click(); true`);
		await page.until("![...document.querySelectorAll('#gridHead th')].some((th) => th.textContent.includes('Restaurant'))", "the column to hide");
		await page.eval(`${toggle}.click(); true`);
		await page.until("[...document.querySelectorAll('#gridHead th')].some((th) => th.textContent.includes('Restaurant'))", "the column to return");
		await page.eval("$('closeColumnsButton').click(); true");
	});

	await step("shows the exact row count and page status, and drops the total when filtered", async () => {
		const total = await page.until("/^Rows 1–\\d+ · Page 1 of [\\d,]+$/.test($('visibleRows').textContent) && $('visibleRows').textContent", "the page status with a total");
		const pages = Number(total.match(/of ([\d,]+)$/)[1].replace(/,/g, ""));
		const rows = Number((await page.eval("$('rowCount').textContent")).replace(/,/g, ""));
		assert(pages === Math.ceil(rows / 250), `${pages} pages does not match ${rows} rows at 250 per page`);
		assert(await page.eval("$('previousButton').disabled && !$('nextButton').disabled"), "on the first page, Previous is off and Next is on");

		// With a filter the full-table count no longer describes the result, so the total must go.
		await page.eval(`(async () => {
			$('filterButton').click(); await wait(200);
			$('filterColumn').value = 'region'; fire($('filterColumn'), 'change'); await wait(200);
			$('filterOperator').value = 'equals'; fire($('filterOperator'), 'change');
			$('filterValue').value = 'Central'; fire($('filterValue'), 'input');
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
		await applyRegion("Central");
		try {
			await page.until("!$('matchingMetric').hidden && $('matchingCount').textContent === '—'", "the matching tile, not yet counted");
			assert(await page.eval("$('matchingCountButton').textContent") === "Count matches", "the tile should offer a count");
			await page.eval("$('matchingCountButton').click(); true");
			const text = await page.until("/^[\\d,]+$/.test($('matchingCount').textContent) && $('matchingCount').textContent", "the matching count", 45000);
			const matching = Number(text.replace(/,/g, ""));
			const table = Number((await page.eval("$('rowCount').textContent")).replace(/,/g, ""));
			assert(matching > 0 && matching < table, `${matching} matching rows should be between 0 and the table's ${table}`);
			const status = await page.until("/Page 1 of [\\d,]+$/.test($('visibleRows').textContent) && $('visibleRows').textContent", "a page total from the matching count");
			assert(Number(status.match(/of ([\d,]+)$/)[1].replace(/,/g, "")) === Math.ceil(matching / 250), `the page total in "${status}" should follow ${matching} matching rows`);
			assert(Number((await page.eval("$('rowCount').textContent")).replace(/,/g, "")) === table, "the table count must stay the table count");
			// Adding a search changes the definition, so the old count must not stay on screen.
			await page.eval("$('searchInput').value = 'Central'; fire($('searchInput'), 'input'); true");
			await page.until("$('matchingCount').textContent === '—' && $('matchingCountButton').textContent === 'Count matches'", "the old count to be forgotten after the definition changed");
			await page.eval("$('searchInput').value = ''; fire($('searchInput'), 'input'); true");
		} finally {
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
			const region = header.indexOf("region");
			assert(region >= 0, "the export should include the region column");
			assert(lines.slice(1).every((line) => line.split(",")[region] === "Central"), "every exported row should match the filter");
			// Each file type in the menu changes what the server writes.
			await page.until("!document.querySelector('[data-export-format]').disabled", "the export items to be ready again", 5000);
			await page.eval("window.__exportLink = null; fileMenu('[data-export-format=\"parquet\"]')");
			const parquetLink = await page.until("window.__exportLink", "the Parquet download link");
			assert(parquetLink && await page.eval("fetch(" + JSON.stringify(parquetLink) + ").then((r) => r.arrayBuffer()).then((b) => String.fromCharCode(...new Uint8Array(b).slice(0, 4)))") === "PAR1", "a Parquet export should start with the Parquet signature");
		} finally {
			await page.eval("$('clearAllFiltersButton').click(); $('closeFilterButton').click(); true");
		}
	});

	await step("stamps how fresh the data is and what the warehouse time is estimated to cost", async () => {
		await page.until("/^Read /.test($('freshness').textContent)", "the freshness stamp");
		await page.until("/X-Small/.test($('warehouseDetail').textContent) && /credits/.test($('warehouseDetail').textContent)", "the warehouse size and cost estimate");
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
		assert(detail.name === "Worksheet-1.csv", `file name should come from the worksheet name, got ${detail.name}`);
		const lines = detail.csv.split("\n");
		assert(lines[0] === '"order_id","business_date","region","restaurant","net_sales","transactions","labor_pct","status"', `unexpected header: ${lines[0]}`);
		assert(lines.length > 100, `every loaded row should be exported, got ${lines.length - 1}`);
		const first = await page.eval("[cellText(0, 0), cellText(0, 2)]");
		assert(lines[1].startsWith(`"${first[0]}","`) && lines[1].split(",")[2] === `"${first[1]}"`, `first data row does not match the grid: ${lines[1]}`);
		assert(lines.every((line) => line.split('","').length >= 8), "every value must be quoted");
		assert(/^[\d,]+ current-view rows exported$/.test(detail.toast), `toast: ${detail.toast}`);

		// With a pivot the export is the pivot grid as shown, with the column labels.
		await page.eval(`(async () => {
			$('pivotButton').click(); await pivotReady();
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

	await step("arranges columns: pin, unfreeze, drag to reorder, freeze, resize, hide, search, reload, reset", async () => {
		const order = "[...document.querySelectorAll('#gridHead th[data-column-key]')].map((th) => th.dataset.columnKey)";
		const pinned = "[...document.querySelectorAll('#gridHead th.pinned-column')].map((th) => th.dataset.columnKey)";
		const item = (key) => `document.querySelector('#columnList .column-list-item[data-column-key="${key}"]')`;
		// The width the app sets, not the rendered box: the browser may make a header
		// wider than that to fit its contents, by an amount that depends on the platform's fonts.
		const widthOf = (key) => `parseFloat(document.querySelector('#gridHead th[data-column-key="${key}"]').style.width)`;
		const expectOrder = (keys, what) => page.until(`JSON.stringify(${order}).startsWith(${JSON.stringify(JSON.stringify(keys).slice(0, -1))})`, what);
		const defaultOrder = ["order_id", "business_date", "region", "restaurant", "net_sales", "transactions", "labor_pct", "status"];

		await page.eval("$('columnsButton').click(); true");
		await page.until("!$('columnsPanel').hidden && document.querySelectorAll('#columnList .column-list-item').length === 8 && $('columnsPanelSummary').textContent === '8 of 8 visible'", "the columns panel");
		assert(await page.eval("$('unfreezeColumnsButton').disabled"), "nothing is pinned yet, so Unfreeze should be off");

		// Pinning moves a column to the front, and pinned columns keep their order.
		await page.eval(`${item("region")}.querySelector('.column-pin-button').click(); true`);
		await expectOrder(["region", "order_id", "business_date"], "Region pinned to the front");
		assert(JSON.stringify(await page.eval(pinned)) === '["region"]', `pinned headers: ${await page.eval(pinned)}`);
		assert(await page.eval(`${item("region")}.querySelector('.column-pin-button').title === 'Unpin Region'`), "the pin button should offer to unpin");
		await page.eval(`${item("net_sales")}.querySelector('.column-pin-button').click(); true`);
		await expectOrder(["region", "net_sales", "order_id"], "Net sales pinned after Region");
		assert(JSON.stringify(await page.eval(pinned)) === '["region","net_sales"]', `pinned headers: ${await page.eval(pinned)}`);
		assert(await page.eval("!$('unfreezeColumnsButton').disabled"), "Unfreeze should be on while columns are pinned");

		// Unfreeze clears the pins but keeps the order.
		await page.eval("$('unfreezeColumnsButton').click(); true");
		await page.until(`${pinned}.length === 0 && $('unfreezeColumnsButton').disabled`, "everything unpinned");
		await expectOrder(["region", "net_sales", "order_id"], "the order to be kept after unfreezing");

		// Drag one column onto another to reorder.
		await page.eval(`(() => {
			const data = new DataTransfer();
			const source = ${item("status")}; const target = ${item("region")};
			source.dispatchEvent(new DragEvent('dragstart', { dataTransfer: data, bubbles: true }));
			target.dispatchEvent(new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true }));
			target.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
			return true;
		})()`);
		await expectOrder(["status", "region", "net_sales"], "Status dragged to the front");

		// Freeze the first column, then freeze through the selected column.
		await page.eval("$('freezeFirstColumnButton').click(); true");
		await page.until(`JSON.stringify(${pinned}) === '["status"]'`, "the first column frozen");
		// The label is worked out when the panel draws, so reopen it after changing the selection.
		await page.eval("smokePick(0, 2); $('columnsButton').click(); true");
		await page.until("$('columnsPanel').hidden", "the panel to close");
		await page.eval("$('columnsButton').click(); true");
		await page.until("!$('columnsPanel').hidden && /^Freeze through C$/.test($('freezeToSelectionButton').textContent)", "the freeze button naming the selected column");
		await page.eval("$('freezeToSelectionButton').click(); true");
		await page.until(`JSON.stringify(${pinned}) === '["status","region","net_sales"]'`, "the first three columns frozen");

		// Resize a column by dragging its edge.
		const before = await page.eval(widthOf("region"));
		await page.eval(`(() => {
			const handle = document.querySelector('#gridHead th[data-column-key="region"] .column-resizer');
			handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 500, cancelable: true }));
			document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 560 }));
			document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 560 }));
			return true;
		})()`);
		await page.until(`${widthOf("region")} !== ${before}`, "the column width to change");
		const resized = await page.eval(widthOf("region"));
		assert(Math.abs(resized - before - 60) <= 0.5, `dragging the edge 60px should widen the column by about 60px: ${before} -> ${resized}`);
		// It must be saved the moment the drag ends, not merely by some later save.
		const savedWidth = await page.eval(`(async () => {
			await new Promise((resolve) => setTimeout(resolve, 100));
			const saved = JSON.parse(await GridlineWorkbookStore.getItem("snowflake-spreadsheet:workbook-v2"));
			return saved.worksheets[0].objects.find((object) => object.type === "connectedTable").columnLayout.widths.region;
		})()`);
		assert(Math.abs(savedWidth - resized) <= 1, `the new width should be saved when the drag ends, saved ${savedWidth} for ${resized}`);

		// Hiding a pinned column also unpins it.
		await page.eval(`${item("net_sales")}.querySelector('input[type=checkbox]').click(); true`);
		await page.until(`!${order}.includes('net_sales') && JSON.stringify(${pinned}) === '["status","region"]'`, "Net sales hidden and no longer pinned");
		assert(await page.eval(`${item("net_sales")}.querySelector('.column-pin-button').disabled`), "a hidden column cannot be pinned");
		await page.eval(`${item("net_sales")}.querySelector('input[type=checkbox]').click(); true`);
		await page.until(`${order}.includes('net_sales') && JSON.stringify(${pinned}) === '["status","region"]'`, "Net sales shown again, still not pinned");

		// Searching the list narrows it without changing the layout.
		await page.eval("$('columnSearchInput').value = 'sale'; fire($('columnSearchInput'), 'input'); true");
		await page.until("document.querySelectorAll('#columnList .column-list-item').length === 1", "only the matching column listed");
		await page.eval("$('columnSearchInput').value = 'zzz'; fire($('columnSearchInput'), 'input'); true");
		await page.until("document.querySelector('#columnList .column-list-empty')?.textContent === 'No matching columns'", "the empty-search message");
		await page.eval("$('columnSearchInput').value = ''; fire($('columnSearchInput'), 'input'); true");
		await page.until("document.querySelectorAll('#columnList .column-list-item').length === 8", "the full list again");

		// The layout is saved with the workbook.
		const layout = JSON.stringify(await page.eval(order));
		await page.reload();
		await page.eval(helpers);
		await page.until(`dataRows().length > 5 && JSON.stringify(${order}) === ${JSON.stringify(layout)} && JSON.stringify(${pinned}) === '["status","region"]' && Math.abs(${widthOf("region")} - ${resized}) <= 1`, "the order, pins, and width to survive a reload");

		// Reset restores the default layout.
		await page.eval("$('columnsButton').click(); true");
		await page.until("!$('columnsPanel').hidden", "the columns panel after the reload");
		await page.eval("$('resetColumnsButton').click(); true");
		await page.until(`JSON.stringify(${order}) === ${JSON.stringify(JSON.stringify(defaultOrder))} && ${pinned}.length === 0 && Math.abs(${widthOf("region")} - ${before}) <= 1`, "the default layout, with no pins and the original width");
		await page.eval("$('closeColumnsButton').click(); true");
		await page.until("$('columnsPanel').hidden && $('columnsButton').classList.contains('active') === false", "the panel to close");
	});

	await step("opening one panel closes the others", async () => {
		const open = (id, panel) => page.eval(`$('${id}').click(); true`).then(() => page.until(`!$('${panel}').hidden`, `the ${panel}`));
		const hidden = (panel) => page.eval(`$('${panel}').hidden`);
		await open("columnsButton", "columnsPanel");
		await open("filterButton", "filterPanel");
		assert(await hidden("columnsPanel"), "opening Filter should close Columns");
		await open("pivotButton", "pivotPanel");
		assert((await hidden("filterPanel")) && (await hidden("columnsPanel")), "opening Pivot should close the rest");
		await open("columnsButton", "columnsPanel");
		assert((await hidden("pivotPanel")) && (await hidden("filterPanel")), "opening Columns should close the rest");
		// A second click on the same button closes its panel.
		await page.eval("$('columnsButton').click(); true");
		await page.until("$('columnsPanel').hidden", "the Columns button to toggle its panel closed");
	});

	await step("keeps automatic pivot updates off for the steps that apply by hand", async () => {
		await page.eval("localStorage.setItem('gridline:pivot-live', 'off'); true");
	});

	await step("rolls a two-level rows-only pivot up into subtotals, collapses, drills through and reopens", async () => {
		await page.eval(`(async () => {
			$('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			for (const name of ['Status', 'Region']) [...field(name).querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			await wait(100); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.startsWith('Pivot: Status') && document.querySelectorAll('#gridBody tr.pivot-parent-row').length === 3", "three status rows with their region rows");
		const sum = (selector) => page.eval(`[...document.querySelectorAll('${selector}')].reduce((total, td) => total + Number(td.textContent.replace(/[^0-9]/g, '')), 0)`);
		const parentTotal = await sum("#gridBody tr.pivot-parent-row td.pivot-total-cell");
		const leafTotal = await sum("#gridBody tr:not(.pivot-parent-row):not(.pivot-total-row) td.pivot-total-cell");
		assert(parentTotal === 100000 && leafTotal === 100000, `subtotals and leaves both add up to the demo rows: ${parentTotal} / ${leafTotal}`);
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
		await page.eval("$('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden", "the pivot panel");
		assert((await page.eval("[...$('pivotRows').querySelectorAll('.pivot-axis-field span')].map((s) => s.textContent)")).join() === "Status,Region", "the panel reopens with the current rows");
		await page.eval("$('clearPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && $('pivotPanel').hidden && dataRows().length > 6 && !$('pivotButton').classList.contains('active')", "the detail grid to return");
	});

	await step("pivots a date column by month and drills into one month", async () => {
		await page.eval(`(async () => {
			$('pivotButton').click(); await pivotReady();
			const field = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Business date');
			const bucket = field.querySelector('select'); bucket.value = 'month'; fire(bucket, 'change');
			[...field.querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			await wait(100); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.includes('Business date (month)') && document.querySelectorAll('#gridBody tr').length > 2", "rows by month");
		const labels = await page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row) .pivot-label')].map((l) => l.textContent.replace(/[▶▼↗]/g, '').trim())");
		assert(labels.every((label) => /-01$/.test(label)), `every month starts on the first: ${labels.slice(0, 3)}`);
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
		await page.eval("$('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden", "the pivot panel");
		await tick("Region", true);
		await tick("Net sales", true);
		assert((await page.eval("[...$('pivotRows').querySelectorAll('.pivot-axis-field span')].map((s) => s.textContent)")).join() === "Region", "ticking a text field adds a row");
		assert((await page.eval("[...$('pivotMeasures').querySelectorAll('.pivot-measure > span')].map((s) => s.textContent)")).join() === "Count of Rows,Sum of Net sales", "ticking a number adds a Sum");
		assert((await ticked()).join() === "Region,Net sales", `the ticked fields: ${await ticked()}`);
		await page.eval("$('applyPivotButton').click(); true");
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.startsWith('Pivot: Region') && $('gridHead').textContent.includes('Sum of Net sales')", "the pivot with a Sum of Net sales");
		await page.eval("$('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden", "the pivot panel to reopen");
		await tick("Net sales", false);
		assert((await page.eval("[...$('pivotMeasures').querySelectorAll('.pivot-measure > span')].map((s) => s.textContent)")).join() === "Count of Rows", "unticking a number removes its values");
		await tick("Region", false);
		assert((await page.eval("$('pivotRows').children.length")) === 0 && (await ticked()).length === 0, "unticking a text field removes the row");
		await page.eval("$('clearPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("shows values as a share of the total, hides totals, and sorts rows by label", async () => {
		await page.eval(`(async () => {
			$('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			[...field('Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			[...field('Status').querySelectorAll('button')].find((b) => b.textContent === 'Column').click();
			$('pivotMeasures').querySelectorAll('.pivot-measure-settings')[0].click(); await wait(20);
			$('pivotValueShowAs').value = 'percentOfGrand'; fire($('pivotValueShowAs'), 'change'); $('pivotValueDialog').close(); await wait(30);
			$('pivotGrandTotalColumn').checked = false; fire($('pivotGrandTotalColumn'), 'change');
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && document.querySelector('#gridBody tr:last-child').textContent.includes('Grand total')", "the pivot with shares");
		const head = await page.eval("[...document.querySelectorAll('#gridHead th')].map((th) => th.textContent)");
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
		await page.eval("$('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden", "the pivot panel");
		await page.eval("$('pivotGrandTotalRow').checked = false; fire($('pivotGrandTotalRow'), 'change'); $('applyPivotButton').click(); true");
		await page.until("!$('pivotBanner').hidden && !document.querySelector('#gridBody').textContent.includes('Grand total') && document.querySelector('#gridHead th.pivot-row-label').textContent.includes('↓')", "the pivot without a grand total row, still sorted");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("updates the pivot by itself while fields change, until that is turned off", async () => {
		await page.eval("localStorage.setItem('gridline:pivot-live', 'on'); true");
		await page.eval(`(async () => {
			$('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			[...field('Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			return true;
		})()`);
		assert(await page.eval("$('pivotLive').checked"), "the panel shows automatic updates on");
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.startsWith('Pivot: Region') && !$('pivotPanel').hidden", "the pivot to appear with no Apply click, panel still open");
		await page.eval("[...[...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Status').querySelectorAll('button')].find((b) => b.textContent === 'Column').click(); true");
		await page.until("$('pivotBannerText').textContent.startsWith('Pivot: Region by Status')", "the status column to appear by itself");
		// Turning it off stops the updates; Update applies by hand.
		await page.eval("$('pivotLive').checked = false; fire($('pivotLive'), 'change'); true");
		assert(await page.eval("$('applyPivotButton').textContent") === "Update", "the button says Update when updates are manual");
		await page.eval("document.querySelector('#pivotColumns .pivot-axis-field button').click(); true");
		await page.eval("new Promise((resolve) => setTimeout(resolve, 1600)).then(() => true)");
		assert((await page.eval("$('pivotBannerText').textContent")).startsWith("Pivot: Region by Status"), "nothing ran while updates were off");
		await page.eval("$('applyPivotButton').click(); true");
		await page.until("$('pivotPanel').hidden && $('pivotBannerText').textContent.startsWith('Pivot: Region') && !$('pivotBannerText').textContent.includes('by Status')", "Update to apply the change");
		await page.eval("$('exitPivotButton').click(); localStorage.setItem('gridline:pivot-live', 'off'); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("narrows a pivot with its own filter and drills through with it, then removes the filter", async () => {
		await page.eval("localStorage.setItem('gridline:pivot-live', 'on'); true");
		await page.eval(`(async () => {
			$('pivotButton').click(); await pivotReady();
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
		await page.until("$('pivotBannerText').textContent.includes('1 filter') && [...document.querySelectorAll('#gridBody tr:not(.pivot-total-row) .pivot-label span:last-of-type')].map((n) => n.textContent).join() === 'Central'", "only Central to remain in the pivot");
		await page.eval("document.querySelector('#pivotFilterList .pivot-filter-chip button').click(); true");
		await page.until("!$('pivotBannerText').textContent.includes('1 filter') && document.querySelectorAll('#gridBody .pivot-row-label').length > 3", "all regions to return when the filter is removed");
		await page.eval("$('exitPivotButton').click(); localStorage.setItem('gridline:pivot-live', 'off'); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("inserts a pivot on a worksheet of its own and leaves the data worksheet as it was", async () => {
		await page.eval("$('filterChips').textContent; true");
		await page.eval("$('pivotButton').click(); true");
		await page.until("$('sheetTabs').children.length === 2 && !$('pivotPanel').hidden && $('sheetTabs').querySelector('.active').textContent.trim().startsWith('Pivot')", "a Pivot worksheet with its panel open");
		await page.eval(`(async () => { ${"[...[...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click()"}; $('applyPivotButton').click(); return true; })()`);
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.startsWith('Pivot: Region')", "the pivot on the new worksheet");
		// The data worksheet is untouched: no pivot, its rows still there.
		await page.eval("$('sheetTabs').children[0].click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6 && $('sheetTabs').children[0].classList.contains('active')", "the data worksheet without a pivot");
		await page.eval("dropExtraSheets()");
	});

	await step("keeps the ten largest rows with Top 10 on a row field, and raises the cell limit", async () => {
		await page.eval("localStorage.setItem('gridline:pivot-live', 'on'); true");
		await page.eval(`(async () => {
			$('pivotButton').click(); await pivotReady();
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
		await page.until("$('pivotHint').textContent.includes('at most 2000 leaf cells')", "the hint to state the raised limit");
		await page.eval("$('exitPivotButton').click(); localStorage.setItem('gridline:pivot-live', 'off'); true");
	});

	await step("pivots with only rows, then with only columns", async () => {
		const build = (axis) => page.eval(`(async () => {
			$('pivotButton').click(); await pivotReady();
			const field = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Region');
			[...field.querySelectorAll('button')].find((b) => b.textContent === '${axis}').click();
			await wait(100); $('applyPivotButton').click(); return true;
		})()`);
		await build("Row");
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.startsWith('Pivot: Region') && document.querySelectorAll('#gridBody tr').length > 3 && document.querySelector('#gridBody tr:last-child').textContent.includes('Grand total')", "a rows-only pivot: one row per region and a grand total");
		const rowsOnlyHeaders = await page.eval("[...document.querySelectorAll('#gridHead th')].map((th) => th.textContent)");
		assert(rowsOnlyHeaders.length === 3 && !rowsOnlyHeaders.some((text) => text.startsWith('Total')), `one value column, no Total block: ${rowsOnlyHeaders}`);
		const grand = await page.eval("[...document.querySelectorAll('#gridBody tr:last-child td')].map((td) => td.textContent.replace(/[^0-9]/g, ''))");
		assert(grand[2] === '100000', `the grand total covers the demo rows: ${grand}`);
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
		await build("Column");
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.startsWith('Pivot: by Region') && document.querySelectorAll('#gridBody tr').length === 1", "a columns-only pivot: a single row of totals");
		assert((await page.eval("document.querySelector('#gridBody tr .pivot-label').textContent")).includes('Total'), "the one row is labelled Total");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("pivots with a date column bucketed by quarter", async () => {
		await page.eval(`(async () => {
			$('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			const bucket = field('Business date').querySelector('select'); bucket.value = 'quarter'; fire(bucket, 'change');
			[...field('Business date').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			[...field('Status').querySelectorAll('button')].find((b) => b.textContent === 'Column').click();
			await wait(100); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.includes('Business date (quarter)') && $('gridHead').textContent.includes('Total')", "the pivot with quarters");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	// Helpers shared by the pivot steps. They run inside the page.
	const pivotUi = {
		field: (name, button) => `(() => { const f = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === ${JSON.stringify(name)}); [...f.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(button)}).click(); return true; })()`,
		axis: (id) => `[...$(${JSON.stringify(id)}).querySelectorAll('.pivot-axis-field span')].map((s) => s.textContent)`,
		measures: `(async () => { const out = []; const count = $('pivotMeasures').querySelectorAll('.pivot-measure').length; for (let i = 0; i < count; i += 1) { $('pivotMeasures').querySelectorAll('.pivot-measure-settings')[i].click(); await wait(20); out.push({ fn: $('pivotValueFunction').value, column: $('pivotValueColumn').value, format: $('pivotValueFormat').value, decimals: $('pivotValueDecimals').value }); $('pivotValueDialog').close(); await wait(20); } return out; })()`,
		setMeasure: (index, fn, column, format, decimals) => `(async () => { $('pivotMeasures').querySelectorAll('.pivot-measure-settings')[${index}].click(); await wait(20); const f = $('pivotValueFunction'), c = $('pivotValueColumn'), fo = $('pivotValueFormat'), d = $('pivotValueDecimals'); f.value = ${JSON.stringify(fn)}; fire(f, 'change'); ${column ? `c.value = ${JSON.stringify(column)}; fire(c, 'change');` : ""} ${format ? `fo.value = ${JSON.stringify(format)}; fire(fo, 'change');` : ""} ${decimals !== undefined ? `d.value = ${JSON.stringify(String(decimals))}; fire(d, 'change');` : ""} $('pivotValueDialog').close(); await wait(20); return true; })()`,
		hint: "$('pivotHint').textContent",
	};

	await step("limits the pivot choices, moves fields, and keeps row rules in step with the values", async () => {
		const hint = () => page.eval(pivotUi.hint);
		await page.eval("$('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden && $('pivotHint').textContent === 'Add a row or column field.'", "the empty pivot panel");
		await page.eval("$('applyPivotButton').click(); true");
		assert(await hint() === "Choose at least one row or column field, and a value." && await page.eval("!$('pivotPanel').hidden"), "applying an empty pivot explains and stays open");
		await page.eval(pivotUi.field("Region", "Row"));
		assert(await hint() === "Add at least one value." || (await hint()).startsWith("Snowflake returns"), "rows alone are a complete pivot");
		await page.eval(pivotUi.field("Status", "Column"));
		assert(await hint() === "Snowflake returns at most 500 leaf cells plus accurate totals.", "a complete pivot states the limit");
		// Searching narrows the field list.
		await page.eval("$('pivotFieldSearch').value = 'reg'; fire($('pivotFieldSearch'), 'input'); true");
		assert((await page.eval("[...$('pivotFields').querySelectorAll('.pivot-field span')].map((s) => s.textContent)")).join() === "Region", "the field search filters by label");
		await page.eval("$('pivotFieldSearch').value = ''; fire($('pivotFieldSearch'), 'input'); true");
		// Putting a field on the other axis moves it.
		await page.eval(pivotUi.field("Region", "Column"));
		assert((await page.eval(pivotUi.axis("pivotRows"))).length === 0 && (await page.eval(pivotUi.axis("pivotColumns"))).join() === "Status,Region", "a field moves between axes instead of appearing on both");
		await page.eval(pivotUi.field("Region", "Row"));
		assert((await page.eval(pivotUi.axis("pivotRows"))).join() === "Region" && (await page.eval(pivotUi.axis("pivotColumns"))).join() === "Status", "and back");
		// At most three row fields and four fields in all.
		await page.eval(pivotUi.field("Restaurant", "Row"));
		await page.eval(pivotUi.field("Business date", "Row"));
		assert((await page.eval(pivotUi.axis("pivotRows"))).length === 3, "three row fields fit");
		await page.eval(pivotUi.field("Order ID", "Row"));
		assert(await hint() === "Use at most three row fields, two column fields, and four fields combined." && (await page.eval(pivotUi.axis("pivotRows"))).length === 3, "a fourth row field is refused with an explanation");
		await page.eval(pivotUi.field("Transactions", "Column"));
		assert((await page.eval(pivotUi.axis("pivotColumns"))).join() === "Status", "the four-field limit also stops a second column field");
		await page.eval("document.querySelectorAll('#pivotRows .pivot-axis-field button')[3].click(); true");
		assert((await page.eval(pivotUi.axis("pivotRows"))).join() === "Region,Restaurant", "removing a field takes it off its axis");
		await page.eval(pivotUi.field("Transactions", "Column"));
		assert((await page.eval(pivotUi.axis("pivotColumns"))).join() === "Status,Transactions", "room again after a removal");
		// Values: eight at most; each has a format and decimals.
		assert((await page.eval(pivotUi.measures)).length === 1 && (await page.eval(pivotUi.measures))[0].format === "automatic" && (await page.eval(pivotUi.measures))[0].decimals === "", "a new pivot counts rows, with automatic formatting");
		await page.eval(pivotUi.setMeasure(0, "sum", "", "currency", 0));
		const sum = (await page.eval(pivotUi.measures))[0];
		assert(sum.fn === "sum" && sum.column === "net_sales" && sum.format === "currency" && sum.decimals === "0", `a value takes a function, column, format and decimals: ${JSON.stringify(sum)}`);
		for (let i = 0; i < 7; i += 1) await page.eval("$('addPivotMeasureButton').click(); true");
		assert((await page.eval(pivotUi.measures)).length === 8 && await page.eval("$('addPivotMeasureButton').disabled"), "eight values is the limit");
		// A ranking rule follows the value it ranks, even when earlier values are removed.
		assert(await page.eval("$('pivotSortDirection').disabled && $('pivotRankLimit').disabled && $('pivotValueOperator').disabled && $('pivotValueThreshold').disabled"), "ranking controls are off until a value is chosen");
		await page.eval("$('pivotSortMeasure').value = '2'; fire($('pivotSortMeasure'), 'change'); true");
		assert(await page.eval("!$('pivotSortDirection').disabled && !$('pivotRankLimit').disabled && $('pivotSortMeasure').value === '2'"), "choosing a value to rank enables the controls");
		await page.eval("document.querySelectorAll('#pivotMeasures .pivot-measure')[0].lastElementChild.click(); true");
		assert((await page.eval(pivotUi.measures)).length === 7 && await page.eval("$('pivotSortMeasure').value") === "1", "removing an earlier value moves the ranking down with it");
		await page.eval("document.querySelectorAll('#pivotMeasures .pivot-measure')[1].lastElementChild.click(); true");
		assert(await page.eval("$('pivotSortMeasure').value") === "-1" && await page.eval("$('pivotSortDirection').disabled"), "removing the ranked value clears the ranking");
		await page.eval("$('closePivotButton').click(); true");
		await page.eval("$('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden && $('pivotHint').textContent === 'Add a row or column field.'", "an unapplied draft to be discarded");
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
			$('pivotButton').click(); await pivotReady();
			${pivotUi.field("Region", "Row")}; ${pivotUi.field("Status", "Column")};
			$('addPivotMeasureButton').click();
			await ${pivotUi.setMeasure(1, "sum", "", "currency", 1)};
			$('pivotSortMeasure').value = '1'; fire($('pivotSortMeasure'), 'change');
			$('pivotRankLimit').value = '5'; fire($('pivotRankLimit'), 'change');
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && $('pivotBannerText').textContent.startsWith('Pivot: Region by Status') && $('pivotBannerText').textContent.includes('Top 5') && $('pivotBannerText').textContent.includes('largest Sum of') && $('pivotPanel').hidden", "the ranked pivot");
		const rows = "[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row)')]";
		assert(await page.eval(`${rows}.length`) === 5, "the ranking keeps the top five rows");
		assert(await page.eval("document.querySelector('#gridBody tr.pivot-total-row .pivot-row-label').textContent") === "Grand total", "a grand total row follows");
		const header = await page.eval("[...document.querySelectorAll('#gridHead th')].map((th) => th.textContent)");
		assert(header[1] === "Region" && header.filter((text) => text.startsWith("Total · ")).length === 2, `the header names the row field and a total per value: ${header}`);
		const totals = await page.eval(`${rows}.map((tr) => [...tr.querySelectorAll('td.pivot-total-cell')].map((td) => td.textContent))`);
		const sums = totals.map((pair) => Number(pair[1].replace(/[^0-9.]/g, "")));
		assert(sums.every((sum, index) => index === 0 || sums[index - 1] >= sum), `rows are ordered by the ranked value, largest first: ${sums}`);
		assert(totals.every((pair) => /[.][0-9]$/.test(pair[1]) && pair[1].includes("$")), `the value is shown as currency with one decimal, as chosen: ${totals.map((pair) => pair[1])}`);
		assert(await page.eval("document.querySelectorAll('#gridHead th.pivot-total-cell').length") === 2, "a total column per value");
		assert(await page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row) td.pivot-value:not(.pivot-total-cell)')].some((td) => td.textContent === '—')"), "combinations with no rows show a dash");
		const bodyValue = await page.eval("[...document.querySelectorAll('#gridBody tr:not(.pivot-total-row) td.pivot-value:not(.pivot-total-cell)')].filter((td) => td.textContent !== '—').map((td) => td.textContent)");
		assert(bodyValue.some((text) => text.includes("$") && /[.][0-9]$/.test(text)) && bodyValue.some((text) => !text.includes("$")), `each value uses its own format: ${bodyValue}`);
		await page.until("$('loadingState').classList.contains('hidden') && GridlineWorkbookStore.getItem('snowflake-spreadsheet:workbook-v2').then((text) => (text || '').includes('\"rows\":[\"region\"]'))", "the loading state to end and the pivot to be saved");
		const grandCount = await page.eval("Number(document.querySelector('#gridBody tr.pivot-total-row td.pivot-total-cell').textContent.replace(/[^0-9]/g, ''))");
		assert(grandCount === 100000, `the grand total covers every row, not only the five shown: ${grandCount}`);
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
		await page.eval("$('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden", "the pivot panel");
		const reopened = { rows: await page.eval(pivotUi.axis("pivotRows")), columns: await page.eval(pivotUi.axis("pivotColumns")), measures: await page.eval(pivotUi.measures), sort: await page.eval("$('pivotSortMeasure').value"), limit: await page.eval("$('pivotRankLimit').value") };
		assert(reopened.rows.join() === "Region" && reopened.columns.join() === "Status" && reopened.measures.length === 2 && reopened.measures[1].format === "currency" && reopened.measures[1].decimals === "1" && reopened.sort === "1" && reopened.limit === "5", `the panel reopens with the current pivot: ${JSON.stringify(reopened)}`);
		await page.eval("$('closePivotButton').click(); true");
		assert(await page.eval("$('pivotButton').classList.contains('active')"), "the Pivot button stays lit while a pivot is applied");
		await page.eval("$('pivotButton').click(); true");
		await page.until("!$('pivotPanel').hidden", "the pivot panel again");
		// A value filter that nothing passes leaves only the totals.
		await page.eval("$('pivotValueOperator').value = 'greater_than'; $('pivotValueThreshold').value = '1000000000000'; fire($('pivotValueOperator'), 'change'); fire($('pivotValueThreshold'), 'change'); $('applyPivotButton').click(); true");
		await page.until("$('pivotBannerText').textContent.includes('no rows matched') && document.querySelectorAll('#gridBody tr:not(.pivot-total-row)').length === 0", "an empty filtered pivot");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6 && !$('pivotButton').classList.contains('active')", "the detail grid to return");
	});

	await step("builds a pivot and a linked chart", async () => {
		await page.eval(`(async () => {
			$('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			[...field('Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			[...field('Status').querySelectorAll('button')].find((b) => b.textContent === 'Column').click();
			await wait(100); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && $('gridHead').textContent.includes('Total')", "the pivot");
		await page.eval("$('chartButton').click(); true");
		await page.until("$('chartDialog').open", "the chart dialog");
		await page.eval("$('chartTitle').value = 'Smoke chart'; $('chartForm').requestSubmit(); true");
		await page.until("!$('chartDialog').open && document.querySelectorAll('#chartDock rect').length >= 6 && $('chartDock').textContent.includes('Central')", "bars labelled by region");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("shows, edits, moves, resizes, drills through, and deletes pivot charts", async () => {
		const cards = "[...document.querySelectorAll('#chartDock .chart-card')]";
		const cardText = (index) => page.eval(`${cards}[${index}].querySelector('.chart-card-body').textContent`);
		// The chart from the earlier step outlived its pivot: it is kept but not drawn.
		assert(await page.eval(`${cards}.length`) === 0, "a chart is hidden while its pivot is not showing");
		assert(await page.eval("$('chartButton').classList.contains('active')"), "the Chart button is lit while charts exist");
		assert(/pivot is open/.test(await page.eval("$('chartButton').title")), "the Chart button says when the charts will show");
		// A new chart needs a pivot.
		await page.eval("$('chartButton').click(); true");
		await page.until("/Build a pivot table before creating a chart/.test(document.body.textContent) && !$('chartDialog').open", "the reminder to build a pivot first");
		// Build a pivot: rows Region, columns Status, counting rows.
		await page.eval(`(async () => { $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Region", "Row")}; ${pivotUi.field("Status", "Column")}; $('applyPivotButton').click(); return true; })()`);
		await page.until("!$('pivotBanner').hidden && document.querySelectorAll('#chartDock rect.chart-mark').length === 6", "the existing chart to pick up the pivot");
		const marks = await page.eval("({ rects: document.querySelectorAll('#chartDock rect.chart-mark').length, labels: [...document.querySelectorAll('#chartDock svg text.chart-axis-label')].map((t) => t.textContent), legend: [...document.querySelectorAll('#chartDock .chart-legend b')].map((b) => b.textContent), title: document.querySelector('#chartDock .chart-card-header strong').textContent })");
		assert(marks.title === "Smoke chart" && marks.legend.length === 3 && marks.labels.includes("Central") && marks.labels.includes("West"), `bars per region and status, a legend, and the saved title: ${JSON.stringify(marks)}`);
		assert(await page.eval("document.querySelectorAll('#chartDock .chart-data-label').length") === 0, "data labels are off by default");
		const fills = await page.eval("[...new Set([...document.querySelectorAll('#chartDock rect.chart-mark')].map((r) => r.getAttribute('fill')))].length");
		assert(fills === 3, `each series has its own colour: ${fills}`);
		assert(await page.eval("document.querySelector('#chartDock svg').getAttribute('aria-label')") === "Smoke chart", "the plot is named for assistive tools");
		assert(await page.eval("[...document.querySelectorAll('#chartDock svg text.chart-axis-label')].some((t) => /^[0-9]/.test(t.textContent))"), "the value axis is labelled");
		assert(await page.eval("[...document.querySelectorAll('#chartDock rect.chart-mark title')].every((t) => / · /.test(t.textContent)) && document.querySelectorAll('#chartDock rect.chart-mark title').length === 6"), "each bar has hover text");
		// Edit it: the dialog shows the saved settings; switch to a line chart with labels.
		await page.eval("document.querySelector('#chartDock .chart-card-header button').click(); true");
		await page.until("$('chartDialog').open && $('chartDialogTitle').textContent === 'Edit chart' && !$('deleteChartButton').hidden", "the edit dialog");
		const dialog = await page.eval("({ title: $('chartTitle').value, type: $('chartType').value, legend: $('chartShowLegend').checked, labels: $('chartShowLabels').checked, categories: $('chartCategories').textContent, series: $('chartSeries').textContent, measures: [...$('chartMeasure').options].map((o) => o.textContent) })");
		assert(dialog.title === "Smoke chart" && dialog.type === "bar" && dialog.legend && !dialog.labels && dialog.categories === "Region" && dialog.series === "Status" && dialog.measures.join() === "Count of Rows", `the dialog shows the chart's settings: ${JSON.stringify(dialog)}`);
		await page.eval("$('chartType').value = 'kpi'; fire($('chartType'), 'change'); true");
		assert(await page.eval("$('chartShowLegend').disabled && $('chartShowLabels').disabled"), "a number tile has no legend or labels");
		// First a bar chart with labels and no legend, saved untitled.
		await page.eval("$('chartType').value = 'bar'; fire($('chartType'), 'change'); $('chartShowLabels').checked = true; $('chartShowLegend').checked = false; $('chartTitle').value = ''; $('chartForm').requestSubmit(); true");
		await page.until("!$('chartDialog').open && document.querySelectorAll('#chartDock .chart-data-label').length === 6 && document.querySelectorAll('#chartDock .chart-legend').length === 0", "a bar chart with data labels and no legend");
		await page.until("GridlineWorkbookStore.getItem('snowflake-spreadsheet:workbook-v2').then((text) => (text || '').includes('\"showLabels\":true') && (text || '').includes('\"name\":\"Pivot chart\"'))", "the edit to be saved with a fallback name");
		// Reopening shows what was saved, then switch to a line chart with the legend back.
		await page.eval("document.querySelector('#chartDock .chart-card-header button').click(); true");
		await page.until("$('chartDialog').open", "the dialog again");
		const reopened = await page.eval("({ type: $('chartType').value, legend: $('chartShowLegend').checked, labels: $('chartShowLabels').checked })");
		assert(reopened.type === "bar" && !reopened.legend && reopened.labels, `the dialog restores the saved settings: ${JSON.stringify(reopened)}`);
		await page.eval("$('chartType').value = 'line'; fire($('chartType'), 'change'); $('chartShowLegend').checked = true; $('chartForm').requestSubmit(); true");
		await page.until("!$('chartDialog').open && document.querySelectorAll('#chartDock path').length === 3 && document.querySelectorAll('#chartDock circle.chart-mark').length === 6 && document.querySelectorAll('#chartDock .chart-data-label').length === 6", "a line chart with data labels");
		assert(/Count of Rows by Region/.test(await page.eval("document.querySelector('#chartDock .chart-card-header strong').textContent")), "an untitled chart is named from its value and rows");
		assert(await page.eval("document.querySelectorAll('#chartDock .chart-card').length") === 1, "editing keeps one chart");
		assert(await page.eval("document.querySelectorAll('#chartDock circle.chart-mark title').length") === 6, "each point has hover text");
		await page.eval("document.querySelector('#chartDock .chart-card-header button').click(); true");
		await page.until("$('chartDialog').open", "the dialog for a line chart");
		assert(await page.eval("$('chartType').value") === "line", "the dialog restores a line chart");
		await page.eval("$('cancelChartButton').click(); true");
		await page.until("!$('chartDialog').open", "cancel to close the dialog");
		// Drill through from a point.
		const drill = async (trigger, label, charts) => {
			await page.eval(trigger + "; true");
			await page.until("$('sheetTabs').children.length === 3 && $('pivotBanner').hidden && dataRows().length > 0", `a detail worksheet (${label})`);
			const chips = await page.eval("$('filterChips').textContent");
			await page.eval("$('deleteSheetButton').click(); true");
			await page.until("$('deleteWorksheetDialog').open", "the delete confirmation");
			await page.eval("$('confirmDeleteWorksheetButton').click(); true");
			await page.until(`$('sheetTabs').children.length === 2 && !$('pivotBanner').hidden && document.querySelectorAll('#chartDock .chart-card').length === ${charts}`, "the charts and pivot to still be on the first worksheet");
			return chips;
		};
		const pointChips = await drill("document.querySelector('#chartDock circle.chart-mark').dispatchEvent(new MouseEvent('click', { bubbles: true }))", "a point", 1);
		assert(/Region/.test(pointChips) && /Status/.test(pointChips), `a point drills into its region and status: ${pointChips}`);
		// A second chart: a number tile showing the grand total.
		await page.eval("$('chartButton').click(); true");
		await page.until("$('chartDialog').open && $('chartDialogTitle').textContent === 'Create chart' && $('deleteChartButton').hidden && $('chartType').value === 'bar'", "the create dialog");
		await page.eval("$('chartType').value = 'kpi'; fire($('chartType'), 'change'); $('chartTitle').value = 'Total rows'; $('chartForm').requestSubmit(); true");
		await page.until("document.querySelectorAll('#chartDock .chart-card').length === 2 && document.querySelectorAll('#chartDock .chart-kpi').length === 1", "the number tile");
		const kpi = await page.eval("({ value: document.querySelector('#chartDock .chart-kpi strong').textContent, label: document.querySelector('#chartDock .chart-kpi span').textContent })");
		assert(kpi.value === "100,000" && kpi.label === "Count of Rows", `the tile shows the grand total: ${JSON.stringify(kpi)}`);
		// Charts sit side by side in a dock under the pivot, never on top of it.
		const layout = await page.eval("(() => { const cards = [...document.querySelectorAll('#chartDock .chart-card')].map((c) => c.getBoundingClientRect()); const dock = $('chartDock').getBoundingClientRect(); const grid = $('gridWrap').getBoundingClientRect(); return { dockVisible: !$('chartDock').hidden, firstRight: cards[0].right, secondLeft: cards[1].left, sameRow: Math.abs(cards[0].top - cards[1].top) < 1, gridBottom: grid.bottom, dockTop: dock.top }; })()");
		assert(layout.dockVisible && layout.sameRow && layout.secondLeft >= layout.firstRight, `charts sit side by side in the dock: ${JSON.stringify(layout)}`);
		assert(layout.gridBottom <= layout.dockTop + 1, `the dock sits below the pivot, not over it: ${JSON.stringify(layout)}`);
		// The dock collapses to its button, giving the pivot the room back, and expands again.
		const gridHeight = () => page.eval("Math.round($('gridWrap').getBoundingClientRect().height)");
		const heightWithDock = await gridHeight();
		await page.eval("$('chartDockToggle').click(); true");
		await page.until("$('chartDockToggle').getAttribute('aria-expanded') === 'false' && document.querySelectorAll('#chartDock .chart-card').length === 0 && /Charts \\(2\\)/.test($('chartDockToggle').textContent)", "the dock to collapse");
		assert(await gridHeight() > heightWithDock, "collapsing the dock gives the pivot more room");
		await page.eval("$('chartDockToggle').click(); true");
		await page.until("$('chartDockToggle').getAttribute('aria-expanded') === 'true' && document.querySelectorAll('#chartDock .chart-card').length === 2", "the dock to expand with both charts");
		assert(await gridHeight() === heightWithDock, "expanding the dock restores the layout");
		const tileChips = await drill("document.querySelector('#chartDock .chart-kpi').click()", "the number tile", 2);
		assert(tileChips.trim() === "", `the tile drills into every row: ${tileChips}`);
		// Resize a card's width with the pointer; cards are not dragged around.
		const pointer = (target, type, x, y) => `(() => { const el = ${target}; el.dispatchEvent(new PointerEvent(${JSON.stringify(type)}, { bubbles: true, button: 0, clientX: ${x}, clientY: ${y} })); return true; })()`;
		const geometry = (index = 1) => page.eval(`(() => { const card = document.querySelectorAll('#chartDock .chart-card')[${index}]; return { width: parseInt(card.style.width), height: parseInt(card.style.height) }; })()`);
		const before = await geometry();
		const header = "document.querySelectorAll('#chartDock .chart-card')[1].querySelector('header')";
		await page.eval(pointer(header, "pointerdown", 300, 300));
		await page.eval(pointer("window", "pointermove", 340, 320));
		await page.eval(pointer("window", "pointerup", 340, 320));
		assert(JSON.stringify(await geometry()) === JSON.stringify(before), "dragging a card's header does not move or resize it");
		const handle = "document.querySelectorAll('#chartDock .chart-card')[1].querySelector('.chart-resize-handle')";
		await page.eval(pointer(handle, "pointerdown", 500, 500));
		await page.eval(pointer("window", "pointermove", 540, 520));
		await page.eval(pointer("window", "pointerup", 540, 520));
		const size = await geometry();
		assert(size.width === before.width + 40 && size.height === before.height, `dragging the right edge changes only the width: ${JSON.stringify([before, size])}`);
		await page.eval(pointer("window", "pointermove", 999, 999)); // no effect once released
		assert((await geometry()).width === size.width, "a released card stops following the pointer");
		await page.eval(pointer(handle, "pointerdown", 500, 500));
		await page.eval(pointer("window", "pointermove", -9000, -9000));
		await page.eval(pointer("window", "pointerup", -9000, -9000));
		const small = await geometry();
		assert(small.width === 320, `a chart has a minimum width: ${JSON.stringify(small)}`);
		await page.until("GridlineWorkbookStore.getItem('snowflake-spreadsheet:workbook-v2').then((text) => (text || '').includes('\"width\":320'))", "the width to be saved");
		// Saving an edit keeps the width the chart was given.
		await page.eval("document.querySelectorAll('#chartDock .chart-card')[1].querySelector('.chart-card-header button').click(); true");
		await page.until("$('chartDialog').open", "the dialog for the tile");
		await page.eval("$('chartForm').requestSubmit(); true");
		await page.until("!$('chartDialog').open", "the tile edit to be saved");
		assert(JSON.stringify(await geometry()) === JSON.stringify(small), "an edit keeps the chart's width");
		// A right-button press on the handle does not resize.
		await page.eval(`document.querySelectorAll('#chartDock .chart-card')[1].querySelector('.chart-resize-handle').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2, clientX: 300, clientY: 300 })); true`);
		await page.eval(pointer("window", "pointermove", 400, 340));
		await page.eval(pointer("window", "pointerup", 400, 340));
		assert(JSON.stringify(await geometry()) === JSON.stringify(small), "a right-button press does not resize the chart");
		// Shrinking a plot redraws it at the new size.
		const plotWidth = () => page.eval("document.querySelector('#chartDock .chart-card svg').getAttribute('viewBox')");
		const plotBefore = await plotWidth();
		const firstHandle = "document.querySelectorAll('#chartDock .chart-card')[0].querySelector('.chart-resize-handle')";
		await page.eval(pointer(firstHandle, "pointerdown", 500, 500));
		await page.eval(pointer("window", "pointermove", -9000, -9000));
		await page.eval(pointer("window", "pointerup", -9000, -9000));
		assert(await plotWidth() !== plotBefore, "a resized chart is drawn again at its new size");
		// Delete both charts through their dialogs, the second one first.
		await page.eval("document.querySelectorAll('#chartDock .chart-card')[1].querySelector('.chart-card-header button').click(); true");
		await page.until("$('chartDialog').open", "the edit dialog for the second chart");
		await page.eval("$('deleteChartButton').click(); true");
		await page.until("!$('chartDialog').open && document.querySelectorAll('#chartDock .chart-card').length === 1 && /Chart deleted/.test($('toast').textContent)", "the second chart to be deleted with a notice");
		assert(await page.eval("document.querySelector('#chartDock .chart-kpi')") === null, "the number tile is the one removed");
		await page.eval("document.querySelector('#chartDock .chart-card-header button').click(); true");
		await page.until("$('chartDialog').open", "the edit dialog for the first chart");
		await page.eval("$('deleteChartButton').click(); true");
		await page.until("!$('chartDialog').open && document.querySelectorAll('#chartDock .chart-card').length === 0", "the last chart to be deleted");
		assert(!(await page.eval("$('chartButton').classList.contains('active')")), "the Chart button goes dark with no charts");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("edits a cell, then undoes and redoes the edit", async () => {
		const original = await page.eval("smokePick(1, 3); cellText(1, 3)");
		await page.eval(`(async () => {
			await wait(100);
			const bar = $('formulaValue'); bar.focus(); bar.value = 'Edited';
			bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true;
		})()`);
		await page.until("cellText(1, 3) === 'Edited'", "the edited value");
		await page.eval("smokePick(1, 3); pressKey('z', { ctrlKey: true }); true");
		await page.until(`cellText(1, 3) === ${JSON.stringify(original)}`, "undo to restore the value");
		await page.eval("pressKey('y', { ctrlKey: true }); true");
		await page.until("cellText(1, 3) === 'Edited'", "redo to reapply the edit");
	});

	await step("jumps to a cell with Go to and pastes a block of values", async () => {
		await page.eval("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', ctrlKey: true, bubbles: true, cancelable: true })); true");
		await page.until("$('goToDialog').open", "the Go to dialog");
		await page.eval("$('goToInput').value = 'C5'; $('goToForm').requestSubmit(); true");
		await page.until("($('cellReference').value ?? $('cellReference').textContent) === 'C5'", "the selection to move to C5");
		await page.eval(`(() => {
			const data = new DataTransfer(); data.setData('text/plain', 'A\\tB\\nC\\tD');
			cell(4, 2).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); return true;
		})()`);
		await page.until("$('pastePreviewDialog').open && $('pastePreviewSummary').textContent.includes('4 cells')", "the paste preview");
		await page.eval("$('confirmPastePreviewButton').click(); true");
		await page.until("cellText(4, 2) === 'A' && cellText(4, 3) === 'B' && cellText(5, 2) === 'C' && cellText(5, 3) === 'D'", "the pasted values");
	});

	await step("evaluates formulas, fills down, copies a range, and validates typed numbers", async () => {
		// Column F holds the numeric "Transactions" values; read what the demo
		// actually returned so the test does not hard-code generated data.
		const values = await page.eval("[0, 1, 2, 3].map((row) => Number(cellText(row, 5).replace(/,/g, '')))");
		const sum = (list) => list.reduce((total, value) => total + value, 0);
		const shown = (number) => number.toLocaleString("en-US");
		const enter = (row, column, input) => page.eval(`(async () => {
			smokePick(${row}, ${column}); await wait(100);
			const bar = $('formulaValue'); bar.focus(); bar.value = ${JSON.stringify(input)};
			bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true;
		})()`);

		// A range formula over loaded rows, then a relative reference.
		await enter(5, 5, "=SUM(F1:F3)");
		await page.until(`cellText(5, 5) === ${JSON.stringify(shown(sum(values.slice(0, 3))))}`, "SUM over a range of cells");
		await enter(9, 5, "=F2*2");
		await page.until(`cellText(9, 5) === ${JSON.stringify(shown(values[1] * 2))}`, "a formula that references another cell");

		// Fill down: select the formula cell and the two below it, then Ctrl+D.
		await page.eval("smokePick(5, 5); pressKey('ArrowDown', { shiftKey: true }); pressKey('ArrowDown', { shiftKey: true }); pressKey('d', { ctrlKey: true }); true");
		await page.until(`cellText(6, 5) === ${JSON.stringify(shown(sum(values.slice(1, 4))))}`, "the formula to shift by one row when filled down");

		// Copy a block: the clipboard text must be the selected cells, tab and CRLF separated.
		const copied = await page.eval(`(async () => {
			smokePick(0, 2); pressKey('ArrowRight', { shiftKey: true }); pressKey('ArrowDown', { shiftKey: true }); await wait(100);
			const data = new DataTransfer();
			cell(0, 2).dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
			return { text: data.getData('text/plain'), expected: [0, 1].map((row) => [2, 3].map((column) => cellText(row, column)).join('\\t')).join('\\r\\n') };
		})()`);
		assert(copied.text === copied.expected, `copied text ${JSON.stringify(copied.text)} should equal the selected cells ${JSON.stringify(copied.expected)}`);

		// Select all, then copy: the selection must span every loaded row and every column,
		// not just the part that fits on screen.
		const everything = await page.eval(`(async () => {
			smokePick(0, 0); pressKey('a', { ctrlKey: true }); await wait(150);
			const data = new DataTransfer();
			cell(0, 0).dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
			const lines = data.getData('text/plain').split('\\r\\n');
			return { rows: lines.length, columns: lines[0].split('\\t').length, summary: $('selectionSummary').textContent };
		})()`);
		assert(everything.rows >= 100 && everything.columns === 8, `select all should copy every loaded row and all 8 columns, got ${everything.rows} rows x ${everything.columns} columns (${everything.summary})`);

		// Typed values follow the column type: currency gains its format, bad numbers are refused.
		await enter(8, 4, "$1,234.5");
		await page.until("cellText(8, 4) === '$1,234.50'", "a typed dollar amount to be formatted as currency");
		await enter(8, 5, "not a number");
		await page.until("/numeric/i.test($('toast').textContent)", "a clear error for text typed into a number column");
		assert(await page.eval("cellText(8, 5) !== 'not a number'"), "invalid input must not be stored");
	});

	await step("formats a range, fills right and by dragging, and pastes formulas that shift", async () => {
		const enter = (row, column, input) => page.eval(`(async () => {
			smokePick(${row}, ${column}); await wait(100);
			const bar = $('formulaValue'); bar.focus(); bar.value = ${JSON.stringify(input)};
			bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true;
		})()`);
		const toolbar = () => page.eval("({ status: $('formattingStatus').textContent, format: $('cellNumberFormat').value })");

		// Format two cells as currency, add a decimal, right-align, then clear it all.
		await page.eval("smokePick(12, 5); pressKey('ArrowDown', { shiftKey: true }); true");
		await page.eval(`(() => { const select = $('cellNumberFormat'); select.value = 'currency'; select.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
		await page.until("/^\\$/.test(cellText(12, 5)) && /^\\$/.test(cellText(13, 5)) && /2 cells formatted/.test($('toast').textContent)", "both cells to show as currency");
		const decimals = (text) => (text.split(".")[1] || "").length;
		assert(decimals(await page.eval("cellText(12, 5)")) === 2, "currency shows two decimals");
		await page.eval("$('increaseDecimalsButton').click(); true");
		await page.until("/\\.\\d{3}$/.test(cellText(12, 5))", "a third decimal");
		await page.eval("document.querySelector('.alignment-button[data-alignment=right]').click(); true");
		await page.until("cell(12, 5).classList.contains('cell-align-right')", "right alignment");
		assert((await toolbar()).status.includes("Currency"), `the toolbar describes the format: ${(await toolbar()).status}`);
		await page.eval("$('clearFormattingButton').click(); true");
		await page.until("!/^\\$/.test(cellText(12, 5)) && !cell(12, 5).classList.contains('cell-align-right') && $('formattingStatus').textContent === 'Source defaults'", "the formatting to clear");

		// A format with nothing to change says so.
		await page.eval("$('clearFormattingButton').click(); true");
		await page.until("/already uses source defaults/.test($('toast').textContent)", "a notice that nothing changed");

		// Fill right copies a formula across, shifted by a column.
		await enter(14, 5, "=F1+1");
		await page.eval("smokePick(14, 5); pressKey('ArrowRight', { shiftKey: true }); pressKey('r', { ctrlKey: true }); true");
		await page.until(`/cells filled/.test($('toast').textContent) `, "the formula filled to the right");
		await page.eval("smokePick(14, 6); true");
		assert(await page.eval("$('formulaValue').value") === "=G1+1", `the filled formula shifts one column: ${await page.eval("$('formulaValue').value")}`);

		// Fill by dragging the corner handle down two rows.
		await enter(16, 5, "7");
		await page.eval(`(() => {
			smokePick(16, 5);
			const handle = document.querySelector('#dataGrid .fill-handle');
			handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
			const target = cell(18, 5); target.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }));
			return true;
		})()`);
		assert(await page.eval("document.querySelectorAll('#dataGrid .fill-preview').length") >= 2, "the drag previews the cells it will fill");
		assert(/Fill .* new cells/.test(await page.eval("$('selectionSummary').textContent")), "the summary describes the fill");
		await page.eval("document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); true");
		await page.until("cellText(17, 5) === '7' && cellText(18, 5) === '7' && document.querySelectorAll('#dataGrid .fill-preview').length === 0", "the dragged fill to copy the value");

		// Fill down needs two rows.
		await page.eval("smokePick(16, 5); pressKey('d', { ctrlKey: true }); true");
		await page.until("/at least two rows/.test($('toast').textContent)", "a hint to select two rows");

		// A rich paste shifts the formulas it carries.
		await page.eval(`(() => {
			const data = new DataTransfer();
			data.setData('text/plain', '1');
			data.setData('application/x-gridline-range+json', JSON.stringify({ version: 1, startGlobalRow: 2, startColumn: 5, matrix: [[{ formula: '=F1+1' }]] }));
			smokePick(20, 5);
			cell(20, 5).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); return true;
		})()`);
		await page.until("/cells pasted/.test($('toast').textContent)", "the paste to land");
		await page.eval("smokePick(20, 5); true");
		assert(await page.eval("$('formulaValue').value") === "=F20+1", `the pasted formula moves with the paste: ${await page.eval("$('formulaValue').value")}`);
		// Leave the grid where later steps expect it.
		await page.eval("$('gridWrap').scrollTop = 0; true");
		await page.until("cellText(1, 3) === 'Edited'", "the grid to be back at the top");
	});

	await step("manages worksheets: add, rename, switch, delete", async () => {
		await page.eval("$('addSheetButton').click(); true");
		await page.until("!$('sourceSetup').hidden", "the new worksheet's source picker");
		// With no table chosen nothing pretends there is one: no made-up name, no
		// empty tiles, and no figures left over from the previous worksheet.
		const empty = JSON.parse(await page.eval("JSON.stringify({ title: $('connectedTableName').value, placeholder: $('connectedTableName').placeholder, strip: $('datasetMetrics').hidden, rows: $('visibleRows').textContent, summary: $('selectionSummary').textContent })"));
		assert(empty.title === "" && empty.placeholder === "No table chosen" && empty.strip && empty.rows === "" && empty.summary === "", `an empty worksheet shows no placeholders: ${JSON.stringify(empty)}`);
		// The button stays disabled until the table's columns have loaded.
		await page.until("!$('openWorksheetButton').disabled && document.querySelectorAll('#sourceColumnList input').length > 0", "the picker to finish loading columns");
		await page.eval("$('openWorksheetButton').click(); true");
		await page.until("$('sourceSetup').hidden && dataRows().length > 5 && $('sheetTabs').children.length === 2", "the second worksheet");
		await page.eval("$('renameSheetButton').click(); true");
		await page.eval("$('sheetNameInput').value = 'Renamed'; $('sheetNameInput').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); true");
		await page.until("[...$('sheetTabs').children].some((tab) => tab.textContent.includes('Renamed'))", "the rename");
		await page.eval("[...$('sheetTabs').querySelectorAll('button')].find((b) => b.textContent.includes('Worksheet 1')).click(); true");
		await page.until("cellText(1, 3) === 'Edited'", "worksheet 1 to keep its edit");
		await page.eval("[...$('sheetTabs').querySelectorAll('button')].find((b) => b.textContent.includes('Renamed')).click(); true");
		await page.until("dataRows().length > 5 && cellText(1, 3) !== 'Edited'", "the renamed worksheet to show its own data");
		await page.eval("$('deleteSheetButton').click(); true");
		await page.until("$('deleteWorksheetDialog').open", "the delete confirmation");
		await page.eval("$('confirmDeleteWorksheetButton').click(); true");
		await page.until("$('sheetTabs').children.length === 1", "the worksheet to be deleted");
	});

	await step("keeps each worksheet's own filter, sort, and page size when switching", async () => {
		const tab = (name) => `[...$('sheetTabs').querySelectorAll('button')].find((b) => b.textContent.includes(${JSON.stringify(name)}))`;
		const netSalesColumn = "[...document.querySelectorAll('#gridBody td[data-column-key=net_sales]')].filter((td) => td.textContent.trim()).map((td) => Number(td.textContent.replace(/[^0-9.]/g, '')))";

		// Worksheet 1: filter to Central and sort net sales descending.
		await page.eval(`(async () => {
			$('filterButton').click(); await wait(200);
			$('filterColumn').value = 'region'; fire($('filterColumn'), 'change'); await wait(200);
			$('filterOperator').value = 'equals'; fire($('filterOperator'), 'change');
			$('filterValue').value = 'Central'; fire($('filterValue'), 'input');
			$('applyFilterButton').click(); await wait(200); $('closeFilterButton').click(); return true;
		})()`);
		await page.until("dataRows().length > 3 && dataRows().every((tr) => tr.querySelector('td[data-column-key=region]').textContent === 'Central')", "worksheet 1 filtered to Central");
		await page.eval("sortLabel('Net sales').click(); true");
		await page.until("/Net sales ↑/.test(sortLabel('Net sales')?.textContent || '')", "ascending sort");
		await page.eval("sortLabel('Net sales').click(); true");
		await page.until(`(() => { const v = ${netSalesColumn}; return v.length > 3 && v[0] > v[1] && v[1] > v[2]; })()`, "descending net sales on worksheet 1");

		// A new worksheet starts clean, with its own page size.
		await page.eval("$('addSheetButton').click(); true");
		await page.until("!$('sourceSetup').hidden && !$('openWorksheetButton').disabled && document.querySelectorAll('#sourceColumnList input').length > 0 && $('filterChips').hidden && $('filterChips').textContent.trim() === ''", "the new worksheet's picker, without the previous worksheet's filter chips");
		await page.eval("$('openWorksheetButton').click(); true");
		// The previous worksheet's rows stay on screen until the new worksheet's first
		// page arrives, so wait for the settled state.
		await page.until("$('sourceSetup').hidden && dataRows().length > 5 && $('filterChips').textContent.trim() === '' && cellText(0, 0) === 'ORD-0000000001' && !/[\u2191\u2193]/.test([...document.querySelectorAll('#gridHead th .column-label')].map((l) => l.textContent).join(''))", "worksheet 2 to load with its own clean view (no filter, default order, no sort arrow)");
		await page.eval("$('pageSize').value = '100'; fire($('pageSize'), 'change'); true");
		await page.until("$('pageSize').value === '100' && /Page 1/.test($('visibleRows').textContent)", "worksheet 2 at 100 rows per page");

		// Back to worksheet 1: its filter, sort, and page size are intact.
		await page.eval(`${tab("Worksheet 1")}.click(); true`);
		await page.until(`$('filterChips').textContent.includes('Central') && $('pageSize').value === '250' && (() => { const v = ${netSalesColumn}; return v.length > 3 && v[0] > v[1]; })() && dataRows().every((tr) => tr.querySelector('td[data-column-key=region]').textContent === 'Central')`, "worksheet 1 to come back exactly as it was");
		assert(/Net sales ↓/.test(await page.eval("sortLabel('Net sales').textContent")), "worksheet 1 should still show its sort arrow");

		// And worksheet 2 kept its own.
		await page.eval(`${tab("Worksheet 2")}.click(); true`);
		await page.until("$('filterChips').textContent.trim() === '' && $('pageSize').value === '100' && dataRows().length > 5", "worksheet 2 to come back exactly as it was");

		// A reload keeps only what is saved with the workbook. Each worksheet must come back
		// with its own view, which proves the view is saved, not just remembered in memory.
		await page.reload();
		await page.eval(helpers);
		await page.until("dataRows().length > 5 && $('sheetTabs').children.length === 2 && $('filterChips').textContent.trim() === '' && $('pageSize').value === '100'", "worksheet 2 to reload with its own view");
		await page.eval(`${tab("Worksheet 1")}.click(); true`);
		await page.until(`$('filterChips').textContent.includes('Central') && $('pageSize').value === '250' && /Net sales \u2193/.test(sortLabel('Net sales')?.textContent || '') && dataRows().length > 3 && dataRows().every((tr) => tr.querySelector('td[data-column-key=region]').textContent === 'Central')`, "worksheet 1 to reload with its filter, sort, and page size");
		await page.eval(`${tab("Worksheet 2")}.click(); true`);
		await page.until("$('filterChips').textContent.trim() === '' && $('pageSize').value === '100' && dataRows().length > 5", "worksheet 2 to be active again");

		// Clean up: delete worksheet 2, then return worksheet 1 to the default view.
		await page.eval("$('deleteSheetButton').click(); true");
		await page.until("$('deleteWorksheetDialog').open", "the delete confirmation");
		await page.eval("$('confirmDeleteWorksheetButton').click(); true");
		await page.until("$('sheetTabs').children.length === 1 && $('filterChips').textContent.includes('Central')", "worksheet 1 to be active again");
		await page.eval("$('clearAllFiltersButton').click(); true");
		await page.until("$('filterChips').textContent.trim() === ''", "the filter to clear");
		await page.eval("sortLabel('Order ID').click(); true");
		await page.until("cellText(0, 0) === 'ORD-0000000001' && cellText(1, 0) === 'ORD-0000000002' && cellText(1, 3) === 'Edited'", "the default view, with its edit, to return");
	});

	await step("numbers, renames, and deletes worksheets by the rules", async () => {
		const names = () => page.eval("[...$('sheetTabs').children].map((tab) => tab.textContent.trim())");
		const activeName = () => page.eval("[...$('sheetTabs').children].find((tab) => tab.classList.contains('active'))?.textContent.trim()");
		const addSheet = async (expectedCount) => {
			await page.eval("$('addSheetButton').click(); true");
			await page.until(`$('sheetTabs').children.length === ${expectedCount}`, `${expectedCount} worksheets`);
		};
		const rename = async (value, key = "Enter") => {
			await page.eval(`$('renameSheetButton').click(); $('sheetNameInput').value = ${JSON.stringify(value)}; $('sheetNameInput').dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true })); true`);
		};

		assert(await page.eval("$('deleteSheetButton').disabled"), "the only worksheet must not be deletable");
		assert(/at least one worksheet/.test(await page.eval("$('deleteSheetButton').title")), "the delete button should say why it is disabled");

		// New worksheets are numbered after the highest existing number.
		await addSheet(2);
		await addSheet(3);
		assert(JSON.stringify(await names()) === JSON.stringify(["Worksheet 1", "Worksheet 2", "Worksheet 3"]), `numbering: ${await names()}`);

		// Rename trims, ignores blanks, and Escape cancels. Worksheet 3 is active.
		await rename("  Spaced out  ");
		await page.until("[...$('sheetTabs').children].some((tab) => tab.textContent.trim() === 'Spaced out')", "the trimmed name");
		await rename("   ");
		assert((await activeName()) === "Spaced out", `a blank name must be ignored, got ${await activeName()}`);
		await rename("Discarded", "Escape");
		assert((await activeName()) === "Spaced out", `Escape must cancel the rename, got ${await activeName()}`);
		assert(await page.eval("$('sheetNameInput').hidden && !$('renameSheetButton').hidden"), "the rename box must close");

		// The next number skips renamed sheets: names are [Worksheet 1, Worksheet 2, Spaced out].
		await addSheet(4);
		assert((await activeName()) === "Worksheet 3", `after renaming Worksheet 3 the number is reused, got ${await activeName()}`);

		// Cancelling the delete dialog keeps the sheet; confirming removes it and activates a neighbor.
		await page.eval("$('deleteSheetButton').click(); true");
		await page.until("$('deleteWorksheetDialog').open && $('deleteWorksheetName').textContent === 'Worksheet 3'", "the delete confirmation for the active sheet");
		await page.eval("$('cancelDeleteWorksheetButton').click(); true");
		await page.until("!$('deleteWorksheetDialog').open", "the dialog to close");
		assert((await names()).length === 4, "cancelling must not delete");
		await page.eval("$('deleteSheetButton').click(); true");
		await page.until("$('deleteWorksheetDialog').open", "the delete confirmation");
		await page.eval("$('confirmDeleteWorksheetButton').click(); true");
		await page.until("$('sheetTabs').children.length === 3", "three worksheets after the delete");
		assert((await activeName()) === "Spaced out", `deleting the last sheet should activate the one before it, got ${await activeName()}`);
		assert(/Deleted Worksheet 3/.test(await page.eval("$('toast').textContent")), "the delete should be announced");

		// Delete the rest, leaving worksheet 1 (which has the data the later steps need).
		for (const expected of [2, 1]) {
			await page.eval("$('deleteSheetButton').click(); true");
			await page.until("$('deleteWorksheetDialog').open", "the delete confirmation");
			await page.eval("$('confirmDeleteWorksheetButton').click(); true");
			await page.until(`$('sheetTabs').children.length === ${expected}`, `${expected} worksheets`);
		}
		assert(JSON.stringify(await names()) === JSON.stringify(["Worksheet 1"]), `only worksheet 1 should remain: ${await names()}`);
		await page.until("dataRows().length > 5 && cellText(1, 3) === 'Edited'", "worksheet 1 to be showing its data again");
	});

	await step("chooses a table and columns in the source picker, and the layout survives a reload", async () => {
		const headers = "[...document.querySelectorAll('#gridHead th.sortable .column-label')].map((label) => label.textContent.replace(/[\\u2191\\u2193]/g, '').trim())";
		const option = (name) => `[...document.querySelectorAll('#sourceColumnList .source-column-option')].find((label) => label.querySelector('strong').textContent === ${JSON.stringify(name)})`;

		await page.eval("$('addSheetButton').click(); true");
		await page.until("!$('sourceSetup').hidden && !$('openWorksheetButton').disabled && document.querySelectorAll('#sourceColumnList input').length === 8", "the picker with all 8 columns");

		// What the picker offers.
		assert(await page.eval("$('sourceDatabase').value === 'DEMO' && $('sourceSchema').value === 'PUBLIC'"), "the demo database and schema should be selected");
		assert(await page.eval("$('sourceTableSelect').selectedOptions[0].textContent === 'RESTAURANT_PERFORMANCE · TABLE'"), "the table option should name the table and its type");
		assert(await page.eval("$('sourceColumnsSummary').textContent === '8 of 8 selected' && $('toggleSourceColumns').textContent === 'Clear all'"), "every column starts selected");
		assert(await page.eval("$('sourceSetupStatus').textContent === 'Ready to query Snowflake'"), "the status should say it is ready");

		// Clear all / Select all, and the Open button's dependence on a selection.
		await page.eval("$('toggleSourceColumns').click(); true");
		await page.until("$('sourceColumnsSummary').textContent === '0 of 8 selected' && $('openWorksheetButton').disabled && $('toggleSourceColumns').textContent === 'Select all'", "no columns selected, and Open disabled");
		await page.eval("$('toggleSourceColumns').click(); true");
		await page.until("$('sourceColumnsSummary').textContent === '8 of 8 selected' && !$('openWorksheetButton').disabled", "all columns selected again");

		// Searching narrows the list without changing the selection.
		await page.eval("$('sourceColumnSearch').value = 'zzz'; fire($('sourceColumnSearch'), 'input'); true");
		await page.until("document.querySelector('#sourceColumnList .source-column-empty')?.textContent === 'No matching columns'", "the empty-search message");
		await page.eval("$('sourceColumnSearch').value = 'region'; fire($('sourceColumnSearch'), 'input'); true");
		await page.until("document.querySelectorAll('#sourceColumnList .source-column-option').length === 1 && $('sourceColumnsSummary').textContent === '8 of 8 selected'", "only the Region column listed, with the selection unchanged");
		await page.eval("$('sourceColumnSearch').value = ''; fire($('sourceColumnSearch'), 'input'); true");
		await page.until("document.querySelectorAll('#sourceColumnList .source-column-option').length === 8", "all columns listed again");

		// Deselect two columns, open the worksheet, and check the layout it builds.
		await page.eval(`${option("Restaurant")}.querySelector('input').click(); ${option("Labor %")}.querySelector('input').click(); true`);
		await page.until("$('sourceColumnsSummary').textContent === '6 of 8 selected'", "six columns selected");
		await page.eval("$('openWorksheetButton').click(); true");
		// The previous worksheet's grid stays on screen until the new one loads, so wait for the new layout.
		const expected = ["Order ID", "Business date", "Region", "Net sales", "Transactions", "Status"];
		await page.until(`$('sourceSetup').hidden && dataRows().length > 5 && JSON.stringify(${headers}) === ${JSON.stringify(JSON.stringify(expected))}`, "only the six selected columns, in order");
		assert((await page.eval("$('connectedTableName').value")) === "RESTAURANT_PERFORMANCE", `the connected table should be named after the source table, got ${JSON.stringify(await page.eval("$('connectedTableName').value"))}`);

		// The columns left out are hidden, not lost: the Columns panel lists all eight, two unchecked.
		await page.eval("$('columnsButton').click(); true");
		await page.until("!$('columnsPanel').hidden && document.querySelectorAll('#columnList .column-list-item').length === 8", "the columns panel");
		const unchecked = await page.eval("[...document.querySelectorAll('#columnList .column-list-item')].filter((item) => !item.querySelector('input[type=checkbox]').checked).map((item) => item.dataset.columnKey)");
		assert(JSON.stringify(unchecked) === JSON.stringify(["restaurant", "labor_pct"]), `the two deselected columns should be hidden, got ${unchecked}`);
		await page.eval("$('closeColumnsButton').click(); true");

		// A reload keeps the table and the layout.
		await page.reload();
		await page.eval(helpers);
		await page.until(`dataRows().length > 5 && JSON.stringify(${headers}) === ${JSON.stringify(JSON.stringify(expected))}`, "the column layout to survive a reload");

		// Clean up: delete this worksheet, leaving worksheet 1.
		await page.eval("$('deleteSheetButton').click(); true");
		await page.until("$('deleteWorksheetDialog').open", "the delete confirmation");
		await page.eval("$('confirmDeleteWorksheetButton').click(); true");
		await page.until("$('sheetTabs').children.length === 1 && dataRows().length > 5 && cellText(1, 3) === 'Edited'", "worksheet 1 with its data");
	});

	await step("saves the workbook to a file, then opens a file in its place", async () => {
		const saved = await page.eval(`(async () => {
			const blobs = []; const names = [];
			const originalCreate = URL.createObjectURL; const originalClick = HTMLAnchorElement.prototype.click;
			URL.createObjectURL = (blob) => { blobs.push(blob); return 'blob:smoke'; };
			HTMLAnchorElement.prototype.click = function () { names.push(this.download); };
			try { fileMenu('#saveWorkbookButton'); await wait(250); } finally { URL.createObjectURL = originalCreate; HTMLAnchorElement.prototype.click = originalClick; }
			return { name: names[0], text: blobs[0] ? await blobs[0].text() : null };
		})()`);
		assert(/\.gridline$/.test(saved.name || ""), `a .gridline file is offered: ${saved.name}`);
		const file = JSON.parse(saved.text);
		assert(file.format === "gridline-workbook" && file.workbook.worksheets.length >= 1, "the file holds the workbook");
		assert(saved.text.includes("Edited") && saved.text.includes("RESTAURANT_PERFORMANCE"), "the file holds the edited cells and the source");
		assert(!/password|privateKey|token/i.test(saved.text), "the file holds no credentials");
		const openFile = async (text) => {
			await page.eval(`(() => { window.__beforeOpen = true; window.confirm = () => true; const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(text)}], 'plan.gridline')); $('openWorkbookInput').files = dt.files; fire($('openWorkbookInput'), 'change'); return true; })()`);
			await page.until("window.__beforeOpen === undefined && document.readyState === 'complete' && !!window.GridlineApi", "the page to reload with the opened workbook");
			await page.eval(helpers);
			await page.until("dataRows().length > 5", "rows from the opened workbook");
		};
		// A renamed copy replaces the workbook, and keeps the edits.
		file.workbook.worksheets[0].name = "From file";
		await openFile(JSON.stringify(file));
		await page.until("document.getElementById('sheetTabs').textContent.includes('From file') && cellText(1, 3) === 'Edited'", "the opened workbook's name and edits");
		// A file that is not a workbook is refused and nothing changes.
		await page.eval("(() => { window.__beforeOpen = true; window.confirm = () => true; const dt = new DataTransfer(); dt.items.add(new File(['not a workbook'], 'bad.gridline')); $('openWorkbookInput').files = dt.files; fire($('openWorkbookInput'), 'change'); return true; })()");
		await page.until("$('toast').textContent.includes('not a Gridline workbook')", "the refusal");
		assert(await page.eval("window.__beforeOpen === true && document.getElementById('sheetTabs').textContent.includes('From file')"), "a refused file leaves the workbook in place");
		// Put the original back.
		file.workbook.worksheets[0].name = JSON.parse(saved.text).workbook.worksheets[0].name;
		await openFile(JSON.stringify(file));
		await page.until("!document.getElementById('sheetTabs').textContent.includes('From file')", "the original name to return");
	});

	await step("keeps recent files and autosaves to the file chosen in the desktop window", async () => {
		const browserOnly = await page.eval("JSON.stringify({ recent: $('recentSection').hidden, reveal: $('showInFolderButton').hidden, status: $('autosaveState').hidden })");
		assert(browserOnly === JSON.stringify({ recent: true, reveal: true, status: true }), `the desktop-only file items are hidden in a browser: ${browserOnly}`);
		const result = await page.eval(`(async () => {
			const writes = [];
			window.go = { desktop: { DesktopFiles: {
				CurrentWorkbook: async () => ({ name: 'plan.gridline', path: 'C:/plans/plan.gridline' }),
				RecentWorkbooks: async () => [{ name: 'plan.gridline', path: 'C:/plans/plan.gridline' }, { name: 'older.gridline', path: 'C:/plans/older.gridline' }],
				AutosaveWorkbook: async (text) => { writes.push(text); return 'C:/plans/plan.gridline'; },
				ShowWorkbookInFolder: async () => { window.__revealed = true; },
				StartNewWorkbook: async () => { window.__unbound = true; },
			} } };
			const autosave = await import('/app/workbook-autosave.js');
			await autosave.registerAutosave(async () => true, () => {});
			const shown = { status: $('autosaveState').textContent, savedHidden: $('savedState').hidden };
			$('fileMenuButton').click();
			await wait(200);
			shown.open = $('fileMenu').open;
			shown.recent = [...document.querySelectorAll('#recentList .recent-item')].map((item) => item.textContent);
			shown.reveal = $('showInFolderButton').offsetParent !== null;
			fileMenu('#saveWorkbookButton');
			await wait(300);
			shown.closedAfterChoice = !$('fileMenu').open;
			shown.writes = writes.length;
			shown.hasWorkbook = writes[0]?.includes('RESTAURANT_PERFORMANCE') === true;
			// Ctrl+S saves the same way, from anywhere in the page.
			document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
			await wait(300);
			shown.shortcutWrites = writes.length;
			fileMenu('#showInFolderButton');
			await wait(100);
			shown.revealed = window.__revealed === true;
			// Declining a new workbook changes nothing and keeps the file.
			window.confirm = () => false;
			fileMenu('#newWorkbookButton');
			await wait(200);
			shown.keptFile = window.__unbound !== true && $('autosaveState').textContent === 'Autosaving to plan.gridline';
			return JSON.stringify(shown);
		})()`);
		const shown = JSON.parse(result);
		assert(shown.status === "Autosaving to plan.gridline" && shown.open && shown.reveal, `the desktop file items appear: ${result}`);
		assert(shown.savedHidden, "with a file chosen, the autosave status replaces the saved label");
		assert(shown.recent.join() === "plan.gridline,older.gridline", `the recent list: ${result}`);
		assert(shown.closedAfterChoice, "choosing an item closes the menu");
		assert(shown.writes === 1 && shown.hasWorkbook, "Save writes straight to the chosen file");
		assert(shown.shortcutWrites === 2, `Ctrl+S saves too: ${result}`);
		assert(shown.revealed, "Show in folder reaches the window");
		assert(shown.keptFile, `declining New keeps the workbook and its file: ${result}`);
		await page.eval("(async () => { delete window.go; $('recentSection').hidden = true; $('showInFolderButton').hidden = true; $('autosaveState').hidden = true; const autosave = await import('/app/workbook-autosave.js'); autosave.noteBoundFile(''); return true; })()");
	});

	await step("keeps workbooks larger than local storage allows", async () => {
		const result = await page.eval(`(async () => {
			const store = window.GridlineWorkbookStore;
			const large = "x".repeat(12 * 1024 * 1024);
			await store.setItem("smoke:large", large);
			const back = await store.getItem("smoke:large");
			await store.removeItem("smoke:large");
			return JSON.stringify({ indexed: await store.usesIndexedDB(), length: back?.length || 0 });
		})()`);
		const { indexed, length } = JSON.parse(result);
		assert(indexed, "the browser store is IndexedDB");
		assert(length === 12 * 1024 * 1024, `a 12 MB workbook is stored and read back: ${length}`);
	});

	await step("restores the workbook after a reload", async () => {
		const sources = await page.eval(`(async () => {
			const saved = JSON.parse((await GridlineWorkbookStore.getItem("snowflake-spreadsheet:workbook-v2")) || "null");
			return JSON.stringify((saved?.worksheets || []).flatMap((sheet) => (sheet.objects || []).filter((object) => object.type === "connectedTable").map((object) => object.source || "")));
		})()`);
		assert(!JSON.parse(sources).includes(""), `a saved worksheet lost its source before the reload: ${sources}`);
		await page.reload();
		await page.eval(helpers);
		await page.until("dataRows().length > 5", "rows after reload");
		await page.until("cellText(1, 3) === 'Edited' && cellText(4, 2) === 'A'", "edits and pasted values to persist");
		await page.until("document.querySelectorAll('#chartDock .chart-card').length === 1 || document.querySelectorAll('#chartDock .chart-card').length === 0", "the chart layer");
	});

	await step("opens the connection dialog and switches sign-in methods", async () => {
		await page.eval("$('connectionButton').click(); true");
		await page.until("$('connectionDialog').open", "the connection dialog");
		await page.eval("$('conn_authMethod').value = 'pat'; fire($('conn_authMethod'), 'change'); true");
		await page.until("!document.querySelector('[data-auth=pat]').hidden && document.querySelector('[data-auth=password]').hidden", "the token field to appear");
		const status = await page.eval("$('connectionStatus').textContent");
		assert(/demo/i.test(status), `the dialog should say the demo data is showing, got: ${status}`);
		await page.eval("$('connectionCancel').click(); true");
	});

	await step("ran without console errors, exceptions, or failed requests", async () => {
		assert(page.problems.length === 0, "problems seen while running:\n" + page.problems.join("\n"));
	});
}

// ------------------------------------------------------------------------ main

async function main() {
	const browser = findBrowser();
	if (!browser) {
		const message = "no Chrome or Edge found (use --browser PATH to point at one)";
		if (flag("--require")) { console.error("smoke test: " + message); process.exit(1); }
		console.log("smoke test skipped: " + message);
		return;
	}

	const temp = fs.mkdtempSync(path.join(os.tmpdir(), "gridline-smoke-"));
	const children = [];
	let page;
	const cleanup = () => {
		page?.close();
		for (const child of children) { try { child.kill(); } catch { /* gone */ } }
		setTimeout(() => { try { fs.rmSync(temp, { recursive: true, force: true }); } catch { /* browser still releasing files */ } }, 500).unref();
	};
	process.on("SIGINT", () => { cleanup(); process.exit(130); });

	try {
		const binary = option("--bin") || buildBinary(temp);
		const appPort = await freePort();
		const debugPort = await freePort();
		const server = spawn(binary, [], {
			env: {
				...process.env,
				GRIDLINE_LISTEN_ADDR: `127.0.0.1:${appPort}`,
				GRIDLINE_OPEN_BROWSER: "false",
				APP_DATA_MODE: "demo",
				// Keep saved connections out of the developer's real profile.
				APPDATA: temp, XDG_CONFIG_HOME: temp, HOME: temp,
			},
			stdio: "ignore",
		});
		children.push(server);
		const baseUrl = `http://127.0.0.1:${appPort}`;
		await waitForHttp(baseUrl + "/api/v1/health");

		const browserArgs = [
			`--remote-debugging-port=${debugPort}`, `--user-data-dir=${path.join(temp, "profile")}`,
			"--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-gpu",
			"--window-size=1440,900", "about:blank",
		];
		if (!flag("--headed")) browserArgs.unshift("--headless=new");
		// Hosted CI runners restrict user namespaces and ship a tiny /dev/shm, which
		// stops Chrome starting with its sandbox. The page under test is our own app.
		if (process.env.CI) browserArgs.unshift("--no-sandbox", "--disable-dev-shm-usage");
		const browserProcess = spawn(browser, browserArgs, { stdio: ["ignore", "ignore", "pipe"] });
		children.push(browserProcess);
		let browserErrors = "";
		const browserState = { exited: false, exitCode: null, stderr: () => browserErrors.split("\n").slice(-15).join("\n") };
		browserProcess.stderr.on("data", (chunk) => { browserErrors = (browserErrors + chunk).slice(-8000); });
		browserProcess.on("exit", (code) => { browserState.exited = true; browserState.exitCode = code; });

		console.log(`smoke test: ${path.basename(browser)} against ${baseUrl}`);
		page = await Page.connect(debugPort, browserState);
		activePage = page;
		await runFlows(page, baseUrl);
	} catch (error) {
		console.error("smoke test could not run: " + (error.stack || error));
		cleanup();
		process.exit(2);
	}

	cleanup();
	const failed = results.filter((result) => !result.ok);
	console.log(`\n${results.length - failed.length} of ${results.length} steps passed`);
	process.exit(failed.length ? 1 : 0);
}

// The browser driver is shared with scripts/screenshots.mjs, which imports this
// file; the smoke test runs only when this file is the one started.
export { Page, buildBinary, findBrowser, freePort, helpers, sleep, waitForHttp };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
