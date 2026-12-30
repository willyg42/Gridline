import test from "node:test";
import assert from "node:assert/strict";
import { createAnswerCache } from "./answer-cache.js";

// A sheet of formulas, drawn again as each answer arrives, as the grid does it.
function sheetOf(count, cache, asked, tick) {
	const draw = () => {
		let missing = null;
		for (let index = 0; index < count; index += 1) if (!cache.get(index) && missing === null && !cache.isFull()) missing = index;
		return missing;
	};
	for (let step = 0; step < 5_000; step += 1) {
		tick();
		const next = draw();
		if (next === null) return true;
		asked.push(next);
		cache.set(next, { status: "ready" });
	}
	return false;
}

test("each question on screen is asked once, however many there are", () => {
	const asked = [];
	assert.equal(sheetOf(500, createAnswerCache(), asked, () => {}), true);
	assert.equal(asked.length, 500);
});

test("more than can be kept stops asking instead of asking without end", () => {
	let time = 0;
	const asked = [];
	const cache = createAnswerCache({ limit: 50, unread: 60_000, now: () => time });
	assert.equal(sheetOf(54, cache, asked, () => { time += 1_000; }), true);
	assert.deepEqual([asked.length, new Set(asked).size, cache.isFull()], [50, 50, true]);
});

test("answers nothing has read for a while make room, the longest unread first", () => {
	let time = 0;
	const cache = createAnswerCache({ limit: 3, unread: 100, now: () => time });
	for (const key of ["a", "b", "c"]) cache.set(key, { status: "ready" });
	time = 90;
	cache.get("a");
	time = 120;
	assert.equal(cache.isFull(), false);
	cache.set("d", { status: "failed" });
	assert.deepEqual(["a", "b", "c", "d"].map((key) => Boolean(cache.get(key))), [true, false, true, true]);
	assert.equal(cache.forgetUnanswered(), 1);
	assert.equal(cache.get("d"), undefined);
});
