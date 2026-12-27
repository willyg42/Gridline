import test from "node:test";
import assert from "node:assert/strict";
import { addTypeAhead, matchFrom, typeAheadMs, typeAheadState } from "./menu-type-ahead.js";

const names = ["Cut", "Copy", "Copy with headers", "Paste", "Sort smallest to largest", "Sort largest to smallest", "Hide column"];

test("typed letters go to the item they start, and one letter repeated goes through its items", () => {
	assert.equal(matchFrom(names, "s", 0), 4);
	assert.equal(matchFrom(names, "sort l", 4), 5);
	assert.equal(matchFrom(names, "c", 0), 1, "on from the item the keyboard is on");
	assert.equal(matchFrom(names, "cc", 1), 2);
	assert.equal(matchFrom(names, "ccc", 2), 0, "round to the first");
	assert.equal(matchFrom(names, "co", 1), 1, "a longer text stays while it still matches");
	assert.equal(matchFrom(names, "h", -1), 6);
	assert.equal(matchFrom(names, "z", 0), -1);
});

// typeInto types into a menu of `names` with the keyboard on Cut.
function typeInto(items = names) {
	let time = 0;
	let current = 0;
	const state = typeAheadState(() => time);
	return {
		at: () => items[current],
		wait: (milliseconds) => { time += milliseconds; },
		reset: () => state.reset(),
		press(text) {
			let used = true;
			for (const key of text) {
				const said = state.press(key, items, current);
				if (said.index >= 0) current = said.index;
				used = said.used;
				time += 50;
			}
			return used;
		},
	};
}

// a11y (round 29): typing was ignored but Space acted, so "sort l" cut the cell.
test("Space belongs to the typed text while typing is under way", () => {
	const menu = typeInto();
	assert.equal(menu.press("sort "), true, "the space is part of the text");
	assert.equal(menu.press("l"), true);
	assert.equal(menu.at(), "Sort largest to smallest");
	menu.wait(typeAheadMs);
	assert.equal(menu.press(" "), false, "after a pause Space chooses the item");
});

test("text that names no item never lets the next Space choose the one the keyboard is on", () => {
	const menu = typeInto(["Cut", "Copy"]);
	menu.press("sort");
	menu.wait(5000);
	assert.equal(menu.press(" "), true, "the first Space only ends the typing");
	assert.equal(menu.at(), "Cut");
	assert.equal(menu.press(" "), false);
	menu.press("zz");
	menu.reset();
	assert.equal(menu.press(" "), false, "an arrow key ends the typing too");
});

test("a menu moves to the typed item, keeps the key from the page, and leaves shortcuts alone", (t) => {
	const kept = globalThis.document;
	t.after(() => { globalThis.document = kept; });
	const items = names.map((textContent) => ({ textContent, focus() { globalThis.document.activeElement = this; } }));
	globalThis.document = { activeElement: items[0] };
	const listeners = {};
	addTypeAhead({ addEventListener: (name, listener) => { listeners[name] = listener; } }, () => items);
	const press = (key, extra = {}) => {
		const event = { key, prevented: 0, stopped: 0, preventDefault() { this.prevented += 1; }, stopPropagation() { this.stopped += 1; }, ...extra };
		listeners.keydown(event);
		return event;
	};
	assert.deepEqual([press("p").prevented, globalThis.document.activeElement.textContent], [1, "Paste"]);
	const space = press(" ");
	assert.deepEqual([space.prevented, space.stopped], [1, 1]);
	const up = { key: " ", prevented: 0, preventDefault() { this.prevented += 1; } };
	listeners.keyup(up);
	assert.equal(up.prevented, 1, "nor does letting go of Space press the button");
	assert.equal(press("c", { ctrlKey: true }).prevented, 0);
	assert.equal(press("Enter").prevented, 0);
	assert.equal(press(" ").prevented, 0, "Space chooses once the typing has ended");
});
