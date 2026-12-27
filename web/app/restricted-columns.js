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

// restrictedReached are the restricted column keys a formula reads, given the
// keys it names (`dependencies`): directly, or through a calculated column
// worked out from one. A formula such as =[Pay]*1 would show pay again.
export function restrictedReached(dependencies, calculatedColumns, layout) {
	const restricted = restrictedKeys(layout);
	if (!restricted.size) return [];
	const byKey = new Map((calculatedColumns || []).map((column) => [column.key, column]));
	const reached = new Set();
	const seen = new Set();
	const visit = (key) => {
		if (seen.has(key)) return;
		seen.add(key);
		if (restricted.has(key)) reached.add(key);
		for (const dependency of byKey.get(key)?.dependencies || []) visit(dependency);
	};
	for (const key of dependencies || []) visit(key);
	return [...reached];
}

// restrictedFormulaNote is the warning under a formula that reads a
// restricted column (`labels`, their names), or "" when it reads none.
// `exposure` is how much of it the formula shows (formula-exposure.js).
export function restrictedFormulaNote(labels, exposure = "result") {
	if (!labels?.length) return "";
	const list = labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
	const one = labels.length === 1;
	const uses = `Uses ${list}, ${one ? "a restricted column" : "restricted columns"}`;
	const its = one ? "its" : "their";
	if (exposure === "own") return `${uses}, and gives back ${its} own values: this column would show again what the restriction hides.`;
	if (exposure === "near") return `${uses}: ${its} own values can be worked back from what this column shows.`;
	if (exposure === "some") return `${uses}: in some rows this column can show ${its} own values exactly, such as a number that is already round, a short text, or a group of one row.`;
	return `${uses}: this column would show a result worked out from ${one ? "it" : "them"}, such as a rank, a band or a total, not ${its} own values. A group of one row shows that row's value.`;
}

// takeOutLabel is the Restrict dialog's tick box: which schedules the column
// is taken out of, and that the columns built from it (`built`, their names)
// go too.
export function takeOutLabel(schedules, built = []) {
	const from = schedules.length === 1 ? schedules[0] : `${schedules.length} scheduled exports`;
	const what = !built.length ? "it" : built.length > 3 ? `it, and the ${built.length} columns built from it,` : `it, and ${built.length === 1 ? `${built[0]}, which is` : `${built.slice(0, -1).join(", ")} and ${built.at(-1)}, which are`} built from it,`;
	return `Take ${what} out of ${from} too, from the next run`;
}

// derivedNote says which calculated columns are built from a restricted
// column, or "" when none are.
export function derivedNote(derived) {
	const names = (derived || []).map((column) => column.label || column.name || column.key);
	if (!names.length) return "";
	const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
	return `${list} ${names.length === 1 ? "is" : "are"} built from a restricted column.`;
}

// searchScopeWithout is the search scope once `key` is restricted, always
// columns named one by one: no columns named means the table's own search,
// which the browser cannot see all of (an operator may set it to any
// columns), so it could still match the restricted one. A search of chosen
// columns drops it; with none left, or none chosen, the scope is the table's
// first text columns without the restricted ones, or its first columns of any
// type when no text column is left. `textTypes` are the types
// the table's own search covers, `limit` how many it takes, and `restricted`
// the keys already restricted.
export function searchScopeWithout(searchColumns, columns, key, { textTypes, limit, restricted = new Set() }) {
	const left = (searchColumns || []).filter((chosen) => chosen !== key);
	if (left.length) return left;
	const allowed = (columns || []).filter((column) => !column.calculated && column.key !== key && !restricted.has(column.key));
	const text = allowed.filter((column) => textTypes.has(column.type));
	return (text.length ? text : allowed).slice(0, limit).map((column) => column.key);
}

// A restriction covers the table, not one sheet: every sheet of the workbook
// that shows the same source keeps the column restricted, a new one included.
const tablesOn = (worksheets, source, except) => (source ? (worksheets || []).flatMap((sheet) => (sheet.objects || []).filter((object) => object.type === "connectedTable" && object !== except && object.source === source)) : []);

// sharedRestrictions is the columns restricted on any table of the workbook
// that shows `source`, other than `except`.
export function sharedRestrictions(worksheets, source, except = null) {
	return new Set(tablesOn(worksheets, source, except).flatMap((table) => table.columnLayout?.restricted || []));
}

