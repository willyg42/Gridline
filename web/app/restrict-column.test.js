import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules, fakeActions } from "./test-env.js";

const [restrict, { state }, { elements }] = await loadBrowserModules(["./restrict-column.js", "./state.js", "./elements.js"]);

// hr (round 31): columns built from another restricted column went as well,
// though the dialog named only this one's.
// until waits for what a click starts, however busy the computer is.
async function until(done) {
	for (let tries = 0; tries < 500 && !done(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 10));
}

test("taking a restricted column out of a schedule leaves what another restricted column's formulas give", async () => {
	const calls = fakeActions();
	for (const box of [elements.columnSearch, elements.columnPanelSearch]) if (box) box.value = "";
	elements.columnList.children = [{}];
	const sent = [];
	const request = { format: "xlsx", source: "S", columns: ["region", "txns", "share", "band"], sort: "txns", restrictedColumns: ["sales"], restrictedLeftOut: 1 };
	globalThis.fetch = async (path, options = {}) => {
		if (options.method === "PUT") sent.push([path, JSON.parse(options.body)]);
		return { ok: true, status: 200, json: async () => ({ schedules: [{ id: "s1", name: "Repro", request }] }) };
	};
	const listeners = {};
	elements.confirmRestrictColumn.addEventListener = (name, run) => { listeners.confirm = run; };
	Object.assign(elements.restrictColumnDialog, { showModal() { this.open = true; }, close() { this.open = false; } });
	elements.scheduledExportsButton.hidden = false;
	restrict.registerRestrictColumnEvents();
	Object.assign(state, {
		source: "S", worksheets: [], search: "", searchColumns: [], filters: [], pivot: { rows: [], columns: [], measures: [] }, page: { rows: [], columns: [] },
		availableColumns: [{ key: "region", label: "Region", type: "text" }, { key: "sales", label: "Sales", type: "number" }, { key: "txns", label: "Transactions", type: "number" }],
		calculatedColumns: [{ key: "share", label: "Share", dependencies: ["sales"] }, { key: "band", label: "Txn band", dependencies: ["txns"] }],
		columnLayout: { order: ["region", "sales", "txns", "share", "band"], hidden: ["sales"], pinned: [], widths: {}, restricted: ["sales"] },
	});
	restrict.askToRestrict("txns");
	await until(() => /Repro/.test(elements.restrictSchedulesLabel.textContent));
	assert.match(elements.restrictSchedulesLabel.textContent, /^Take it, and Txn band, which is built from it, out of Repro too/);
	assert.match(elements.restrictSchedulesText.textContent, /Its sort by Transactions goes with it\.$/);
	elements.restrictSchedulesCheck.checked = true;
	listeners.confirm();
	await until(() => sent.length > 1 && calls.some(([name]) => name === "showToast"));
	const [[, { export: changed }], [path, told]] = sent;
	assert.deepEqual([changed.columns, changed.restrictedColumns], [["region", "share"], ["sales", "txns"]]);
	assert.equal(path, "/api/v1/export-schedules/restrictions");
	assert.deepEqual(told, { source: "S", restrict: ["txns"], lift: [] }, "told after it was taken out");
	assert.ok(calls.some(([name, text]) => name === "showToast" && text === "Restricted Transactions. Took Transactions and Txn band out of Repro, from its next run."), JSON.stringify(calls));
});
