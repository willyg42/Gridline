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

// pushAction records an action, forgetting the oldest once the limit is reached.
export function pushAction(stack, action, limit = editHistoryLimit) {
	stack.push(action);
	if (stack.length > limit) stack.shift();
}
