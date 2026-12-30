// The questions formulas have on their way to Snowflake. Each is known by the
// key its answer is kept under. Questions that differ only in a value (a
// filled column of XLOOKUP, the SUMIFS of a report) wait a moment together
// and go as one request, a batch, with a bounded list of values: each cell's
// answer is still its own.
import { formulaQuestionsChanged, registerFormulaQuestions } from "./formula-stop.js";

// Whether formulas off screen are being worked out only to add their
// questions to a batch about to go: they start no request of their own.
let ahead = false;
export const askingAhead = () => ahead;

export const queueHooks = { askAhead: null, aheadMs: 100 };

// Everything asked for formulas can be stopped together (formula-stop.js); a
// question marked `summary` is the selection's own.
const forFormula = (question) => !question.summary;

// createQuestionQueue makes one of its own for a kind of question: requests
// wait `settleMs`, and at most `maximumPending` are open at once.
//
// A question is { ask(signal), answered(answer), failed(error) }, with `moved`
// saying its view has changed since, and `batch` ({ group, limit, member,
// ask(members, signal) }) when it can go with others of its group; `ask` then
// gives an answer for each member.
export function createQuestionQueue({ settleMs, maximumPending, rerender }) {
	const pending = new Map();
	const requests = new Set();

	const drop = (request, key) => {
		request.questions.delete(key);
		if (pending.get(key) === request) pending.delete(key);
	};
	const add = (request, key, question) => {
		request.questions.set(key, question);
		pending.set(key, request);
	};
	const finish = (request) => {
		for (const key of [...request.questions.keys()]) drop(request, key);
		requests.delete(request);
		formulaQuestionsChanged();
	};
	const count = () => [...pending].filter(([key, request]) => forFormula(request.questions.get(key))).length;
	const redraw = (questions) => {
		for (const each of new Set([rerender, ...questions.map((question) => question.rerender)])) each?.();
	};

	function send(request) {
		if (request.batch && request.questions.size > 1 && request.questions.size < request.batch.limit && queueHooks.askAhead) {
			ahead = true;
			try {
				queueHooks.askAhead(() => request.questions.size < request.batch.limit);
			} finally {
				ahead = false;
			}
		}
		request.open = false;
		const waiting = [...request.questions.values()];
		// The view moved on while this waited: what would be asked now is
		// another question, and its answer must not be kept under this one.
		for (const [key, question] of [...request.questions]) if (question.moved?.()) drop(request, key);
		const questions = [...request.questions.values()];
		if (!questions.length) {
			finish(request);
			redraw(waiting);
			return;
		}
		const { signal } = request.controller;
		const asked = questions.length === 1
			? questions[0].ask(signal).then((answer) => [answer])
			: request.batch.ask(questions.map((question) => question.batch.member), signal);
		asked
			.then((answers) => {
				// Nothing at all came of a view that has changed; null is a view that cannot say.
				if (answers !== undefined && !signal.aborted) questions.forEach((question, at) => { if (answers === null || answers[at] !== undefined) question.answered(answers === null ? null : answers[at]); });
			})
			.catch((error) => { if (error.name !== "AbortError" && !signal.aborted) questions.forEach((question) => question.failed(error)); })
			.finally(() => {
				if (signal.aborted) return;
				finish(request);
				redraw(questions);
			});
	}

	const queue = {
		has: (key) => pending.has(key),
		get size() { return requests.size; },
		get questions() { return pending.size; },
		// join adds a question to a batch that has not gone yet, if there is one.
		join(key, question) {
			if (!question.batch) return false;
			for (const request of requests) {
				if (!request.open || request.batch?.group !== question.batch.group || request.questions.size >= request.batch.limit) continue;
				add(request, key, question);
				return true;
			}
			return false;
		},
		isFull: () => requests.size >= maximumPending,
		ask(key, question) {
			const request = { questions: new Map(), batch: question.batch || null, open: true, controller: new AbortController() };
			request.timer = setTimeout(() => send(request), settleMs);
			requests.add(request);
			add(request, key, question);
			formulaQuestionsChanged();
		},
		// hold marks a question another read is about to answer.
		hold(key, cancelled) {
			const request = { questions: new Map(), open: false, controller: new AbortController(), cancelled };
			requests.add(request);
			add(request, key, { summary: true });
			return () => finish(request);
		},
		// cancel gives up one question, and its request when nothing else waits for it.
		cancel(key) {
			const request = pending.get(key);
			if (!request) return;
			drop(request, key);
			if (request.questions.size) return;
			clearTimeout(request.timer);
			requests.delete(request);
			request.controller.abort();
			formulaQuestionsChanged();
			request.cancelled?.();
		},
		// cancelAll gives up every one, and says which they were.
		cancelAll() {
			const keys = [...pending.keys()];
			for (const key of keys) queue.cancel(key);
			return keys;
		},
	};
	registerFormulaQuestions({
		count,
		stop: () => { for (const [key, request] of [...pending]) if (forFormula(request.questions.get(key))) queue.cancel(key); },
	});
	return queue;
}
