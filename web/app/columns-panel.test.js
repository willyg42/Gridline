import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, { elements }, panel] = await loadBrowserModules(["./state.js", "./elements.js", "./columns-panel.js"]);

// A small stand-in for the elements the list is built from: each remembers its
// children, listeners, attributes and whether it was focused.
function makeElement() {
	const node = {
		children: [], listeners: {}, attributes: {}, dataset: {}, style: {}, focused: 0, className: "",
		classList: { add() {}, remove() {}, toggle() {}, contains: (name) => node.className.split(" ").includes(name) },
		append(...children) { node.children.push(...children); },
		replaceChildren(...children) { node.children = [...children]; },
		addEventListener(type, listener) { node.listeners[type] = listener; },
		setAttribute(name, value) { node.attributes[name] = String(value); },
		getAttribute(name) { return node.attributes[name] ?? null; },
		removeAttribute(name) { delete node.attributes[name]; },
		querySelector: () => null,
		querySelectorAll: () => [],
		focus() { node.focused += 1; },
	};
	return node;
}

// supply (round 26): a click on a row's name or drag handle left the focus on
// the page, so Alt+Up and Alt+Down could not move the column.
test("a Columns panel row takes the focus when clicked, and Alt+Arrow moves it and keeps the focus on it", (t) => {
	fakeActions();
	const previousCreate = globalThis.document.createElement;
	t.after(() => { globalThis.document.createElement = previousCreate; });
	globalThis.document.createElement = () => makeElement();
	state.availableColumns = [
		{ key: "id", label: "Order ID", type: "text" },
		{ key: "region", label: "Region", type: "text" },
		{ key: "sales", label: "Net sales", type: "currency" },
	];
	state.calculatedColumns = [];
	state.columnLayout = { order: ["id", "region", "sales"], hidden: [], pinned: [], widths: {} };
	state.page = { columns: state.availableColumns.map((column) => ({ ...column, width: 100 })), rows: [] };
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	elements.columnList = makeElement();
	elements.columnSearch = { value: "" };
	elements.columnsPanelSummary = {};
	elements.freezeToSelection = {};
	elements.unfreezeColumns = makeElement();
	panel.renderColumnPanel();
	const row = (key) => elements.columnList.children.find((child) => child.dataset.columnKey === key);
	const region = row("region");
	assert.equal(region.tabIndex, -1, "focusable by a click, outside the Tab order");
	assert.equal(region.getAttribute("aria-label"), "Region");
	assert.equal(region.getAttribute("aria-keyshortcuts"), "Alt+ArrowUp Alt+ArrowDown");
	let prevented = false;
	region.listeners.keydown({ altKey: true, key: "ArrowDown", target: region, preventDefault() { prevented = true; } });
	assert.equal(prevented, true);
	assert.deepEqual(state.columnLayout.order, ["id", "sales", "region"]);
	assert.ok(row("region").focused > 0, "the redrawn row has the focus again, not its checkbox");
});
