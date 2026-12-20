// The words and rules of the row comparison, apart from the page.
import { number } from "./format.js";

export const maxKeyColumns = 4;
const storageKey = (source) => `gridline:diff-keys:${source}`;

// canCompare says why a choice of key columns cannot be compared, or "" when it can.
export function canCompare(keys) {
	if (!keys.length) return "Choose the column or columns that identify a row, such as an ID.";
	if (keys.length > maxKeyColumns) return `Choose at most ${maxKeyColumns} columns to identify a row.`;
	return "";
}

const rows = (count) => `${number.format(count)} ${count === 1 ? "row" : "rows"}`;

// diffSummary says what the comparison found.
export function diffSummary(diff) {
	if (!diff.added && !diff.removed && !diff.changed) return "No rows were added, removed or changed since then.";
	const parts = [];
	if (diff.added) parts.push(`${rows(diff.added)} added`);
	if (diff.removed) parts.push(`${rows(diff.removed)} removed`);
	if (diff.changed) parts.push(`${rows(diff.changed)} changed`);
	return `${parts.join(", ")}.`;
}

// diffWarning explains a result that cannot be trusted: the chosen columns do
// not identify a row on their own, so rows could not be matched one to one.
export function diffWarning(diff) {
	if (!diff.duplicateKeys) return "";
	return `${rows(diff.duplicateKeys)} share a key with another row, so these columns do not identify a row on their own. Add a column, or treat these counts as a rough guide.`;
}

// The columns chosen last time for a table, so the choice is made once.
export function rememberedKeys(storage, source) {
	try {
		const saved = JSON.parse(storage?.getItem(storageKey(source)) || "[]");
		return Array.isArray(saved) ? saved.filter((key) => typeof key === "string") : [];
	} catch { return []; }
}

export function rememberKeys(storage, source, keys) {
	try { storage?.setItem(storageKey(source), JSON.stringify(keys)); } catch { /* not remembered */ }
}
