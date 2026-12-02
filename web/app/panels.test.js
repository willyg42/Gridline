import test from "node:test";
import assert from "node:assert/strict";
import { closeOtherPanels, registerPanel, resetPanels } from "./panels.js";

test.beforeEach(() => resetPanels());

function recorder(names) {
	const closed = [];
	for (const name of names) registerPanel(name, () => closed.push(name));
	return closed;
}

test("opening a panel closes every other registered panel", () => {
	const closed = recorder(["columns", "filters", "group", "pivot"]);
	closeOtherPanels("group");
	assert.deepEqual(closed.sort(), ["columns", "filters", "pivot"]);
});

test("the panel being opened is not closed", () => {
	const closed = recorder(["columns", "filters"]);
	closeOtherPanels("columns");
	assert.deepEqual(closed, ["filters"]);
});

test("with nothing else registered there is nothing to close", () => {
	const closed = recorder(["columns"]);
	closeOtherPanels("columns");
	assert.deepEqual(closed, []);
	closeOtherPanels("unknown");
	assert.deepEqual(closed, ["columns"], "an unregistered name closes all registered panels");
});

test("registering a panel again replaces how it closes", () => {
	const calls = [];
	registerPanel("filters", () => calls.push("old"));
	registerPanel("filters", () => calls.push("new"));
	closeOtherPanels("columns");
	assert.deepEqual(calls, ["new"]);
});
