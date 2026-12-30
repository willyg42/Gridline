// The grid's sort is a first key (sort, direction) followed by up to three
// further keys (thenBy) that settle ties. These pure helpers change that list.

export const maximumThenBy = 3;

const flip = (direction) => (direction === "asc" ? "desc" : "asc");

// sortKeys lists every key in order, first key first.
export function sortKeys({ sort, direction, thenBy = [] }) {
	return sort ? [{ column: sort, direction: direction === "desc" ? "desc" : "asc" }, ...thenBy] : [];
}

function fromKeys(keys) {
	const [first, ...rest] = keys;
	return first ? { sort: first.column, direction: first.direction, thenBy: rest } : { sort: "", direction: "asc", thenBy: [] };
}

// sortWith is Shift+click on a sort button: reverse the column if it is already a key, else add
// it after the others. It returns null when the list is full.
export function sortWith(view, column, direction) {
	const keys = sortKeys(view);
	const index = keys.findIndex((key) => key.column === column);
	if (index >= 0) return fromKeys(keys.map((key, at) => (at === index ? { ...key, direction: direction || flip(key.direction) } : key)));
	if (keys.length > maximumThenBy) return null;
	return fromKeys([...keys, { column, direction: direction || "asc" }]);
}

// sortWithout drops one key, so the next key leads.
export const sortWithout = (view, column) => fromKeys(sortKeys(view).filter((key) => key.column !== column));

// sortRank is where a column stands in the sort: rank 1 is the first key.
export function sortRank(view, column) {
	const keys = sortKeys(view);
	const index = keys.findIndex((key) => key.column === column);
	return index < 0 ? null : { rank: index + 1, direction: keys[index].direction, count: keys.length };
}

// sortArrow is the arrow shown in a column heading, numbered once there are
// several keys.
export function sortArrow(view, column) {
	const rank = sortRank(view, column);
	if (!rank) return "";
	return ` ${rank.direction === "asc" ? "↑" : "↓"}${rank.count > 1 ? rank.rank : ""}`;
}

// describeSort is the status text for a sort, such as "Region, then Net sales ↓".
export function describeSort(view, labelFor) {
	return sortKeys(view).map((key, index) => `${index ? "then " : ""}${labelFor(key.column)}${key.direction === "desc" ? " ↓" : ""}`).join(", ");
}

// customWords is the direction of a column sorted in a custom order.
export const customWords = (direction) => (direction === "desc" ? "custom order, reversed" : "custom order");

// sortChips lists the sort's keys for the chips above the grid, numbered once
// there are several, so each can be reversed or removed on its own.
export function sortChips(view, labelFor) {
	const keys = sortKeys(view);
	return keys.map((key, index) => ({
		column: key.column,
		direction: key.direction,
		text: `${keys.length > 1 ? `${index + 1}. ` : ""}${labelFor(key.column)} ${key.direction === "desc" ? "↓" : "↑"}`,
		// The chip as it is read aloud: the arrow in words.
		spoken: `${keys.length > 1 ? `${index + 1}. ` : ""}${labelFor(key.column)}, ${key.direction === "desc" ? "descending" : "ascending"}`,
		title: `Sorted ${key.direction === "desc" ? "descending" : "ascending"}${index ? `, after ${index === 1 ? "the first key" : `${index} keys`}` : ""}. Click to reverse.`,
	}));
}

// sortWords names the two directions the way other spreadsheets do for the
// column's type.
// sortPhrase is the direction inside a sentence: "smallest to largest", "A to Z".
export function sortPhrase(type, direction) {
	const words = sortWords(type)[direction];
	return /^[AZ] /.test(words) ? words : words.toLowerCase();
}

export function sortWords(type) {
	if (["number", "currency", "percent"].includes(type)) return { asc: "Smallest to largest", desc: "Largest to smallest" };
	if (["date", "timestamp", "datetime"].includes(type)) return { asc: "Oldest to newest", desc: "Newest to oldest" };
	return { asc: "A to Z", desc: "Z to A" };
}

// sortedAs is the direction this column leads the sort in, or "".
export function sortedAs(view, column) {
	const first = sortKeys(view)[0];
	return first?.column === column ? first.direction : "";
}
