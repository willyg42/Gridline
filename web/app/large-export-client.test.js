import test from "node:test";
import assert from "node:assert/strict";
import {
	anyPreparing, createLargeExportClient, describeLargeExport, downloadPath, exportRows, formatBytes, largeExportChoiceText, newlyReady, offerLargeExport, recordFileName, recordPath,
} from "./large-export-client.js";

function fakeFetch(answer) {
	const calls = [];
	const fetchImpl = async (path, options = {}) => {
		calls.push({ path, method: options.method || "GET", body: options.body });
		const { status = 200, body = {} } = answer(path, options);
		return { ok: status >= 200 && status < 300, status, json: async () => body };
	};
	return { fetchImpl, calls };
}

const format = (value) => value.toLocaleString("en-US");
const settings = { enabled: true, streamLimit: 1_000_000, largeLimit: 50_000_000 };

test("settings read the limits only when large exports are on", async () => {
	const on = createLargeExportClient(fakeFetch(() => ({ body: { largeExports: true, exportRowLimit: 1000000, largeExportRowLimit: 50000000 } })));
	assert.deepEqual(await on.settings(), settings);
	const off = createLargeExportClient(fakeFetch(() => ({ body: { largeExports: false } })));
	assert.deepEqual(await off.settings(), { enabled: false });
	const broken = createLargeExportClient({ fetchImpl: async () => { throw new Error("offline"); } });
	assert.deepEqual(await broken.settings(), { enabled: false });
});

test("start asks for a staged export of the same definition, and errors carry the server's message", async () => {
	let status = 202;
	const { fetchImpl, calls } = fakeFetch(() => ({ status, body: status === 202 ? { id: "j1", status: "preparing" } : { error: "too many large exports" } }));
	const client = createLargeExportClient({ fetchImpl });
	const job = await client.start({ source: "S", format: "csv", fileName: "Orders" });
	assert.equal(job.id, "j1");
	assert.deepEqual(JSON.parse(calls[0].body), { source: "S", format: "csv", fileName: "Orders", staged: true });
	status = 429;
	await assert.rejects(client.start({ source: "S" }), /too many large exports/);
});

test("list and remove use the export jobs API; removing one already gone is fine", async () => {
	let status = 204;
	const { fetchImpl, calls } = fakeFetch((path) => (path === "/api/v1/export-jobs" ? { body: { exports: [{ id: "a" }] } } : { status }));
	const client = createLargeExportClient({ fetchImpl });
	assert.deepEqual(await client.list(), [{ id: "a" }]);
	await client.remove("a/b");
	assert.equal(calls[1].path, "/api/v1/export-jobs/a%2Fb");
	assert.equal(calls[1].method, "DELETE");
	status = 404;
	await client.remove("a");
	status = 503;
	await assert.rejects(client.remove("a"));
});

test("the choice is offered only for rows beyond a direct download", () => {
	const rows = 3_000_000;
	assert.equal(offerLargeExport({ settings, format: "csv", pivotShowing: false, rows }), true);
	assert.equal(offerLargeExport({ settings, format: "csv", pivotShowing: false, rows: 1_000_000 }), false, "exactly the limit downloads directly");
	assert.equal(offerLargeExport({ settings, format: "xlsx", pivotShowing: false, rows }), false, "Excel holds one sheet");
	assert.equal(offerLargeExport({ settings, format: "csv", pivotShowing: true, rows }), false, "pivots download directly");
	assert.equal(offerLargeExport({ settings, format: "csv", pivotShowing: false, rows: null }), false, "unknown counts download directly");
	assert.equal(offerLargeExport({ settings: { enabled: false }, format: "csv", pivotShowing: false, rows }), false);
});

test("the row count is the matching count when filtered, else the table count", () => {
	assert.equal(exportRows({ filtered: false, matching: null, tableRows: 9 }), 9);
	assert.equal(exportRows({ filtered: false, matching: null, tableRows: null }), null);
	assert.equal(exportRows({ filtered: true, matching: { status: "ready", rows: 4 }, tableRows: 9 }), 4);
	assert.equal(exportRows({ filtered: true, matching: { status: "counting", rows: null }, tableRows: 9 }), null, "the table count says nothing about a filter");
});

