import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [values, { elements }] = await loadBrowserModules(["./filter-values.js", "./elements.js"]);

test("Enter after a search keeps the values it lists when none is ticked", () => {
	values.resetPickedValues();
	values.renderValueList([{ value: "Southeast", count: 10 }], "text", "Southeast");
	assert.equal(values.pickSearchMatches("Southeast"), true);
	assert.deepEqual(values.pickedValues(), ["Southeast"]);
	// Values already ticked are what the person chose: Enter keeps them alone.
	values.resetPickedValues(["West"]);
	values.renderValueList([{ value: "Southeast", count: 10 }], "text", "South");
	assert.equal(values.pickSearchMatches("South"), false);
	assert.deepEqual(values.pickedValues(), ["West"]);
	// Only once the list of the search typed has come back, and only with a search.
	values.resetPickedValues();
	values.renderValueList([{ value: "Southeast", count: 10 }, { value: "Southwest", count: 4 }], "text", "South");
	assert.equal(values.pickSearchMatches("Southe"), false, "the list is still for an earlier search");
	assert.equal(values.pickSearchMatches(""), false, "no search, nothing ticked by Enter");
	assert.equal(values.pickSearchMatches(" South "), true);
	assert.deepEqual(values.pickedValues(), ["Southeast", "Southwest"]);
});

// a11y (round 30): each value was a Tab stop of its own and the arrows did nothing.
test("the value list is one Tab stop, with arrows, Home, End, type-ahead and Space", (t) => {
	const names = ["filterPick", "filterPickAll", "filterPickList", "filterValue"];
	const kept = Object.fromEntries(names.map((name) => [name, elements[name]]));
	const { createElement } = globalThis.document;
	t.after(() => {
		Object.assign(elements, kept);
		globalThis.document.createElement = createElement;
	});
	let focused = null;
	const node = (extra = {}) => ({ children: [], listeners: {}, append(...nodes) { this.children.push(...nodes); for (const child of nodes) child.parent = this; }, addEventListener(type, run) { this.listeners[type] = run; }, setAttribute() {}, removeAttribute() {}, focus() { focused = this; elements.filterPick.listeners.focusin?.({ target: this }); }, closest() { return this.parent; }, querySelector(tag) { return this.children.find((child) => child.tag === tag); }, ...extra });
	globalThis.document.createElement = (tag) => node({ tag });
	elements.filterPickAll = node();
	elements.filterValue = node();
	elements.filterPick = node({ hidden: false });
	elements.filterPickList = node({ replaceChildren() { this.children = []; }, querySelectorAll() { return this.children.map((row) => row.children[0]); } });
	values.registerValueListEvents();
	values.resetPickedValues();
	assert.equal(values.enterValueList(), false, "no list yet to go to");
	values.renderValueList(["Central", "New Jersey", "New York", "West"].map((value) => ({ value, count: 1 })), "text", "");
	const boxes = [elements.filterPickAll, ...elements.filterPickList.querySelectorAll()];
	const stops = () => boxes.flatMap((box, index) => (box.tabIndex === 0 ? [index] : []));
	assert.deepEqual(stops(), [0]);
	let time = 0;
	const press = (key, wait = 5000) => {
		time += wait;
		let used = false;
		elements.filterPick.listeners.keydown({ key, target: focused, timeStamp: time, preventDefault() { used = true; } });
		return used;
	};
	assert.equal(values.enterValueList(), true);
	assert.equal(focused, boxes[0]);
	press("ArrowDown");
	assert.equal(focused, boxes[1]);
	assert.deepEqual(stops(), [1], "Tab comes back to where the keyboard was");
	press("End");
	press("ArrowDown");
	assert.equal(focused, boxes[4], "the end stays the end");
	press("Home");
	press("ArrowUp");
	assert.equal(focused, elements.filterValue, "up from the top is the search box");
	boxes[1].focus();
	press("n");
	press("e", 10);
	press("w", 10);
	assert.equal(press(" ", 10), true, "a space goes on with the name");
	press("y", 10);
	assert.equal(focused, boxes[3], "new y is New York");
	assert.equal(press(" ", 10), false, "a space no name goes on with ticks");
	assert.equal(press(" "), false);
	press("w");
	assert.equal(focused, boxes[4]);
});
