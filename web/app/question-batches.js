// Which formula questions can go to Snowflake together (see question-queue.js):
// lookups of one kind of value in the same column with the same columns given
// back, and totals of the same columns that differ in their conditions. The
// limits are the server's.
const maximumValues = 500;
const maximumTotals = 100;

// lookupBatch is a lookup's place in a batch. `scope` names everything it
// depends on but the value, and `ask` sends a question.
export function lookupBatch(scope, { value, ...question }, ask) {
	// A row's place is asked one value at a time.
	if (question.position || (typeof value !== "string" && !Number.isFinite(value))) return null;
	return {
		group: JSON.stringify(["lookup", typeof value, question, scope()]),
		limit: maximumValues,
		member: value,
		ask: (values, signal) => ask({ ...question, values }, signal).then(answersOf),
	};
}

// totalsBatch is the same for a conditional total.
export function totalsBatch(scope, when, ask) {
	return {
		group: JSON.stringify(["totals", scope()]),
		limit: maximumTotals,
		member: when,
		ask: (each, signal) => ask(each, signal).then(answersOf),
	};
}

// answersOf is the answers to a batch in order; undefined for a view that has
// changed since, and null for one that cannot say.
function answersOf(answer) {
	if (answer === undefined) return undefined;
	return answer && !answer.unavailable && Array.isArray(answer.each) ? answer.each : null;
}
