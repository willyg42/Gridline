#!/usr/bin/env node
// Real-account check: runs Gridline in managed mode against a real Snowflake
// test table and verifies counts, paging, order, pivots, filters and exports
// through the HTTP API. It is READ-ONLY and runs on a person's own machine; it
// is not part of scripts/test.ps1 or CI because it needs a private connection.
//
//   node scripts/live-check.mjs                 use ~/.gridline-dev/gridline-test.env
//   node scripts/live-check.mjs --env PATH      use another env file
//   node scripts/live-check.mjs --keep          leave the built binary in place
//   node scripts/live-check.mjs --new           only the newer checks (live-check-new.mjs),
//                                               about 40 warehouse queries
//   node scripts/live-check.mjs --demo          the newer checks on the demo data: tries
//                                               the script itself, proves nothing about SQL
//
// Go must be on PATH (it builds the binary).
//
// The env file holds managed-mode settings (APP_DATA_MODE=snowflake, key-pair
// sign-in and so on). Its contents are never printed or logged by this script.
// The table checked is GRIDLINE_TEST.DATA.ORDERS_BIG, 5,000,000 rows whose
// ORDER_ID is "ORD-" plus the zero-padded row number minus one. See
// docs/manual-testing.md ("Signing in to the owner's test account").
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { controlComparison, decimalText, parseDecimal } from "../web/app/control-total.js";
import { demoTable, newChecks, realTable } from "./live-check-new.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWindows = process.platform === "win32";
const args = process.argv.slice(2);
const flagValue = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : "");
const envFile = flagValue("--env") || path.join(os.homedir(), ".gridline-dev", "gridline-test.env");
const demo = args.includes("--demo");
const onlyNew = demo || args.includes("--new");
// Snowflake stops any one statement after two minutes, so a mistake costs little.
const STATEMENT_TIMEOUT = "120";
const SOURCE = '"GRIDLINE_TEST"."DATA"."ORDERS_BIG"';
const ROWS = 5_000_000;

if (!demo && !fs.existsSync(envFile)) {
	console.log(`live check skipped: no test connection at ${envFile}`);
	console.log("(it is kept on the owner's machine; see docs/manual-testing.md)");
	process.exit(0);
}

