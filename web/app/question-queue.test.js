import assert from "node:assert/strict";
import test from "node:test";
import { createQuestionQueue, queueHooks } from "./question-queue.js";

const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

function setUp({ limit = 3, maximumPending = 2, answer = (member) => member * 10, moved = () => false } = {}) {
	const requests = [];
	const got = {};
	let drawn = 0;
	const queue = createQuestionQueue({ settleMs: 5, maximumPending, rerender: () => { drawn += 1; } });
	const ask = (member, group = "a") => {
		const question = {
			moved: () => moved(member),
			ask: async () => { requests.push(member); return answer(member); },
			answered: (value) => { got[member] = value; }, failed: (error) => { got[member] = error.message; },
			batch: { group, limit, member, ask: async (members) => { requests.push(members); return answer(1) === null ? null : members.map(answer); } },
		};
		const key = `${group}${member}`;
		if (queue.join(key, question)) return "joined";
		if (queue.isFull()) return "full";
		queue.ask(key, question);
		return "asked";
	};
	return { queue, requests, got, ask, drawn: () => drawn };
}

test("questions of one group go in one request up to its limit, each with its own answer", async () => {
	const { requests, got, ask, drawn, queue } = setUp();
	assert.deepEqual([1, 2, 3, 4].map((member) => ask(member)), ["asked", "joined", "joined", "asked"]);
	assert.equal(ask(9, "b"), "full", "two requests at most");
	assert.ok(queue.has("a3"));
	await wait();
	assert.deepEqual(requests, [[1, 2, 3], 4], "one by itself is asked as itself");
	assert.deepEqual(got, { 1: 10, 2: 20, 3: 30, 4: 40 });
	assert.deepEqual([queue.size, queue.questions, drawn()], [0, 0, 2], "the sheet is drawn once for each request");
});

test("a batch asks only for what is still wanted, and says for all when there is no answer", async () => {
	const { requests, got, ask } = setUp({ moved: (member) => member === 2, answer: () => null });
	[1, 2, 3].forEach((member) => ask(member));
	await wait();
	assert.deepEqual(requests, [[1, 3]]);
	assert.deepEqual(got, { 1: null, 3: null });
});

test("formulas off screen fill a batch that has room, and one question alone looks for none", async (t) => {
	const { requests, ask } = setUp();
	t.after(() => { queueHooks.askAhead = null; });
	let looked = 0;
	queueHooks.askAhead = (room) => { looked += 1; for (let member = 5; room(); member += 1) ask(member); };
	ask(1);
	await wait();
	assert.equal(looked, 0);
	[1, 2].forEach((member) => ask(member));
	await wait();
	assert.deepEqual(requests, [1, [1, 2, 5]]);
});

test("giving everything up stops the requests and leaves no answer", async () => {
	const { queue, got, ask, requests } = setUp();
	[1, 2].forEach((member) => ask(member));
	assert.deepEqual(queue.cancelAll(), ["a1", "a2"]);
	await wait();
	assert.deepEqual([requests, got, queue.size], [[], {}, 0]);
});
