import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";
import { changeHooks } from "./change-log.js";

const [{ state }, calculated] = await loadBrowserModules(["./state.js", "./calculated-columns.js"]);

test("a column built from a restricted one and left showing is in the change log, without its formula", (t) => {
	const before = { availableColumns: state.availableColumns, calculatedColumns: state.calculatedColumns, columnLayout: state.columnLayout, editUndo: state.editUndo };
	t.after(() => {
		changeHooks.onChange = null;
		Object.assign(state, before);
	});
	fakeActions({ resetPaging: () => {}, persistWorkbook: () => {} });
	Object.assign(state, {
		availableColumns: [{ key: "pay", label: "Pay", type: "number" }, { key: "dept", label: "Dept", type: "text" }],
		calculatedColumns: [], columnLayout: { order: ["pay", "dept"], hidden: ["pay"], restricted: ["pay"], widths: {}, pinned: [] }, editUndo: [], editRedo: [],
	});
	const heard = [];
	changeHooks.onChange = (change) => heard.push(change);
	calculated.addCalculatedColumns([{ name: "Copy", expression: "=IF([Pay]>123456,[Pay],0)", type: "number" }, { name: "Shout", expression: "=UPPER([Dept])", type: "text" }]);
	assert.deepEqual(heard.map(({ action, text }) => [action, text]), [["anyway", "Saved anyway, left showing: Copy, a calculated column built from Pay (restricted)"]]);
});