function parseEnv(file) {
	const values = {};
	for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
		const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
		if (!match) continue;
		values[match[1]] = match[2].trim().replace(/^(["'])(.*)\1$/, "$2");
	}
	return values;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function freePort() {
	return new Promise((resolve, reject) => {
		const server = net.createServer();
		server.listen(0, "127.0.0.1", () => { const { port } = server.address(); server.close(() => resolve(port)); });
		server.on("error", reject);
	});
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "gridline-live-"));
const binary = path.join(scratch, isWindows ? "gridline.exe" : "gridline");
const results = [];
let child;

// stop ends the server this script started, waits for it to release the binary,
// and removes the scratch folder (unless --keep).
async function stop() {
	if (child && child.exitCode === null) {
		const exited = new Promise((resolve) => child.once("exit", resolve));
		child.kill();
		await Promise.race([exited, sleep(5000)]);
	}
	if (!args.includes("--keep")) fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

function assert(condition, message) {
	if (!condition) throw new Error(message);
}

async function check(name, fn) {
	const started = Date.now();
	try {
		await fn();
		results.push(true);
		console.log(`  ok   ${name} (${Date.now() - started} ms)`);
	} catch (error) {
		results.push(false);
		console.log(`  FAIL ${name}\n       ${String(error.message).split("\n").join("\n       ")}`);
	}
}

const build = spawnSync("go", ["build", "-buildvcs=false", "-o", binary, "."], { cwd: root, encoding: "utf8" });
if (build.status !== 0) { console.error("go build failed:\n" + (build.stderr || build.stdout || build.error)); await stop(); process.exit(1); }

const accessToken = randomBytes(18).toString("hex");
let base = "";
let serverLog = "";
const authorization = { Authorization: `Bearer ${accessToken}` };

// start runs the binary with these settings and waits until it answers.
async function start(env) {
	const port = await freePort();
	base = `http://127.0.0.1:${port}`;
	serverLog = "";
	child = spawn(binary, [], {
		cwd: root, windowsHide: true,
		env: {
			...env, GRIDLINE_WEB_DIR: path.join(root, "web"), GRIDLINE_OPEN_BROWSER: "false",
			GRIDLINE_STATEMENT_TIMEOUT_SECONDS: STATEMENT_TIMEOUT, GRIDLINE_SIGN_IN_FOLDER: path.join(scratch, "sign-in"),
			"GRIDLINE_ACCESS_TOKEN": accessToken, GRIDLINE_LISTEN_ADDR: `127.0.0.1:${port}`,
		},
	});
	child.stderr.on("data", (chunk) => { serverLog = (serverLog + chunk).slice(-4000); });
	child.stdout.on("data", (chunk) => { serverLog = (serverLog + chunk).slice(-4000); });
	for (let waited = 0; ; waited += 250) {
		try { if ((await fetch(base + "/", { headers: authorization })).ok) break; } catch { /* not up yet */ }
		if (waited > 20000) throw new Error("the server did not start:\n" + serverLog);
		await sleep(250);
	}
}

// startLocal runs a local-mode server, as on a person's own computer, which is
// what keeps table rules and scheduled exports. Its folder is this run's own,
// so no rule, schedule or file of the person's is read or written.
async function startLocal() {
	const home = path.join(scratch, "home");
	fs.mkdirSync(home, { recursive: true });
	const settings = demo ? {} : parseEnv(envFile);
	const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(SNOWFLAKE_|GRIDLINE_|APP_DATA_MODE$|PORT$)/i.test(name)));
	await start({ ...own, APP_DATA_MODE: "demo", APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home, HOME: home });
	if (demo) return home;
	const passphraseFile = settings.SNOWFLAKE_PRIVATE_KEY_PASSPHRASE_FILE;
	const connected = await call("POST", "/connection", {
		authMethod: "key_pair", remember: false, account: settings.SNOWFLAKE_ACCOUNT, user: settings.SNOWFLAKE_USER,
		privateKeyFile: settings.SNOWFLAKE_PRIVATE_KEY_FILE, privateKey: settings.SNOWFLAKE_PRIVATE_KEY,
		passphrase: settings.SNOWFLAKE_PRIVATE_KEY_PASSPHRASE || (passphraseFile ? fs.readFileSync(passphraseFile, "utf8").trim() : ""),
		warehouse: settings.SNOWFLAKE_WAREHOUSE, role: settings.SNOWFLAKE_ROLE, database: settings.SNOWFLAKE_DATABASE, schema: settings.SNOWFLAKE_SCHEMA,
		countMode: settings.SNOWFLAKE_COUNT_MODE,
	});
	assert((connected.connection || connected).state === "connected", "the local-mode server did not connect");
	return home;
}

async function runNewChecks() {
	const home = await startLocal();
	console.log(`live check: newer checks on ${demo ? "the demo data" : "the test table"}, ${base} (read-only)\n`);
	await newChecks({ check, assert, call, table: demo ? demoTable : realTable, scheduleRoot: home });
}

const call = async (method, url, body, extraHeaders = {}) => {
	const response = await fetch(base + "/api/v1" + url, {
		method, headers: { ...authorization, "Content-Type": "application/json", ...extraHeaders }, body: body ? JSON.stringify(body) : undefined,
	});
	const text = await response.text();
	let payload; try { payload = text ? JSON.parse(text) : {}; } catch { payload = { raw: text }; }
	if (!response.ok) throw new Error(`${method} ${url} -> ${response.status}: ${payload.error || text.slice(0, 200)}`);
	return payload;
};
const sessionSpec = (extra = {}) => ({ source: SOURCE, limit: 100, sort: "", direction: "asc", search: "", filters: [], columns: [], ...extra });
const pageAt = async (spec, row) => {
	const session = await call("POST", "/query-sessions", spec);
	try { return await call("GET", `/query-sessions/${session.id}/pages?row=${row}`); }
	finally { await fetch(`${base}/api/v1/query-sessions/${session.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` } }); }
};
const idFor = (row) => `ORD-${String(row - 1).padStart(10, "0")}`;