// withSharedRestrictions is `layout` with `keys` restricted (and so hidden)
// too, or null when it already restricts them all.
export function withSharedRestrictions(layout, keys) {
	const restricted = layout?.restricted || [];
	const missing = [...keys].filter((key) => !restricted.includes(key));
	if (!missing.length) return null;
	return { ...layout, hidden: [...new Set([...(layout?.hidden || []), ...missing])], restricted: [...restricted, ...missing] };
}

// restrictAcross restricts `key` (or lifts its restriction) on every other
// table showing `source`. A table that restricts it anew forgets the pages it
// had read, which held the column, so it reads them again without it; a
// lifted column stays hidden there until it is shown, as on this sheet.
export function restrictAcross(worksheets, source, key, restrict, except = null) {
	for (const table of tablesOn(worksheets, source, except)) {
		const layout = table.columnLayout;
		if (restrict) {
			const next = withSharedRestrictions(layout, [key]);
			if (!next) continue;
			table.columnLayout = next;
			table.runtime = null;
		} else if (layout?.restricted?.includes(key)) {
			const restricted = layout.restricted.filter((restrictedKey) => restrictedKey !== key);
			table.columnLayout = { ...layout, restricted };
			if (!restricted.length) delete table.columnLayout.restricted;
		}
	}
}

// schedulesSending are the parts of saved schedules (a schedule's own
// export, sheet null, or a sheet of its pack, by index) over `source` that
// still write one of `keys`: a column restricted after they were scheduled.
// A view lists it among its columns; a pivot uses it as a field, a value or
// a filter. Each part says which, as a view's column can be taken out and a
// pivot's cannot without changing what it reports.
export function schedulesSending(schedules, source, keys) {
	const wanted = new Set(keys);
	const parts = [];
	for (const schedule of schedules || []) {
		const all = [{ sheet: null, request: schedule.request }, ...(schedule.sheets || []).map((part, index) => ({ sheet: index, name: part.name, request: part.request }))];
		for (const { sheet, name, request } of all) {
			const pivot = request?.pivot;
			if ((pivot?.source || request?.source) !== source) continue;
			const filters = [...(pivot?.filters || request?.filters || []), ...(pivot?.pivotFilters || [])];
			const used = pivot
				? [...(pivot.rows || []), ...(pivot.columns || []), ...(pivot.measures || []).map((measure) => measure.column), ...filters.map((filter) => filter.column)].map((key) => String(key || "").split("@")[0])
				: [...(request.columns || [])];
			if (used.some((key) => wanted.has(key))) parts.push({ schedule, sheet, name: name || schedule.name, pivot: Boolean(pivot), request });
		}
	}
	return parts;
}

// withoutColumns is a view's export request with `keys` taken out of its
// columns, and its sort by one of them dropped.
export function withoutColumns(request, keys) {
	const gone = new Set(keys);
	const kept = { ...request, columns: (request.columns || []).filter((key) => !gone.has(key)) };
	if (gone.has(kept.sort)) {
		delete kept.sort;
		delete kept.direction;
	}
	if (kept.thenBy) kept.thenBy = kept.thenBy.filter((key) => !gone.has(key.column));
	return kept;
}

// withRestrictedNamed is a schedule's export request once `key`, a column
// restricted since, is taken out of it: its file's record and email then
// name it among the restricted columns left out.
export function withRestrictedNamed(request, key) {
	const named = request.restrictedColumns || [];
	if (!key || named.includes(key)) return request;
	return { ...request, restrictedColumns: [...named, key], restrictedLeftOut: (request.restrictedLeftOut || 0) + 1 };
}

// schedulesNote is the toast after restricting `label` when saved schedules
// still send it, or "" when none do.
export function schedulesNote(label, parts) {
	const names = [...new Set(parts.map((part) => part.schedule.name))];
	if (!names.length) return "";
	const shown = names.length > 6 ? [...names.slice(0, 5), `${names.length - 5} more`] : names;
	const which = names.length === 1 ? `the scheduled export ${names[0]} still sends it` : `the scheduled exports ${shown.slice(0, -1).join(", ")} and ${shown.at(-1)} still send it`;
	return `Restricted ${label}, but ${which}`;
}
