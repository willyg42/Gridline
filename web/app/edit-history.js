// Helpers for the undo and redo stacks of cell edits. An action is
// { label, domain, changes: [{ key, previous, next }] }.

export const editHistoryLimit = 100;

export function sameOverlay(left, right) {
	return JSON.stringify(left) === JSON.stringify(right);
}

// effectiveChanges drops changes that would not alter anything.
export function effectiveChanges(changes) {
	return changes.filter((change) => !sameOverlay(change.previous, change.next));
}

// Each worksheet has steps of its own; this is the order all were made in.
const order = new WeakMap();
let made = 0;

// replaceLast puts one step in place of the last two, made when the later was.
function replaceLast(stack, step) {
	order.set(step, order.get(stack.at(-1)));
	stack.splice(-2, 2, step);
}

// mergeLatest folds the newest action into the one before it, when both
// change the same kind of thing: one undo then takes back both, as arrowing
// through a menu is one choice. A pivot restyle keeps the first previous and
// the last next; cell changes keep each cell's first previous and last next.
// It says whether they were merged.
export function mergeLatest(stack) {
	const [earlier, later] = stack.slice(-2);
	if (!earlier || !later || earlier === later || earlier.domain !== later.domain) return false;
	if (later.domain === "pivotStyle") {
		replaceLast(stack, { ...later, previous: earlier.previous });
		return true;
	}
	if (!Array.isArray(earlier.changes) || !Array.isArray(later.changes) || earlier.formatChanges || later.formatChanges) return false;
	const merged = new Map(earlier.changes.map((change) => [change.key, { ...change }]));
	for (const change of later.changes) {
		const before = merged.get(change.key);
		merged.set(change.key, before ? { ...before, next: change.next } : { ...change });
	}
	replaceLast(stack, { ...later, changes: [...merged.values()] });
	return true;
}

// lastStepOf finds the step made last among several worksheets' steps, given
// as [worksheet, steps] pairs: { sheet, action }, or null.
export function lastStepOf(stacks) {
	const last = stacks.map(([sheet, steps]) => ({ sheet, action: steps?.at(-1) })).filter(({ action }) => action);
	return last.sort((left, right) => (order.get(right.action) || 0) - (order.get(left.action) || 0))[0] || null;
}

// pushAction records an action, forgetting the oldest once the limit is reached.
export function pushAction(stack, action, limit = editHistoryLimit) {
	order.set(action, made += 1);
	stack.push(action);
	if (stack.length > limit) stack.shift();
}
