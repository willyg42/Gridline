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

// mergeLatest folds the newest action into the one before it, when both
// change the same kind of thing: one undo then takes back both, as arrowing
// through a menu is one choice. A pivot restyle keeps the first previous and
// the last next; cell changes keep each cell's first previous and last next.
// It says whether they were merged.
export function mergeLatest(stack) {
	const [earlier, later] = stack.slice(-2);
	if (!earlier || !later || earlier === later || earlier.domain !== later.domain) return false;
	if (later.domain === "pivotStyle") {
		stack.splice(-2, 2, { ...later, previous: earlier.previous });
		return true;
	}
	if (!Array.isArray(earlier.changes) || !Array.isArray(later.changes) || earlier.formatChanges || later.formatChanges) return false;
	const merged = new Map(earlier.changes.map((change) => [change.key, { ...change }]));
	for (const change of later.changes) {
		const before = merged.get(change.key);
		merged.set(change.key, before ? { ...before, next: change.next } : { ...change });
	}
	stack.splice(-2, 2, { ...later, changes: [...merged.values()] });
	return true;
}

// pushAction records an action, forgetting the oldest once the limit is reached.
export function pushAction(stack, action, limit = editHistoryLimit) {
	stack.push(action);
	if (stack.length > limit) stack.shift();
}
