// A schedule and the saved view it was made from, without the page: whether
// that view has changed since, and what a schedule would send once another
// view or pivot takes the place of the one it has, in plain words. Pure
// functions over plain data.
import { describeFilter, groupedFilters } from "./filter-model.js";
import { sortKeys } from "./sort-model.js";
import { viewDifferences } from "./scheduled-exports-model.js";

const list = (value) => (Array.isArray(value) ? value : []);
export const listed = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// viewStanding says how the saved view a part of a schedule was made from
// stands now: { status, view, sheet, table }. `status` is "" for a part made
// from no saved view, "elsewhere" when its worksheet is not in this workbook,
// "deleted", "changed" or "same". A view deleted and saved again under its
// name is that view. `printOf` fingerprints a view's definition.
export async function viewStanding(origin, worksheets, viewsOf, printOf) {
	const made = origin?.view;
	if (!made) return { status: "" };
	const sheet = list(worksheets).find((each) => each.id === origin.origin);
	const tables = list(sheet?.objects).filter((object) => object.type === "connectedTable");
	if (!tables.length) return { status: "elsewhere" };
	const all = tables.flatMap((table) => viewsOf(table).map((view) => ({ view, table })));
	const found = all.find(({ view }) => view.id === made.id) || all.find(({ view }) => view.name.toLowerCase() === made.name.toLowerCase());
	if (!found) return { status: "deleted", sheet };
	return { status: (await printOf(found.view.definition)) === made.print ? "same" : "changed", sheet, ...found };
}

// changedFormulas are the calculated columns both write whose formula differs:
// the view is the same, but what it shows in them is not. A formula of a
// column the schedule does not write is no difference.
export function changedFormulas(scheduled, current) {
	const formulas = new Map(list(current?.calculatedColumns).map((column) => [column.key, column.expression]));
	const written = new Set(list(scheduled?.columns));
	return list(scheduled?.calculatedColumns).filter((column) => written.has(column.key) && formulas.has(column.key) && formulas.get(column.key) !== column.expression).map((column) => column.name || column.key);
}

// conditionText is one filter in a sentence: "Region is West".
function conditionText(filter, column) {
	const label = column?.label || filter.column;
	const words = describeFilter(filter, column).slice(label.length + 1);
	const said = words.replace(/^Equals/, "is").replace(/^Does not equal/, "is not");
	if (said !== words) return `${label} ${said}`;
	const verb = /^(Is|Contains|Does|Starts|Ends)\b/.test(words) ? "" : "is ";
	return `${label} ${verb}${words.charAt(0).toLowerCase()}${words.slice(1)}`;
}

// rowsText says which rows a definition keeps: "Region is West and Status is
// Closed", or "" for every row. `columnOf` gives a column ({ label, type }) and
// `withheld` says of one that its filters' values are not told.
export function rowsText(query, columnOf, { withheld = () => false, search = true } = {}) {
	const groups = groupedFilters([...list(query.filters), ...list(query.pivotFilters)]).map(({ logic, entries }) => {
		const parts = entries.map(({ filter }) => (withheld(filter.column) ? `${columnOf(filter.column)?.label || filter.column} passes its filter (value not kept)` : conditionText(filter, columnOf(filter.column))));
		const text = parts.join(logic === "or" ? " or " : " and ");
		return logic === "or" && parts.length > 1 ? `(${text})` : text;
	});
	const only = groups.length === 1 ? groups[0].replace(/^\((.*)\)$/, "$1") : groups.join(" and ");
	const found = !query.search ? "" : search && !list(query.searchColumns).some(withheld) ? `a search finds “${query.search}”` : "a search finds them";
	return [only, found].filter(Boolean).join(" and ");
}

// sortText is how a view's rows are sorted, or "".
export const sortText = (query, labelOf) => sortKeys(query).map((key) => `${labelOf(key.column)}${key.direction === "desc" ? " (descending)" : ""}`).join(", then ");

const rowsOf = (request) => request.pivot || request;
const valueNames = (request, labelOf) => {
	const named = list(request.pivotOptions?.values).map((value) => value.name).filter(Boolean);
	return named.length ? named : list(request.pivot?.measures).map((measure, index) => list(request.measureNames)[index] || `${measure.function} of ${measure.column ? labelOf(measure.column) : "rows"}`);
};

