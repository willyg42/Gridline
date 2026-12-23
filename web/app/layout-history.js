// Undo and redo for the column layout: which columns are hidden, their order,
// the frozen ones, the widths set by hand and the column groups. They share the stack of cell
// edits and of sorts and filters. An action is
// { label: "Column layout", domain: "layout", previous, next }.
import { state } from "./state.js";
import { editHistoryLimit, pushAction } from "./edit-history.js";

// layoutSnapshot is a copy that later changes to the layout cannot touch.
export function layoutSnapshot(layout) {
	return {
		order: [...(layout?.order || [])], hidden: [...(layout?.hidden || [])], pinned: [...(layout?.pinned || [])],
		widths: { ...(layout?.widths || {}) },
		...(layout?.groups?.length ? { groups: layout.groups.map((group) => ({ ...group, keys: [...group.keys] })) } : {}),
	};
}

export const sameLayout = (left, right) => JSON.stringify(left) === JSON.stringify(right);

// recordLayoutChange puts the change since `previous` on the undo stack. It does
// nothing when the layout ended up as it was.
export function recordLayoutChange(previous) {
	const next = layoutSnapshot(state.columnLayout);
	if (sameLayout(previous, next)) return false;
	pushAction(state.editUndo, { label: "Column layout", domain: "layout", previous, next }, editHistoryLimit);
	state.editRedo = [];
	return true;
}
