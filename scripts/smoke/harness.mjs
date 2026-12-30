// Browser smoke test harness: builds the app, starts it on the demo data, and
// drives a headless Chrome or Edge over the DevTools Protocol. Each feature file
// in this folder runs a group of steps from a known starting state; see
// scripts/smoke.mjs for the runner and its options.
//
// No dependencies: it speaks the Chrome DevTools Protocol over Node's built-in
// WebSocket. It checks behavior a user would notice rather than implementation
// details.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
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

// A new one each run; the server is given it and the browser opens with it.
export const accessToken = randomBytes(24).toString("hex");
// entryUrl is the link that lets a browser with no cookie yet into the server.
export const entryUrl = (baseUrl) => `${baseUrl}/?token=${accessToken}`;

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
			// On Windows the browser's launcher can hand over to a browser already
			// starting and exit cleanly, so only a failed exit ends the wait.
			if (browserState.exited && browserState.exitCode !== 0) throw new Error(`the browser exited before it could be driven (code ${browserState.exitCode})\n${browserState.stderr()}`);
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

	// press sends a real key press through the browser, so the browser's own
	// behaviour (Tab order, Enter on a button, Escape closing a dialog) applies,
	// unlike the synthetic events of pressKey in the page.
	async press(key, { shift = false, ctrl = false, alt = false } = {}) {
		const keys = {
			Tab: [9, "Tab", ""], Enter: [13, "Enter", "\r"], Escape: [27, "Escape", ""], " ": [32, "Space", " "],
			ArrowLeft: [37, "ArrowLeft", ""], ArrowUp: [38, "ArrowUp", ""], ArrowRight: [39, "ArrowRight", ""], ArrowDown: [40, "ArrowDown", ""],
			Home: [36, "Home", ""], End: [35, "End", ""], F2: [113, "F2", ""], Delete: [46, "Delete", ""], Backspace: [8, "Backspace", ""], F5: [116, "F5", ""], F6: [117, "F6", ""], "/": [191, "Slash", "/"],
		};
		const [code, name, text] = keys[key] || [key.toUpperCase().charCodeAt(0), `Key${key.toUpperCase()}`, key];
		const modifiers = (alt ? 1 : 0) | (ctrl ? 2 : 0) | (shift ? 8 : 0);
		const base = { modifiers, key, code: name, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
		await this.send("Input.dispatchKeyEvent", { type: text && !ctrl && !alt ? "keyDown" : "rawKeyDown", ...base, text: ctrl || alt ? "" : text });
		await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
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

	// The workbook is written in the background: a reload before that is done,
	// likely on a slow machine, would come back without the last change.
	async reload() {
		await this.eval("import('/app/workbook-persistence.js').then((saved) => saved.workbookWritten()).then(() => true, () => false)");
		await this.send("Page.reload");
		await sleep(200);
		await this.until("document.readyState === 'complete' && !!window.GridlineApi", "the page to reload");
	}

	// close shuts the browser, which may not be the process the harness
	// started (see connect), and then the connection to it.
	close() {
		try { this.socket.send(JSON.stringify({ id: ++this.nextId, method: "Browser.close" })); } catch { /* already closed */ }
		try { this.socket.close(); } catch { /* already closed */ }
	}
}

// --------------------------------------------------------------------- the app

// Small helpers evaluated inside the page.
const helpers = `
	window.$ = (id) => document.getElementById(id);
	window.wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
	window.cell = (row, column) => document.querySelector('#gridBody td[data-row="' + row + '"][data-column="' + column + '"]');
	window.cellText = (row, column) => window.cell(row, column)?.textContent ?? null;
	// The grid keeps empty filler rows for virtual scrolling; these are the real ones.
	window.isOff = (element) => Boolean(element && (element.disabled || element.getAttribute('aria-disabled') === 'true'));
	window.dataRows = () => [...document.querySelectorAll('#gridBody tr')].filter((tr) => tr.querySelector('td[data-column="0"]')?.textContent.trim());
	window.sortLabel = (name) => [...document.querySelectorAll('#gridHead th.sortable .column-label')].find((label) => label.textContent.includes(name));
	// sortColumn sorts by a column through its ⌁ panel: ascending, or descending
	// when it already leads ascending, and closes the panel again.
	window.sortColumn = (name) => {
		const label = window.sortLabel(name);
		const ascending = / ↑1?$/.test(label.textContent);
		label.closest('th').querySelector('.column-filter-button').click();
		$(ascending ? 'sortDescendingButton' : 'sortAscendingButton').click();
		$('closeFilterButton').click();
		return true;
	};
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

// pivotUi builds page scripts shared by the pivot and chart steps.
const pivotUi = {
	field: (name, button) => `(() => { const f = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === ${JSON.stringify(name)}); [...f.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(button)}).click(); return true; })()`,
	axis: (id) => `[...$(${JSON.stringify(id)}).querySelectorAll('.pivot-axis-field span')].map((s) => s.textContent)`,
	measures: `(async () => { const out = []; const count = $('pivotMeasures').querySelectorAll('.pivot-measure').length; for (let i = 0; i < count; i += 1) { $('pivotMeasures').querySelectorAll('.pivot-measure-settings')[i].click(); await wait(20); out.push({ fn: $('pivotValueFunction').value, column: $('pivotValueColumn').value, format: $('pivotValueFormat').value, decimals: $('pivotValueDecimals').value }); $('pivotValueDialog').close(); await wait(20); } return out; })()`,
	setMeasure: (index, fn, column, format, decimals) => `(async () => { $('pivotMeasures').querySelectorAll('.pivot-measure-settings')[${index}].click(); await wait(20); const f = $('pivotValueFunction'), c = $('pivotValueColumn'), fo = $('pivotValueFormat'), d = $('pivotValueDecimals'); f.value = ${JSON.stringify(fn)}; fire(f, 'change'); ${column ? `c.value = ${JSON.stringify(column)}; fire(c, 'change');` : ""} ${format ? `fo.value = ${JSON.stringify(format)}; fire(fo, 'change');` : ""} ${decimals !== undefined ? `d.value = ${JSON.stringify(String(decimals))}; fire(d, 'change');` : ""} $('pivotValueDialog').close(); await wait(20); return true; })()`,
	hint: "$('pivotHint').textContent",
};

// --------------------------------------------------------------- known states

// clearSite leaves the app and deletes everything it stored in the browser.
// Clearing from inside the running app is not enough: it saves the workbook
// again as the page unloads.
async function clearSite(page, baseUrl) {
	await page.send("Page.navigate", { url: "about:blank" });
	await page.until("location.href === 'about:blank' && document.readyState === 'complete'", "a blank page");
	await page.send("Storage.clearDataForOrigin", { origin: new URL(baseUrl).origin, storageTypes: "all" });
}

// fresh puts the page in the state every feature starts from: storage cleared,
// the demo table RESTAURANT_PERFORMANCE open in one worksheet with its rows
// shown, and the welcome card dismissed.
async function fresh(page, baseUrl, { edits = false } = {}) {
	await openDemoTable(page, baseUrl);
	if (edits) await makeEdits(page);
}

// makeEdits types "Edited" into row 1, column D and pastes A B / C D at C5, the
// edits the worksheet and file features expect to see kept.
async function makeEdits(page) {
	await page.eval(`(async () => {
		smokePick(1, 3); await wait(100);
		const bar = $('formulaValue'); bar.focus(); bar.value = 'Edited';
		bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true;
	})()`);
	await page.until("cellText(1, 3) === 'Edited'", "the edited value");
	await page.eval(`(() => {
		smokePick(4, 2);
		const data = new DataTransfer(); data.setData('text/plain', 'A\\tB\\nC\\tD');
		cell(4, 2).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); return true;
	})()`);
	await page.until("cellText(4, 2) === 'A' && cellText(5, 3) === 'D'", "the pasted values");
}

async function openDemoTable(page, baseUrl) {
	await clearSite(page, baseUrl);
	// Clearing the site dropped the access cookie; the link sets it again.
	await page.navigate(entryUrl(baseUrl));
	await page.eval(helpers);
	await page.until("!$('welcome').hidden || !$('sourceSetup').hidden", "the welcome card or the table picker");
	await page.eval("if (!$('welcome').hidden) $('welcomeDemo').click(); true");
	await page.until("!$('sourceSetup').hidden && $('sourceDatabase').value === 'DEMO'", "the table picker");
	await page.eval("$('sourceSearchInput').value = 'restaur'; $('sourceSearchInput').dispatchEvent(new Event('input', { bubbles: true })); true");
	await page.until("document.querySelectorAll('#sourceSearchResults .source-result').length === 1", "the demo table in the search results");
	await page.eval("document.querySelector('#sourceSearchResults .source-result').click(); true");
	await page.until("$('sourceTableSelect').value.includes('RESTAURANT_PERFORMANCE') && !isOff($('openWorksheetButton'))", "the demo table chosen");
	await page.eval("$('openWorksheetButton').click(); true");
	await page.until("dataRows().length > 5 && /\\d/.test($('rowCount').textContent)", "rows and a row count in the grid");
	await agreeToPivots(page);
}

// agreeToPivots answers the question a pivot, a count of matching rows and a
// list of values of the billion-row demo each ask, as
// a person who has agreed to it once in this tab would have, so the features
// that use them go straight to them. The pivots and counts features ask it themselves.
async function agreeToPivots(page) {
	await page.eval(`(async () => {
		const { state } = await import('/app/state.js');
		const keys = ['Pivots', 'Counts', 'Values'].map((kind) => state.source + '\\u001f' + kind);
		const kept = JSON.parse(sessionStorage.getItem('gridline:scan-approved') || '[]');
		sessionStorage.setItem('gridline:scan-approved', JSON.stringify([...new Set([...kept, ...keys])]));
		for (const key of keys) state.scanApproved?.add(key);
		return true;
	})()`);
}

// billReads has the page take the demo's tables for a real account's, which
// asks before a very large read (the demo costs nothing, so it does not), or
// for the demo's own again. A reload also undoes it.
async function billReads(page, billed = true) {
	await page.eval(`(async () => {
		const { state } = await import('/app/state.js');
		const shown = state.sourceInfo;
		delete state.sourceInfo;
		state.sourceInfo = window.smokeSourceInfo ? window.smokeSourceInfo() : shown;
		window.smokeSourceInfo = null;
		if (!${billed}) return true;
		let kept = state.sourceInfo;
		window.smokeSourceInfo = () => kept;
		Object.defineProperty(state, 'sourceInfo', {
			configurable: true, enumerable: true, set: (value) => { kept = value; },
			get: () => (kept?.info ? { ...kept, info: { ...kept.info, sample: false } } : kept),
		});
		return true;
	})()`);
}

// ---------------------------------------------------------------------- runner

const isMain = (url) => !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(url);

// runFeature runs a feature file on its own when that file is the one started.
function runFeature(url, feature) {
	if (isMain(url)) runSmoke([feature]);
}

// runSmoke starts the app and a browser once, then runs each feature from its
// known state and checks that it caused no console errors or failed requests.
async function runSmoke(features) {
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
	// cleanup closes the browser and the server, then removes the temporary
	// folder once the browser has let go of its profile (a few seconds at most).
	const cleanup = async () => {
		page?.close();
		for (const child of children) { try { child.kill(); } catch { /* gone */ } }
		for (let attempt = 0; attempt < 20; attempt++) {
			try { fs.rmSync(temp, { recursive: true, force: true }); return; } catch { await sleep(250); }
		}
	};
	process.on("SIGINT", () => { cleanup().finally(() => process.exit(130)); });

	try {
		const binary = option("--bin") || buildBinary(temp);
		const debugPort = await freePort();
		// startServer runs the app on a port of its own, with `more` environment, and
		// answers its address. A feature may start another beside the shared one.
		// Starting at sign-in is registered in this folder, never on the computer.
		const signInFolder = path.join(temp, "sign-in");
		const startServer = async (more = {}) => {
			const appPort = await freePort();
			const server = spawn(binary, [], {
				env: {
					...process.env,
					GRIDLINE_LISTEN_ADDR: `127.0.0.1:${appPort}`,
					GRIDLINE_OPEN_BROWSER: "false",
					APP_DATA_MODE: "demo",
					// Exports of the billion-row demo table stop after this many rows, so
					// every file type can be downloaded and checked in a moment.
					GRIDLINE_EXPORT_MAX_ROWS: "2000",
					// Quoted so the secret scanner does not take the variable for a literal.
					"GRIDLINE_ACCESS_TOKEN": accessToken,
					// Keep saved connections out of the developer's real profile.
					APPDATA: temp, XDG_CONFIG_HOME: temp, HOME: temp,
					GRIDLINE_SIGN_IN_FOLDER: signInFolder,
					...more,
				},
				stdio: "ignore",
			});
			children.push(server);
			const address = `http://127.0.0.1:${appPort}`;
			await waitForHttp(address + "/api/v1/health");
			return address;
		};
		startServer.signInFolder = signInFolder;
		const baseUrl = await startServer();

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
		for (const feature of features) {
			console.log(`\n${feature.name}`);
			page.problems = [];
			try {
				await feature.run(page, baseUrl, startServer);
			} catch (error) {
				// A failure in fresh() is reported as a step, so later features still run.
				results.push({ name: `${feature.name}: start from a known state`, ok: false, error });
				console.log(`  FAIL could not reach the starting state\n       ${String(error.message).split("\n").join("\n       ")}`);
				continue;
			}
			await step("ran without console errors, exceptions, or failed requests", async () => {
				assert(page.problems.length === 0, "problems seen while running:\n" + page.problems.join("\n"));
			});
		}
	} catch (error) {
		console.error("smoke test could not run: " + (error.stack || error));
		await cleanup();
		process.exit(2);
	}

	await cleanup();
	const failed = results.filter((result) => !result.ok);
	console.log(`\n${results.length - failed.length} of ${results.length} steps passed`);
	process.exit(failed.length ? 1 : 0);
}

export {
	Page, agreeToPivots, billReads, assert, buildBinary, clearSite, findBrowser, freePort, fresh, helpers, pivotUi, runFeature, runSmoke, sleep, step, waitForHttp,
};
