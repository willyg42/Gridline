import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ agreedLargeScan, agreedScanNoted, largeScanQuestion, largeScanQuestionFor }, { state }, { elements }] = await loadBrowserModules(["./scan-guard.js", "./state.js", "./elements.js"]);

const what = "Building a pivot";
const table = "DB.S.BIG";

function setUp(t, { sample, described = table, connection = "", connected = "demo" }) {
	const kept = { source: state.source, search: state.search, filters: state.filters, sourceInfo: state.sourceInfo, exactCount: state.exactCount, scanApproved: state.scanApproved, worksheets: state.worksheets, activeWorksheetId: state.activeWorksheetId };
	const storage = globalThis.localStorage;
	const { showModal } = elements.scanDialog;
	t.after(() => {
		Object.assign(state, kept);
		elements.scanDialog.showModal = showModal;
		globalThis.localStorage = storage;
	});
	elements.scanDialog.showModal = () => {};
	globalThis.localStorage = { getItem: (key) => (key === "gridline:connection-id" ? connected : null) };
	Object.assign(state, {
		source: table, search: "", filters: [], exactCount: 1_200_000_000, scanApproved: new Set(),
		sourceInfo: described ? { source: described, info: { warehouseSize: "X-Small", creditsPerHour: 1, ...(sample ? { sample } : {}) } } : null,
		activeWorksheetId: "w1", worksheets: [{ id: "w1", objects: [{ id: "t1", type: "connectedTable", source: table, connection }] }],
	});
}

test("a very large table of the demo is read without asking, since it costs nothing", (t) => {
	setUp(t, { sample: true });
	assert.equal(largeScanQuestion(what), null);
	assert.equal(agreedLargeScan(what), true, "so what waits for an agreement goes ahead");
	assert.equal(agreedScanNoted(what), false, "and says nothing of one");
	assert.equal(largeScanQuestionFor({ source: "DEMO.S.OTHER", rows: null }, what), null, "nor another of the demo's tables");
});

test("a real connection always asks before reading a very large table", (t) => {
	const asked = (options, why) => {
		setUp(t, options);
		assert.match(largeScanQuestion(what)?.title || "", /Read the whole table\?/, why);
		assert.equal(agreedLargeScan(what), false, why);
		assert.ok(largeScanQuestionFor({ source: "DB.S.OTHER", rows: null }, what), why);
	};
	asked({ sample: false, connected: "me@account" }, "a real table");
	asked({ sample: false }, "whatever the browser last kept as its connection");
	asked({ sample: true, connected: "me@account" }, "the demo's description left from before connecting");
	asked({ sample: true, described: "DB.S.DEMO" }, "the description of another table");
	asked({ described: "" }, "a table not described yet");
	asked({ sample: true, connection: "me@other" }, "a table of an added connection");
	setUp(t, { sample: true });
	assert.ok(largeScanQuestionFor({ source: "DB.S.OTHER", rows: null, connection: "me@other" }, what), "another sheet's table of an added connection");
	setUp(t, { sample: false, connected: "me@account" });
	assert.match(largeScanQuestion(what).lead, /uses warehouse credits/);
});
