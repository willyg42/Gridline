import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ elements }, { closeOtherPanels, keyboardInPanel, keyboardOnGrid, registerPanel, resetPanels }] = await loadBrowserModules(["./elements.js", "./panels.js"]);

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

test("a panel opened while the keyboard is on the grid goes back to the grid", (t) => {
	const { document: page } = globalThis;
	const grid = elements.grid;
	t.after(() => {
		globalThis.document = page;
		elements.grid = grid;
	});
	const cell = {};
	elements.grid = { contains: (element) => element === elements.grid || element === cell };
	globalThis.document = { activeElement: elements.grid };
	assert.equal(keyboardOnGrid(), true);
	globalThis.document = { activeElement: cell };
	assert.equal(keyboardOnGrid(), true, "a control inside it counts");
	globalThis.document = { activeElement: {} };
	assert.equal(keyboardOnGrid(), false, "the toolbar's button does not");
});

// scale (round 35): Escape in Query history cancelled the pivot being built.
test("the keyboard is in a panel inside a docked dialog or an open side panel, not on the grid or in the Pivot panel", (t) => {
	const before = { active: Object.getOwnPropertyDescriptor(document, "activeElement"), filter: elements.filterPanel };
	t.after(() => {
		if (before.active) Object.defineProperty(document, "activeElement", before.active);
		else delete document.activeElement;
		elements.filterPanel = before.filter;
	});
	const on = (element) => Object.defineProperty(document, "activeElement", { value: element, configurable: true });
	const outside = { closest: () => null };
	on({ closest: (selector) => (selector === "dialog[open]" ? {} : null) });
	assert.equal(keyboardInPanel(), true);
	on(outside);
	elements.filterPanel = { hidden: false, contains: () => false };
	assert.equal(keyboardInPanel(), false);
	elements.filterPanel = { hidden: false, contains: (element) => element === outside };
	assert.equal(keyboardInPanel(), true);
	elements.filterPanel = { hidden: true, contains: () => true };
	assert.equal(keyboardInPanel(), false, "a closed panel holds no keyboard");
});