// replacementChanges are what changes when a schedule sends `after` instead of
// `before`, both export definitions: { kind, before, after } in words, kind
// being rows, added, gone, order, sort, unique, rowFields, columnFields,
// values, or other (`text`, as viewDifferences names it: `differences`).
export function replacementChanges(before, after, { labelOf = (key) => key, columnOf = (key) => ({ label: key }), withheld, search = true, differences = viewDifferences(before, after, labelOf) } = {}) {
	const changes = [];
	const told = (kind, was, is) => { if (was !== is) changes.push({ kind, before: was, after: is }); };
	if (Boolean(before.pivot) !== Boolean(after.pivot)) return [{ kind: "other", text: after.pivot ? "a pivot instead of rows" : "rows instead of a pivot" }];
	const rows = (request) => rowsText(rowsOf(request), columnOf, { withheld, search });
	told("rows", rows(before), rows(after));
	// Two filters that read the same, as one whose value is not told: said all the same.
	if (!changes.length && list(differences).some((text) => ["filters", "search", "its filters", "its search"].includes(text))) changes.push({ kind: "other", text: "its filters or search" });
	if (after.pivot) {
		const fields = (request, part) => listed(list(request.pivot[part]).map(labelOf));
		told("rowFields", fields(before, "rows"), fields(after, "rows"));
		told("columnFields", fields(before, "columns"), fields(after, "columns"));
		const values = [before, after].map((request) => listed(valueNames(request, labelOf)));
		if (list(differences).includes("its values")) changes.push({ kind: "values", before: values[0], after: values[1] });
		for (const text of differences || ["how its file is written"]) if (!["its row fields", "its column fields", "its values", "its filters", "its search"].includes(text)) changes.push({ kind: "other", text });
		return changes;
	}
	const added = list(after.columns).filter((key) => !list(before.columns).includes(key));
	const gone = list(before.columns).filter((key) => !list(after.columns).includes(key));
	if (added.length) changes.push({ kind: "added", before: "", after: listed(added.map(labelOf)) });
	if (gone.length) changes.push({ kind: "gone", before: "", after: listed(gone.map(labelOf)) });
	told("sort", sortText(before, labelOf), sortText(after, labelOf));
	if (Boolean(before.unique) !== Boolean(after.unique)) changes.push({ kind: "unique", before: Boolean(before.unique), after: Boolean(after.unique) });
	for (const text of differences || ["how its file is written"]) if (["column order", "calculated columns", "conditional formatting", "columns searched", "how its file is written"].includes(text)) changes.push({ kind: "other", text });
	return changes;
}

const start = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// replacementLines say them before they happen, a sentence each; `name` is
// what the schedule, or its sheet, is called.
export function replacementLines(changes, name) {
	// "Too" only beside a change said in a sentence of its own.
	const too = changes.some(({ kind }) => kind !== "other") ? " too" : "";
	return changes.map(({ kind, before, after, text }) => {
		switch (kind) {
			case "rows":
				if (!after) return `${name} would send every row, no longer only rows where ${before}.`;
				return `${name} would send only rows where ${after}. Now it sends ${before ? `rows where ${before}` : "every row"}.`;
			case "added": return `It would also send ${after}.`;
			case "gone": return `It would leave out ${after}, which it sends now.`;
			case "sort": return after ? `It would be sorted by ${after}${before ? `, not by ${before}` : ""}.` : `It would no longer be sorted by ${before}.`;
			case "unique": return after ? "It would send each combination of its columns once." : "It would send every row, not each combination once.";
			case "rowFields": return after ? `Its rows would be ${after}${before ? `, not ${before}` : ""}.` : `It would have no row field: now its rows are ${before}.`;
			case "columnFields": return after ? `Its columns would be ${after}${before ? `, not ${before}` : ""}.` : `It would have no column field: now its columns are ${before}.`;
			case "values": return before === after ? `How it shows ${after} would change.` : `It would show ${after}, not ${before}.`;
			default: return `Changed${too}: ${start(text)}.`;
		}
	});
}

// replacementHistory says them in a few words, for the change history.
export function replacementHistory(changes) {
	return changes.map(({ kind, before, after, text }) => {
		switch (kind) {
			case "rows": return after ? `now only rows where ${after}` : "now every row";
			case "added": return `with ${after}`;
			case "gone": return `without ${after}`;
			case "sort": return after ? `sorted by ${after}` : "not sorted";
			case "unique": return after ? "each combination once" : "every row, not each combination once";
			case "rowFields": return after ? `rows by ${after}` : "no row field";
			case "columnFields": return after ? `columns by ${after}` : "no column field";
			case "values": return before === after ? `${after} shown another way` : `showing ${after}`;
			default: return `${text} changed`;
		}
	}).join("; ");
}

// losesRows says that a pivot was grouped into rows and no longer is: what is
// left is one line without a label.
export const losesRows = (before, after) => Boolean(before?.pivot && list(before.pivot.rows).length && after && !list(after.pivot?.rows).length);
