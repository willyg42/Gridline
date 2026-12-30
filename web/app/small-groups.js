// Hiding small groups: a pivot may hide every figure worked out from fewer
// rows than a limit, and those that would give one away. The server does it,
// and sends marks in place of the values (internal/model/small_groups.go);
// this is what the page says of them, and the panel's two controls.
import { isHidden, tupleKey } from "./globals.js";

export const defaultHideBelow = 5;
const fewest = 2;
const most = 1000;

// cleanHideBelow is a limit as typed: a whole number the server takes, or the
// usual one.
export function cleanHideBelow(value) {
	const below = Number(value);
	return Number.isInteger(below) && below >= fewest ? Math.min(below, most) : defaultHideBelow;
}

const counted = (count, one, many) => `${Number(count).toLocaleString("en-US")} ${count === 1 ? one : many}`;

// hiddenGroupsText is the banner's statement of the rule and what it hid.
// `also` is a compared table that hid some of its own, or "".
export function hiddenGroupsText(hidden, also = "") {
	if (!hidden?.below) return "";
	const small = hidden.small || 0;
	const more = hidden.also || 0;
	const what = [
		small ? `${counted(small, "value shows", "values show")} <${hidden.below}` : "",
		more ? `${counted(more, small ? "more shows" : "value shows", small ? "more show" : "values show")} "hidden", as ${more === 1 ? "it" : "they"} would give a small group away` : "",
	].filter(Boolean).join(", and ");
	return `groups of fewer than ${hidden.below} rows are hidden: ${what || "there are none"}${also ? `. ${also} hides its own small groups too` : ""}`;
}

// hiddenTitle says what a mark in a cell stands for.
export function hiddenTitle(mark, below = defaultHideBelow) {
	return mark === "hidden" ? "Hidden: with the other figures shown, it would give a small group away" : `Hidden: worked out from fewer than ${String(mark).slice(1) || below} rows`;
}

// hiddenRowsText is said as the rows behind a hidden figure open: hiding is of
// the pivot's figures, not of the rows a person may read.
export const hiddenRowsText = (below) => `This figure is hidden in the pivot (groups of fewer than ${below} rows). Its rows are shown because your own access to the table includes them; share them with care.`;

// hiddenAt is the mark of the figures at a path of the pivot, or "".
export function hiddenAt(matrix, path) {
	const at = (fields) => (path || []).filter((step) => fields.includes(step.dimension)).map((step) => step.value);
	const row = at(matrix?.rowFields || []);
	const column = at(matrix?.columnFields || []);
	const both = `${tupleKey(row)}\u001f${tupleKey(column)}`;
	const values = !row.length && !column.length ? matrix?.grandTotal
		: !column.length ? matrix.rowTotals?.get(tupleKey(row)) || matrix.parentTotals?.get(tupleKey(row))
		: !row.length ? matrix.columnTotals?.get(tupleKey(column))
		: matrix.cells?.get(both) || matrix.parentCells?.get(both);
	return Object.entries(values || {}).find(([key, value]) => key.includes("__aggregate__") && isHidden(value))?.[1] || "";
}

// smallGroupsOffer is the one sentence that offers to hide small groups, or ""
// when there is no reason to: the pivot hides them already, or touches no
// restricted column and, when it is about to be emailed (`small`), has no
// average, median or largest value of a few rows.
export function smallGroupsOffer({ pivot, restricted = false, small = 0 }) {
	if (!pivot || pivot.hideBelow) return "";
	if (small > 0) return `${counted(small, "figure here is", "figures here are")} worked out from fewer than ${defaultHideBelow} rows, so one person's or one record's value could be read from ${small === 1 ? "it" : "them"}; small groups can be hidden`;
	return restricted ? "This pivot uses a restricted column, so its small groups can be hidden too" : "";
}

// syncHideSmall shows a draft's choice in the panel.
export function syncHideSmall(box, input, draft) {
	if (!box || !input) return;
	box.checked = Boolean(draft.hideBelow);
	if (draft.hideBelow) input.value = String(draft.hideBelow);
	else if (!input.value) input.value = String(defaultHideBelow);
}

// registerHideSmall wires the panel's box and its number: changing the number
// alone turns nothing on.
export function registerHideSmall(box, input, draftOf, changed) {
	box?.addEventListener("change", () => {
		const draft = draftOf();
		if (!draft) return;
		if (box.checked) draft.hideBelow = cleanHideBelow(input.value);
		else delete draft.hideBelow;
		syncHideSmall(box, input, draft);
		changed();
	});
	input?.addEventListener("change", () => {
		const draft = draftOf();
		input.value = String(cleanHideBelow(input.value));
		if (!draft?.hideBelow || draft.hideBelow === Number(input.value)) return;
		draft.hideBelow = Number(input.value);
		changed();
	});
}
