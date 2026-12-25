// Restricted columns: a column marked restricted stays hidden, and it is left
// out of the lists that offer columns (pivot fields and values, filters,
// search, formula suggestions) until the restriction is lifted on purpose. It
// keeps a sensitive column, such as pay, from being shown or summed by
// accident. It is a workbook setting, not access control: anyone who can open
// the workbook can lift it, and Snowflake's own policies are what protect
// data.

// restrictedKeys is the set of a layout's restricted column keys.
export const restrictedKeys = (layout) => new Set(layout?.restricted || []);

// offeredColumns are the columns a list may offer: all but the restricted.
export function offeredColumns(columns, layout) {
	const restricted = restrictedKeys(layout);
	return restricted.size ? (columns || []).filter((column) => !restricted.has(column.key)) : columns || [];
}

// derivedFromRestricted are the calculated columns worked out from a
// restricted column, directly or through another calculated column: a
// compa-ratio built from pay.
export function derivedFromRestricted(calculatedColumns, layout) {
	const restricted = restrictedKeys(layout);
	if (!restricted.size) return [];
	const byKey = new Map((calculatedColumns || []).map((column) => [column.key, column]));
	const memo = new Map();
	const uses = (key, seen = new Set()) => {
		if (memo.has(key)) return memo.get(key);
		if (seen.has(key)) return false;
		seen.add(key);
		const found = (byKey.get(key)?.dependencies || []).some((dependency) => restricted.has(dependency) || uses(dependency, seen));
		memo.set(key, found);
		return found;
	};
	return (calculatedColumns || []).filter((column) => !restricted.has(column.key) && uses(column.key));
}

// derivedNote says which calculated columns are built from a restricted
// column, or "" when none are.
export function derivedNote(derived) {
	const names = (derived || []).map((column) => column.label || column.key);
	if (!names.length) return "";
	const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
	return `${list} ${names.length === 1 ? "is" : "are"} built from a restricted column.`;
}

// searchScopeWithout is the search scope once `key` is restricted. A search of
// chosen columns drops it. The table's own search (no columns chosen) covers
// its first text columns, so when it would cover this one, the scope becomes
// those columns without it. `textTypes` are the types the table's own search
// covers and `limit` how many of them it takes.
export function searchScopeWithout(searchColumns, columns, key, { textTypes, limit }) {
	if (searchColumns?.length) return searchColumns.filter((chosen) => chosen !== key);
	const automatic = (columns || []).filter((column) => !column.calculated && textTypes.has(column.type)).slice(0, limit).map((column) => column.key);
	return automatic.includes(key) ? automatic.filter((chosen) => chosen !== key) : [];
}