test("the choice says what each option gives", () => {
	assert.match(largeExportChoiceText({ rows: 3_000_000, settings }, format), /3,000,000 rows match\. A direct download holds the first 1,000,000\. Snowflake can prepare a file with all 3,000,000 rows/);
	assert.match(largeExportChoiceText({ rows: 80_000_000, settings }, format), /with the first 50,000,000 rows/);
});

test("each export is described with what can be done with it", () => {
	assert.deepEqual(describeLargeExport({ status: "preparing" }, format), { detail: "Preparing in Snowflake…", actions: ["cancel"] });
	assert.deepEqual(describeLargeExport({ status: "ready", size: 3 * 1024 ** 3, rows: 3000000 }, format), { detail: "Ready · 3.0 GB · 3,000,000 rows", actions: ["download", "record", "delete"] });
	assert.equal(describeLargeExport({ status: "ready", size: 10, rows: 50, truncated: true }, format).detail, "Ready · 10 bytes · first 50 rows");
	assert.deepEqual(describeLargeExport({ status: "failed", problem: "took too long" }, format), { detail: "Failed: took too long", actions: ["remove"] });
	assert.deepEqual(describeLargeExport({ status: "cancelled" }, format), { detail: "Cancelled", actions: ["remove"] });
});

test("sizes read like file sizes", () => {
	assert.equal(formatBytes(0), "0 bytes");
	assert.equal(formatBytes(2048), "2.0 KB");
	assert.equal(formatBytes(150 * 1024 ** 2), "150 MB");
});

test("polling knows when something is preparing and what just finished", () => {
	const before = [{ id: "a", status: "preparing" }, { id: "b", status: "ready" }, { id: "c", status: "preparing" }];
	const after = [{ id: "a", status: "ready" }, { id: "b", status: "ready" }, { id: "c", status: "failed" }];
	assert.equal(anyPreparing(before), true);
	assert.equal(anyPreparing(after), false);
	assert.deepEqual(newlyReady(before, after).map((job) => job.id), ["a"]);
});

test("the download path names the job's file", () => {
	assert.equal(downloadPath({ id: "j1", files: [{ name: "Orders 2026.csv" }] }), "/api/v1/export-jobs/j1/files/Orders%202026.csv");
	assert.equal(downloadPath({ id: "j1" }), "");
});

test("a result split across files says so, shows the part being written, and has a path per file", () => {
	const format = (value) => String(value);
	const files = [{ name: "a-part-001.csv", size: 2 }, { name: "a-part-002.csv", size: 3 }];
	assert.equal(describeLargeExport({ status: "ready", size: 5, rows: 9, files }, format).detail, "Ready · 2 files · 5 bytes · 9 rows");
	assert.equal(describeLargeExport({ status: "ready", size: 5, rows: 9, files: [files[0]] }, format).detail, "Ready · 5 bytes · 9 rows");
	assert.equal(describeLargeExport({ status: "preparing", part: 3 }, format).detail, "Preparing in Snowflake · writing file 3…");
	assert.equal(describeLargeExport({ status: "preparing", part: 1 }, format).detail, "Preparing in Snowflake…");
	assert.equal(downloadPath({ id: "j1", files }, 1), "/api/v1/export-jobs/j1/files/a-part-002.csv");
	assert.equal(downloadPath({ id: "j1", files }, 5), "");
});

test("the record of a ready export has its own path and a name that follows the export", () => {
	assert.equal(recordPath({ id: "j 1" }), "/api/v1/export-jobs/j%201/record");
	assert.equal(recordFileName("Orders-2026.csv"), "Orders-2026-record.txt");
	assert.equal(recordFileName("noext"), "noext-record.txt");
	assert.equal(recordFileName(""), "export-record.txt");
});
