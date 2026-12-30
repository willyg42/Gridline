import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ readTableEnd, knownSpans }, { state }, { elements }] = await loadBrowserModules(["./data-end.js", "./state.js", "./elements.js"]);

test("where a table's data ends is read once, as its rows are first shown", async (t) => {
	const saved = { source: state.source, page: state.page, exactCount: state.exactCount, fetch: globalThis.fetch };
	state.exactCount = null;
	const dialog = elements.scanDialog;
	elements.scanDialog = { showModal() {} };
	t.after(() => { elements.scanDialog = dialog; });
	t.after(() => { Object.assign(state, { source: saved.source, page: saved.page, exactCount: saved.exactCount }); globalThis.fetch = saved.fetch; });
	state.source = "snowflake:DB.S.ENDS";
	state.page = { columns: [{ key: "day", type: "date" }], approximateRows: 2_000_000_000, rows: [] };
	const asked = [];
	globalThis.fetch = async (url, options) => {
		asked.push(JSON.parse(options.body));
		return new Response(JSON.stringify({ grandTotal: { spans: [{ column: "day", first: "2025-01-01", last: "2026-10-27" }] } }), { headers: { "Content-Type": "application/json" } });
	};
	let drawn = 0;
	// A very large view would have to be read: it is left alone.
	await readTableEnd({ type: "VIEW" }, () => { drawn += 1; });
	assert.equal(asked.length, 0);
	await readTableEnd({ type: "TABLE" }, () => { drawn += 1; });
	await readTableEnd({ type: "TABLE" }, () => { drawn += 1; });
	assert.equal(asked.length, 1);
	assert.equal(asked[0].spansOnly, true);
	assert.equal(drawn, 1);
	assert.equal(knownSpans()[0].last, "2026-10-27");
});
