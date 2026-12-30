// Remove pivot, then Ctrl+Z: the grid of rows takes the step back, which
// shows the pivot again, and the pivot's own keys must not take another.
import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ registerPivotSelection }, { elements }, { state }] = await loadBrowserModules(["./pivot-selection.js", "./elements.js", "./state.js"]);

test("a Ctrl+Z the rows' grid answered is not answered again by the pivot it brought back", (t) => {
	const listeners = {};
	const saved = { add: elements.grid.addEventListener, result: state.pivotResult, undo: state.editUndo };
	t.after(() => {
		elements.grid.addEventListener = saved.add;
		state.pivotResult = saved.result;
		state.editUndo = saved.undo;
	});
	elements.grid.addEventListener = (type, listener) => { listeners[type] = listener; };
	registerPivotSelection();
	state.pivotResult = {};
	elements.pivotBanner.hidden = false;
	state.editUndo = [{ label: "Insert chart", domain: "chart" }];
	let prevented = 0;
	listeners.keydown({ key: "z", ctrlKey: true, defaultPrevented: true, target: {}, preventDefault: () => { prevented += 1; } });
	assert.equal(state.editUndo.length, 1);
	assert.equal(prevented, 0);
});