async function runEarlierChecks() {
	await start({ ...process.env, ...parseEnv(envFile) });
	console.log(`live check: ${path.basename(binary)} on ${base} (read-only)\n`);

	await check("signs in as the managed test user and lists the test database", async () => {
		const connection = await call("GET", "/connection");
		assert(connection.connection?.state === "connected" && connection.connection?.managed === true, `expected a connected managed connection: ${JSON.stringify(connection.connection)}`);
		const databases = await call("GET", "/databases");
		assert(databases.databases?.includes("GRIDLINE_TEST"), `GRIDLINE_TEST should be listed: ${JSON.stringify(databases)}`);
	});

	await check("counts the whole table exactly", async () => {
		const count = await call("GET", `/count?source=${encodeURIComponent(SOURCE)}`);
		assert(count.exact === true && count.rows === ROWS, `expected exactly ${ROWS} rows: ${JSON.stringify(count)}`);
	});

	await check("jumps to rows 1, 1,234,567 and 4,000,000 and finds the right Order IDs", async () => {
		for (const row of [1, 1_234_567, 4_000_000]) {
			const page = await pageAt(sessionSpec(), row);
			const first = page.startRow || 1;
			assert(first <= row && row < first + page.rows.length, `row ${row} should be inside the page starting at ${first}`);
			page.rows.forEach((record, index) => assert(record.ORDER_ID === idFor(first + index), `row ${first + index} should be ${idFor(first + index)}, got ${record.ORDER_ID}`));
		}
	});

	await check("keeps rows in the same order across sessions when sorting on a column with ties", async () => {
		const sorted = sessionSpec({ sort: "REGION", direction: "asc" });
		const first = await pageAt(sorted, 2_500_000);
		const second = await pageAt(sorted, 2_500_000);
		const ids = (page) => page.rows.map((record) => record.ORDER_ID);
		assert(JSON.stringify(ids(first)) === JSON.stringify(ids(second)), "the same page came back in a different order in a new session");
		const next = await pageAt(sorted, (first.startRow || 1) + first.rows.length);
		const seen = new Set(ids(first));
		assert(ids(next).every((id) => !seen.has(id)), "the next page repeated rows from the previous one");
	});

	await check("pivot totals add up to the exact count", async () => {
		const pivot = await call("POST", "/pivot", { source: SOURCE, search: "", filters: [], rows: ["REGION"], columns: ["STATUS"], measures: [{ function: "count" }], limit: 500 });
		const key = pivot.grandTotal.columns[0].key;
		assert(Number(pivot.grandTotal.rows[0][key]) === ROWS, `grand total should be ${ROWS}: ${pivot.grandTotal.rows[0][key]}`);
		const byRegion = pivot.rowTotals.rows.reduce((sum, record) => sum + Number(record[key]), 0);
		const leaves = pivot.leaf.rows.reduce((sum, record) => sum + Number(record[key]), 0);
		assert(byRegion === ROWS && leaves === ROWS, `row totals (${byRegion}) and cells (${leaves}) should each add up to ${ROWS}`);
	});

	await check("counts a filtered subset explicitly and exports exactly those rows", async () => {
		const filters = [{ column: "RESTAURANT", operator: "equals", value: "R1891", group: "group-1", groupLogic: "and" }];
		const matching = await call("POST", "/matching-count", { source: SOURCE, search: "", filters });
		assert(matching.exact === true && matching.rows > 0 && matching.rows < 20_000, `expected a small exact count: ${JSON.stringify(matching)}`);
		const job = await call("POST", "/exports", sessionSpec({ limit: 100, filters, format: "csv", fileName: "live-check" }));
		const response = await fetch(`${base}/api/v1/exports/${job.id}/download`, { headers: { Authorization: `Bearer ${accessToken}` } });
		assert(response.ok && /text\/csv/.test(response.headers.get("content-type") || ""), `the download should be CSV: ${response.status}`);
		const lines = (await response.text()).trim().split(/\r?\n/);
		const data = lines.slice(1);
		assert(data.length === matching.rows, `the file has ${data.length} rows but the count said ${matching.rows}`);
		assert(data.every((line) => line.includes(",R1891,")), "every exported row should be for R1891");
		assert(new Set(data.map((line) => line.split(",")[0])).size === data.length, "Order IDs should not repeat");
	});

	await check("refuses a search the table has not enabled, with a readable reason", async () => {
		const session = await call("POST", "/query-sessions", sessionSpec({ search: "R1891" }));
		const response = await fetch(`${base}/api/v1/query-sessions/${session.id}/pages`, { headers: { Authorization: `Bearer ${accessToken}` } });
		const payload = await response.json();
		assert(response.status === 400 && /search is not turned on/.test(payload.error || ""), `expected a 400 explaining search is off: ${response.status} ${JSON.stringify(payload)}`);
	});
	// A sorted session saves one numbered result on its first deep read and reads
	// later pages from it. Sorting on the unique Order ID makes the right answer
	// known: ascending, row N is ORD-(N-1); descending, row N is ORD-(5,000,000-N).
	await check("a sorted session returns the right rows at any depth, reading later pages from its saved result", async () => {
		const read = async (spec, rows) => {
			const session = await call("POST", "/query-sessions", spec);
			const timings = [];
			try {
				for (const row of rows) {
					const started = Date.now();
					const page = await call("GET", `/query-sessions/${session.id}/pages?row=${row}`);
					timings.push(Date.now() - started);
					assert(page.rows.length === spec.limit, `row ${row}: expected ${spec.limit} rows, got ${page.rows.length}`);
					const expected = spec.direction === "desc" ? ROWS - row : row - 1;
					const start = page.startRow;
					assert(page.rows[row - start].ORDER_ID === idFor(expected + 1), `row ${row} should be ${idFor(expected + 1)}, got ${page.rows[row - start].ORDER_ID}`);
				}
			} finally {
				await fetch(`${base}/api/v1/query-sessions/${session.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` } });
			}
			return timings;
		};
		const ascending = await read(sessionSpec({ sort: "ORDER_ID", direction: "asc" }), [2_500_000, 1, 4_999_901, 1_234_567, 2_500_000]);
		const descending = await read(sessionSpec({ sort: "ORDER_ID", direction: "desc" }), [3_000_000, 2]);
		console.log(`       ascending reads (ms): ${ascending.join(", ")}; descending: ${descending.join(", ")}`);
		assert(Math.max(...ascending.slice(1)) < ascending[0] + 2000 || Math.max(...ascending.slice(1)) < 8000, "later reads should not cost another full sort");
	});

	// Time travel: the table has not changed for days, so reading it as of an hour
	// ago must give exactly the same rows. A time before the table existed must
	// fail with a message, not hang or return other rows.
	const asOf = (offsetMs) => ({ "X-Gridline-As-Of": new Date(Date.now() - offsetMs).toISOString().replace(/\.\d{3}Z$/, "Z") });
	await check("pinning to now (two seconds ago, as the frozen pack does) reads the table and its count", async () => {
		const pinned = asOf(2000);
		const count = await call("GET", `/count?source=${encodeURIComponent(SOURCE)}`, undefined, pinned);
		assert(count.exact === true && count.rows === ROWS, `the count as of two seconds ago should be ${ROWS}: ${JSON.stringify(count)}`);
		const session = await call("POST", "/query-sessions", sessionSpec({ limit: 25 }), pinned);
		try {
			const page = await call("GET", `/query-sessions/${session.id}/pages?row=1`, undefined, pinned);
			assert(page.rows.length === 25, "a page reads as of a moment ago");
		} finally {
			await fetch(`${base}/api/v1/query-sessions/${session.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` } });
		}
	});

	await check("reads the table as of an earlier time: same count and the right rows, including a deep sorted jump", async () => {
		const pinned = asOf(2 * 3600 * 1000);
		const count = await call("GET", `/count?source=${encodeURIComponent(SOURCE)}`, undefined, pinned);
		assert(count.exact === true && count.rows === ROWS, `the count as of two hours ago should be ${ROWS}: ${JSON.stringify(count)}`);
		const session = await call("POST", "/query-sessions", sessionSpec({ sort: "ORDER_ID", direction: "asc" }), pinned);
		try {
			for (const row of [1, 2_500_000, 4_999_901]) {
				const page = await call("GET", `/query-sessions/${session.id}/pages?row=${row}`, undefined, pinned);
				assert(page.rows[row - page.startRow].ORDER_ID === idFor(row), `row ${row} as of two hours ago should be ${idFor(row)}, got ${page.rows[row - page.startRow].ORDER_ID}`);
			}
		} finally {
			await fetch(`${base}/api/v1/query-sessions/${session.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${accessToken}`, ...pinned } });
		}
	});

	await check("explains a time before the table existed instead of failing silently", async () => {
		const early = asOf(60 * 24 * 3600 * 1000);
		const session = await call("POST", "/query-sessions", sessionSpec(), early);
		const response = await fetch(`${base}/api/v1/query-sessions/${session.id}/pages`, { headers: { Authorization: `Bearer ${accessToken}`, ...early } });
		const payload = await response.json().catch(() => ({}));
		console.log(`       ${response.status}: ${String(payload.error || "").slice(0, 160)}`);
		assert(!response.ok && String(payload.error || "").length > 10, `expected a clear refusal: ${response.status} ${JSON.stringify(payload)}`);
		assert(!/\bat [A-Za-z_.]+\.go\b|goroutine/.test(payload.error || ""), "the message must not leak internals");
	});

	await check("calculated columns run the finance functions in the warehouse and agree with the browser engine", async () => {
		const formulas = [
			["iferror", "=IFERROR([NET_SALES] / 0, -1)"],
			["ifs", '=IFS([NET_SALES] < 0, "neg", TRUE, "pos")'],
			["blank", "=ISBLANK([NET_SALES])"],
			["mod", "=MOD([TRANSACTIONS], 7)"],
			["modneg", "=MOD(0 - [TRANSACTIONS], 7)"],
			["floor", "=FLOOR([NET_SALES]) + CEILING([NET_SALES]) + SIGN([NET_SALES])"],
			["power", "=POWER(2, 3)"],
			["value", '=VALUE(" 12.5 ")'],
			["quarter", "=QUARTER([BUSINESS_DATE])"],
			["eom", "=EOMONTH([BUSINESS_DATE], 0)"],
			["edate", "=EDATE([BUSINESS_DATE], -12)"],
			["contains", '=CONTAINS([REGION], "ENT")'],
			["substitute", '=SUBSTITUTE([ORDER_ID], "-", "")'],
		];
		const calculatedColumns = formulas.map(([id, expression]) => ({ key: `__calculated__${id}`, name: id, expression, type: ["ifs", "substitute"].includes(id) ? "text" : "number" }));
		const page = await pageAt(sessionSpec({ limit: 25, calculatedColumns }), 1);
		const row = page.rows[0];
		const get = (id) => row[`__calculated__${id}`];
		const day = new Date(`${String(row.BUSINESS_DATE).slice(0, 10)}T00:00:00Z`);
		const iso = (date) => date.toISOString().slice(0, 10);
		const month = day.getUTCMonth();
		const sales = Number(row.NET_SALES);
		const expected = {
			iferror: -1, ifs: sales < 0 ? "neg" : "pos", blank: false, mod: Number(row.TRANSACTIONS) % 7,
			modneg: ((-Number(row.TRANSACTIONS) % 7) + 7) % 7, floor: Math.floor(sales) + Math.ceil(sales) + Math.sign(sales),
			power: 8, value: 12.5, quarter: Math.floor(month / 3) + 1,
			eom: iso(new Date(Date.UTC(day.getUTCFullYear(), month + 1, 0))),
			edate: iso(new Date(Date.UTC(day.getUTCFullYear() - 1, month, Math.min(day.getUTCDate(), new Date(Date.UTC(day.getUTCFullYear() - 1, month + 1, 0)).getUTCDate())))),
			contains: /ent/i.test(row.REGION), substitute: String(row.ORDER_ID).replace(/-/g, ""),
		};
		for (const [id, want] of Object.entries(expected)) {
			const got = get(id);
			const same = typeof want === "number" ? Math.abs(Number(got) - want) < 1e-6 : typeof want === "boolean" ? String(got).toLowerCase() === String(want) : String(got).slice(0, 10) === String(want).slice(0, 10) || String(got) === String(want);
			assert(same, `${id}: warehouse gave ${JSON.stringify(got)}, expected ${JSON.stringify(want)} (row ${JSON.stringify({ date: row.BUSINESS_DATE, sales: row.NET_SALES, tx: row.TRANSACTIONS, region: row.REGION })})`);
		}
	});

	await check("a column total is exact, and agrees with the pivot's totals to the cent", async () => {
		const stats = await call("POST", "/column-statistics", { source: SOURCE, column: "NET_SALES", search: "", filters: [] });
		const total = parseDecimal(String(stats.sum));
		assert(total, `the sum should be a number: ${JSON.stringify(stats.sum)}`);
		const pivot = await call("POST", "/pivot", { source: SOURCE, search: "", filters: [], rows: ["REGION"], columns: [], measures: [{ function: "sum", column: "NET_SALES" }], limit: 500 });
		const key = pivot.rowTotals.columns.at(-1).key;
		let units = 0n;
		let scale = 0;
		for (const record of pivot.rowTotals.rows) {
			const part = parseDecimal(String(record[key]));
			assert(part, `each region total should be a number: ${JSON.stringify(record[key])}`);
			const common = Math.max(scale, part.scale);
			units = units * 10n ** BigInt(common - scale) + part.units * 10n ** BigInt(common - part.scale);
			scale = common;
		}
		const sumOfRegions = decimalText({ units, scale });
		const comparison = controlComparison(String(stats.sum), sumOfRegions);
		console.log(`       table total ${decimalText(total)} over ${pivot.rowTotals.rows.length} regions`);
		assert(comparison.status === "match", `column total ${stats.sum} should equal the regions added up ${sumOfRegions} (difference ${comparison.difference})`);
		assert(controlComparison(String(stats.sum), "0").status === "differs", "a wrong figure is reported as different");
	});

	await check("a value limited to some rows adds up with the rest, per region and in total", async () => {
		const byStatus = await call("POST", "/pivot", { source: SOURCE, search: "", filters: [], rows: ["STATUS"], columns: [], measures: [{ function: "count", column: "" }], limit: 500 });
		const status = byStatus.rowTotals.rows.map((record) => record.STATUS ?? record.status).find((value) => typeof value === "string" && value);
		assert(status, `the table should have a status: ${JSON.stringify(byStatus.rowTotals.rows.slice(0, 2))}`);
		const when = (operator) => ({ column: "STATUS", operator, value: status });
		const pivot = await call("POST", "/pivot", { source: SOURCE, search: "", filters: [], rows: ["REGION"], columns: [], limit: 500, measures: [
			{ function: "sum", column: "NET_SALES" },
			{ function: "sum", column: "NET_SALES", when: when("equals") },
			{ function: "sum", column: "NET_SALES", when: when("not_equals") },
		] });
		const keys = pivot.rowTotals.columns.slice(-3).map((column) => column.key);
		assert(keys[1].includes("__if__status__equals__") || keys[1].toLowerCase().includes("__if__"), `the conditional value has its own key: ${keys}`);
		assert(new Set(keys).size === 3, `three distinct values: ${keys}`);
		for (const record of [...pivot.rowTotals.rows, ...pivot.grandTotal.rows]) {
			const [whole, matching, rest] = keys.map((key) => Number(record[key]));
			assert(Math.abs(whole - (matching + rest)) < 0.01 * Math.max(1, Math.abs(whole)) * 1e-6 + 0.05, `${JSON.stringify(record)}: ${whole} should equal ${matching} + ${rest}`);
			assert(matching <= whole + 0.05 || whole < 0, "the matching rows are part of the whole");
		}
		console.log(`       ${pivot.rowTotals.rows.length} regions; status "${status}" is ${Number(pivot.grandTotal.rows[0][keys[1]]).toLocaleString("en-US")} of ${Number(pivot.grandTotal.rows[0][keys[0]]).toLocaleString("en-US")}`);
	});

	await check("fiscal year, quarter and period groupings name each month the way the browser does", async () => {
		const label = (month, year, kind, start) => {
			const fiscalYear = year + (start > 1 && month >= start ? 1 : 0);
			const position = ((month - start + 12) % 12) + 1;
			return `FY${fiscalYear}` + (kind === "q" ? ` Q${Math.floor((position - 1) / 3) + 1}` : kind === "p" ? ` P${String(position).padStart(2, "0")}` : "");
		};
		for (const start of [1, 4, 10]) {
			const rows = [`BUSINESS_DATE@month`, `BUSINESS_DATE@fy${start}`, `BUSINESS_DATE@fq${start}`, `BUSINESS_DATE@fp${start}`];
			const pivot = await call("POST", "/pivot", { source: SOURCE, search: "", filters: [], rows, columns: [], measures: [{ function: "count", column: "" }], limit: 500 });
			assert(pivot.leaf.rows.length >= 6, `several months: ${pivot.leaf.rows.length}`);
			for (const record of pivot.leaf.rows) {
				const [year, month] = String(record[rows[0]]).split("-").map(Number);
				const expected = [label(month, year, "y", start), label(month, year, "q", start), label(month, year, "p", start)];
				const got = rows.slice(1).map((key) => record[key]);
				assert(JSON.stringify(got) === JSON.stringify(expected), `${record[rows[0]]} with a year starting in month ${start}: ${got} should be ${expected}`);
			}
		}
		console.log("       checked months for years starting in January, April and October");
	});

	await check("year to date and trailing twelve months over warehouse months equal the warehouse's year totals", async () => {
		const { createRequire } = await import("node:module");
		const { aggregateKey, buildPivotMatrix, buildTimeSeries } = createRequire(import.meta.url)("../web/pivot-model.js");
		const measure = { function: "sum", column: "NET_SALES" };
		const key = aggregateKey(measure);
		const month = "BUSINESS_DATE@month";
		const [months, years] = await Promise.all([
			call("POST", "/pivot", { source: SOURCE, search: "", filters: [], rows: [month], columns: [], measures: [measure], limit: 500 }),
			call("POST", "/pivot", { source: SOURCE, search: "", filters: [], rows: ["BUSINESS_DATE@year"], columns: [], measures: [measure], limit: 500 }),
		]);
		const matrix = buildPivotMatrix(months, { rows: [month], columns: [], measures: [measure] });
		const series = buildTimeSeries(matrix, 1);
		assert(series.axis === "rows", `the month field is the time axis: ${series.problem}`);
		const yearTotals = new Map(years.rowTotals.rows.map((record) => [String(record["BUSINESS_DATE@year"]).slice(0, 4), Number(record[key])]));
		const leaves = matrix.rows.filter((node) => node.leaf);
		let checked = 0;
		for (const node of leaves.filter((candidate) => String(candidate.path[0].value).slice(5, 7) === "12")) {
			const year = String(node.path[0].value).slice(0, 4);
			const ytd = series.compute("yearToDate", node, matrix.columns[0], key);
			if (ytd.reason) continue;
			const ttm = series.compute("trailingTwelveMonths", node, matrix.columns[0], key);
			assert(Math.abs(ytd.value - yearTotals.get(year)) < 0.01, `December ${year}: year to date ${ytd.value} should be ${yearTotals.get(year)}`);
			assert(!ttm.reason && Math.abs(ttm.value - yearTotals.get(year)) < 0.01, `December ${year}: trailing twelve months ${ttm.value} should be ${yearTotals.get(year)}`);
			checked += 1;
		}
		assert(checked >= 1, `at least one complete year to check (${leaves.length} months)`);
		console.log(`       ${checked} complete years agree with the warehouse's year totals`);
	});

	await check("a balance at its last or first date, an average per date and a ratio of sums agree with plain sums on those dates", async () => {
		const { createRequire } = await import("node:module");
		const { aggregateKey } = createRequire(import.meta.url)("../web/pivot-model.js");
		const pivotOf = (body) => call("POST", "/pivot", { source: SOURCE, search: "", filters: [], columns: [], limit: 500, ...body });
		const count = { function: "count", column: "" };
		const sum = { function: "sum", column: "NET_SALES" };
		// Find the table's first and last dates by narrowing year, then month, then day.
		const edgeDate = async (pick) => {
			const years = await pivotOf({ rows: ["BUSINESS_DATE@year"], measures: [count] });
			const year = String(pick(years.rowTotals.rows.map((record) => String(record["BUSINESS_DATE@year"]).slice(0, 10)).sort())).slice(0, 4);
			const months = await pivotOf({ rows: ["BUSINESS_DATE@month"], filters: [{ column: "BUSINESS_DATE", operator: "between", value: `${year}-01-01`, valueTo: `${year}-12-31` }], measures: [count] });
			const month = String(pick(months.rowTotals.rows.map((record) => String(record["BUSINESS_DATE@month"]).slice(0, 10)).sort())).slice(0, 7);
			const days = await pivotOf({ rows: ["BUSINESS_DATE"], filters: [{ column: "BUSINESS_DATE", operator: "between", value: `${month}-01`, valueTo: `${month}-31` }], measures: [count] });
			return { date: String(pick(days.rowTotals.rows.map((record) => String(record.BUSINESS_DATE).slice(0, 10)).sort())), month, days: days.rowTotals.rows.length };
		};
		const latest = await edgeDate((values) => values.at(-1));
		const earliest = await edgeDate((values) => values[0]);
		const onDate = (date) => pivotOf({ rows: ["REGION"], filters: [{ column: "BUSINESS_DATE", operator: "equals", value: date }], measures: [sum] });
		const last = { function: "sum", column: "NET_SALES", timeRule: "last", timeColumn: "BUSINESS_DATE" };
		const first = { function: "sum", column: "NET_SALES", timeRule: "first", timeColumn: "BUSINESS_DATE" };
		const average = { function: "sum", column: "NET_SALES", timeRule: "average", timeColumn: "BUSINESS_DATE" };
		const ratio = { function: "ratio", column: "NET_SALES", denominator: "TRANSACTIONS" };
		const transactions = { function: "sum", column: "TRANSACTIONS" };
		const [balances, lastDay, firstDay, lastMonth] = await Promise.all([
			pivotOf({ rows: ["REGION"], columns: ["BUSINESS_DATE@year"], measures: [last, first, ratio, sum, transactions] }),
			onDate(latest.date), onDate(earliest.date),
			pivotOf({ rows: ["REGION"], filters: [{ column: "BUSINESS_DATE", operator: "between", value: `${latest.month}-01`, valueTo: `${latest.month}-31` }], measures: [average, sum] }),
		]);
		const close = (a, b, what) => assert(Math.abs(Number(a) - Number(b)) <= Math.max(0.01, Math.abs(Number(b)) * 1e-9), `${what}: ${a} should be ${b}`);
		const value = (records, region, measure) => records.find((record) => record.REGION === region)?.[aggregateKey(measure)];
		// The grand total takes the table's last and first dates, across all regions.
		close(balances.grandTotal.rows[0][aggregateKey(last)], lastDay.grandTotal.rows[0][aggregateKey(sum)], `closing balance on ${latest.date}`);
		close(balances.grandTotal.rows[0][aggregateKey(first)], firstDay.grandTotal.rows[0][aggregateKey(sum)], `opening balance on ${earliest.date}`);
		// Each region that has rows on those dates takes them too.
		let regions = 0;
		for (const record of lastDay.rowTotals.rows) {
			close(value(balances.rowTotals.rows, record.REGION, last), record[aggregateKey(sum)], `${record.REGION} closing balance`);
			regions += 1;
		}
		for (const record of firstDay.rowTotals.rows) close(value(balances.rowTotals.rows, record.REGION, first), record[aggregateKey(sum)], `${record.REGION} opening balance`);
		// A ratio is the sum over the sum, in every cell and total.
		for (const record of [...balances.leaf.rows, ...balances.rowTotals.rows, ...balances.columnTotals.rows, ...balances.grandTotal.rows]) {
			close(record[aggregateKey(ratio)], Number(record[aggregateKey(sum)]) / Number(record[aggregateKey(transactions)]), "ratio of sums");
		}
		// The latest year's column total is the closing balance too.
		const latestYear = balances.columnTotals.rows.map((record) => String(record["BUSINESS_DATE@year"]).slice(0, 10)).sort().at(-1);
		close(balances.columnTotals.rows.find((record) => String(record["BUSINESS_DATE@year"]).slice(0, 10) === latestYear)[aggregateKey(last)], lastDay.grandTotal.rows[0][aggregateKey(sum)], `${latestYear} column closing balance`);
		// An average per date over the last month is its sum over its days with rows.
		close(lastMonth.grandTotal.rows[0][aggregateKey(average)], Number(lastMonth.grandTotal.rows[0][aggregateKey(sum)]) / latest.days, `average per date in ${latest.month}`);
		console.log(`       last date ${latest.date}, first ${earliest.date}; ${regions} regions on the last date; ${latest.days} days in ${latest.month}`);
	});

	await check("a lookup column brings a column from another table by a unique key, and refuses a repeated key", async () => {
		// The table is looked up in itself: every order id is unique, so the lookup must return the row's own value.
		const table = "GRIDLINE_TEST.DATA.ORDERS_BIG";
		const ok = [
			{ key: "__calculated__same_region", name: "same_region", type: "text", expression: `=LOOKUP([ORDER_ID], "${table}", "ORDER_ID", "REGION")` },
			{ key: "__calculated__same_sales", name: "same_sales", type: "number", expression: `=LOOKUP([ORDER_ID], "${table}", "order_id", "net_sales")` },
		];
		const page = await pageAt(sessionSpec({ limit: 25, calculatedColumns: ok }), 1);
		assert(page.rows.length > 0, "a page of rows");
		for (const row of page.rows) {
			assert(row.__calculated__same_region === row.REGION, `region ${row.__calculated__same_region} should be ${row.REGION} for ${row.ORDER_ID}`);
			assert(Math.abs(Number(row.__calculated__same_sales) - Number(row.NET_SALES)) < 0.005, `sales ${row.__calculated__same_sales} should be ${row.NET_SALES}`);
		}
		let refusal = "";
		try {
			await pageAt(sessionSpec({ limit: 25, calculatedColumns: [{ key: "__calculated__bad", name: "bad", type: "text", expression: `=LOOKUP([REGION], "${table}", "REGION", "STATUS")` }] }), 1);
		} catch (error) {
			refusal = error.message;
		}
		assert(/not unique/.test(refusal) && /repeat/.test(refusal), `a repeated key is refused with a reason: ${refusal}`);
		let missing = "";
		try {
			await pageAt(sessionSpec({ limit: 25, calculatedColumns: [{ key: "__calculated__gone", name: "gone", type: "text", expression: '=LOOKUP([REGION], "GRIDLINE_TEST.DATA.NO_SUCH_TABLE", "A", "B")' }] }), 1);
		} catch (error) {
			missing = error.message;
		}
		assert(/not in the tables you can read/.test(missing), `a table the user cannot read is refused: ${missing}`);
		console.log(`       ${page.rows.length} rows agree with their own lookup; repeated key: ${refusal.slice(0, 90)}…`);
	});

	await check("the date, text and lookup-style functions agree between the warehouse and the browser engine", async () => {
		const { createRequire } = await import("node:module");
		const { evaluateFormulaExpression } = createRequire(import.meta.url)("../web/formula-engine.js");
		const formulas = [
			["switch", '=SWITCH([REGION], "Central", "C", "West", "W", "other")', "text"],
			["min", "=MIN([NET_SALES], [TRANSACTIONS], 1000000)", "number"],
			["max", "=MAX([NET_SALES], [TRANSACTIONS], 1)", "number"],
			["date", "=DATE(YEAR([BUSINESS_DATE]), 13, 31)", "text"],
			["weekday1", "=WEEKDAY([BUSINESS_DATE])", "number"],
			["weekday2", "=WEEKDAY([BUSINESS_DATE], 2)", "number"],
			["weekday3", "=WEEKDAY([BUSINESS_DATE], 3)", "number"],
			["days", '=DAYS([BUSINESS_DATE], "2020-01-01")', "number"],
			["datedifd", '=DATEDIF("2020-01-31", [BUSINESS_DATE], "D")', "number"],
			["datedifm", '=DATEDIF("2020-01-31", [BUSINESS_DATE], "M")', "number"],
			["datedify", '=DATEDIF("2020-01-31", [BUSINESS_DATE], "Y")', "number"],
			["find", '=FIND("-", [ORDER_ID])', "number"],
			["find2", '=FIND("0", [ORDER_ID], 6)', "number"],
			["text1", '=TEXT([NET_SALES], "#,##0.00")', "text"],
			["text2", '=TEXT([NET_SALES], "0")', "text"],
			["text3", '=TEXT([NET_SALES] / 100000, "0.0%")', "text"],
			["text4", '=TEXT([TRANSACTIONS] * 1000, "#,##0")', "text"],
			["text5", '=TEXT([BUSINESS_DATE], "mmm yyyy")', "text"],
			["text6", '=TEXT([BUSINESS_DATE], "dd/mm/yyyy")', "text"],
			["text7", '=TEXT([BUSINESS_DATE], "mmmm")', "text"],
		];
		const calculatedColumns = formulas.map(([id, expression, type]) => ({ key: `__calculated__${id}`, name: id, expression, type }));
		const page = await pageAt(sessionSpec({ limit: 25, calculatedColumns }), 1);
		assert(page.rows.length >= 10, `rows: ${page.rows.length}`);
		let compared = 0;
		for (const row of page.rows) {
			const resolvers = { reference: (name) => row[name] ?? row[String(name).toUpperCase()], range: () => [] };
			for (const [id, expression] of formulas) {
				const want = evaluateFormulaExpression(expression.replace(/\[([A-Z_]+)\]/g, (_, name) => JSON.stringify(row[name])), resolvers);
				const got = row[`__calculated__${id}`];
				const wantText = typeof want === "number" ? String(want) : String(want);
				const same = typeof want === "number" ? Math.abs(Number(got) - want) < 1e-6 : String(got).slice(0, 10) === wantText.slice(0, 10) || String(got) === wantText;
				assert(same, `${id} for ${JSON.stringify({ date: row.BUSINESS_DATE, sales: row.NET_SALES, tx: row.TRANSACTIONS, region: row.REGION, order: row.ORDER_ID })}: warehouse ${JSON.stringify(got)}, browser ${JSON.stringify(want)}`);
				compared += 1;
			}
		}
		console.log(`       ${compared} values agree across ${page.rows.length} rows`);
		const blank = await pageAt(sessionSpec({ limit: 25, calculatedColumns: [
			{ key: "__calculated__nf", name: "nf", expression: '=FIND("zzz", [ORDER_ID])', type: "number" },
			{ key: "__calculated__ne", name: "ne", expression: '=DATEDIF([BUSINESS_DATE], "2000-01-01", "D")', type: "number" },
		] }), 1);
		assert(blank.rows.every((row) => row.__calculated__nf === null && row.__calculated__ne === null), "a missing find and a reversed date range are blank in the warehouse");
	});
}

try {
	if (!onlyNew) {
		await runEarlierChecks();
		if (child.exitCode === null) {
			const exited = new Promise((resolve) => child.once("exit", resolve));
			child.kill();
			await Promise.race([exited, sleep(5000)]);
		}
		console.log("");
	}
	await runNewChecks();
} catch (error) {
	results.push(false);
	console.log(`live check could not run: ${error.message}`);
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed} of ${results.length} checks passed`);
await stop();
process.exit(passed === results.length && results.length > 0 ? 0 : 1);
