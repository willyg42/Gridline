// The warehouse's answers to formulas, kept while the page is open. A cell is
// worked out again each time something arrives, so an answer that a formula on
// screen still reads must never be dropped to make room: it would be asked for
// again, push out another, and the sheet would query without end. An answer is
// therefore dropped only once nothing has read it for a while, the longest
// unread first; when every one is in use, no more are asked (isFull).
const maximumAnswers = 5_000;
const unreadMs = 60_000;

export const tooManyAnswers = `this workbook already has ${maximumAnswers.toLocaleString("en-US")} different totals and lookups worked out by Snowflake on screen, the most kept at once`;

export function createAnswerCache({ limit = maximumAnswers, unread = unreadMs, now = () => Date.now() } = {}) {
	// In the order they were last read, the longest unread first.
	const answers = new Map();
	const makeRoom = () => {
		for (const [key, kept] of answers) {
			if (answers.size < limit || now() - kept.read < unread) return;
			answers.delete(key);
		}
	};
	return {
		get(key) {
			const kept = answers.get(key);
			if (!kept) return undefined;
			kept.read = now();
			answers.delete(key);
			answers.set(key, kept);
			return kept.answer;
		},
		set(key, answer) {
			answers.delete(key);
			makeRoom();
			answers.set(key, { answer, read: now() });
		},
		isFull() {
			if (answers.size >= limit) makeRoom();
			return answers.size >= limit;
		},
		delete: (key) => answers.delete(key),
		clear: () => answers.clear(),
		// forgetUnanswered drops what was not answered, to be asked again; how many.
		forgetUnanswered() {
			const before = answers.size;
			for (const [key, { answer }] of answers) if (answer.status !== "ready") answers.delete(key);
			return before - answers.size;
		},
	};
}
