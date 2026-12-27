import test from "node:test";
import assert from "node:assert/strict";
import { onSettledChange } from "./typed-select.js";

function list() {
	const listeners = {};
	return {
		value: "",
		addEventListener: (type, listener) => { listeners[type] = listener; },
		send: (type, event = {}) => listeners[type]?.(event),
	};
}

// supply (round 27): typing "Week" in the date grouping chose Week at "W",
// redrew the panel, and "e" then began a new word: Exact date.
test("typing a name acts once, on the option it ends on", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	let clock = 0;
	const select = list();
	const acted = [];
	onSettledChange(select, (value) => acted.push(value), { now: () => clock });
	for (const [key, value] of [["W", "week"], ["e", "week"], ["e", "week"], ["k", "week"]]) {
		select.send("keydown", { key });
		if (select.value !== value) {
			select.value = value;
			select.send("change");
		}
		clock += 500;
		t.mock.timers.tick(500);
		assert.deepEqual(acted, [], "nothing is redrawn while the word is typed");
	}
	t.mock.timers.tick(900);
	assert.deepEqual(acted, ["week"]);
	select.send("blur");
	assert.deepEqual(acted, ["week"], "once");
});

test("a mouse choice or an arrow acts at once, and leaving the list settles a typed one", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const select = list();
	const acted = [];
	onSettledChange(select, (value) => acted.push(value), { now: () => 5000 });
	select.value = "month";
	select.send("keydown", { key: "ArrowDown" });
	select.send("change");
	assert.deepEqual(acted, ["month"]);
	select.send("keydown", { key: "q" });
	select.value = "quarter";
	select.send("change");
	assert.deepEqual(acted, ["month"]);
	select.send("blur");
	assert.deepEqual(acted, ["month", "quarter"]);
});
