import assert from "node:assert/strict";
import test from "node:test";
import { currentView, maximumSavedViews, normalizeSavedViews, sameDefinition, viewDefinition, viewNameProblem, viewSummary, withSavedView, renamedView, updatedView, withoutView } from "./saved-views-model.js";

const southeast = { sort: "net_sales", direction: "desc", filters: [{ column: "region", operator: "equals", value: "Southeast" }] };

test("a view keeps the sort, filters, search, unique rows and hidden columns, and nothing else", () => {
	const kept = viewDefinition({ ...southeast, search: "R1", pageSize: 500, pivot: { rows: ["x"] } });
	assert.deepEqual(kept, { sort: "net_sales", direction: "desc", thenBy: [], search: "R1", searchColumns: [], filters: southeast.filters, unique: false, hidden: null });
	assert.ok(sameDefinition(southeast, { ...southeast, pageSize: 100 }), "the page size is not part of a view");
	assert.ok(!sameDefinition(southeast, { ...southeast, direction: "asc" }));
});

test("saved views are read back well formed, each name once, up to the limit", () => {
	const many = Array.from({ length: 30 }, (_, index) => ({ id: `v${index}`, name: `View ${index}`, definition: {} }));
	assert.equal(normalizeSavedViews(many).length, maximumSavedViews);
	assert.deepEqual(normalizeSavedViews([{ id: "a", name: "  East ", definition: southeast }, { id: "b", name: "east" }, { id: "", name: "No id" }, { name: 3 }, null]).map((view) => view.name), ["East"]);
	assert.deepEqual(normalizeSavedViews("nope"), []);
});

test("names must be given, short and new; a view keeps its own name when renamed", () => {
	const views = [{ id: "a", name: "Southeast DM", definition: {} }];
	assert.match(viewNameProblem(views, " "), /name/);
	assert.match(viewNameProblem(views, "southeast dm"), /already/);
	assert.equal(viewNameProblem(views, "Southeast DM", "a"), "");
	assert.match(viewNameProblem(views, "x".repeat(61)), /60/);
	assert.equal(viewNameProblem(views, "Over 30% labor"), "");
});

test("the view on screen is the one chosen while it matches, else the first that does", () => {
	const views = [{ id: "a", name: "A", definition: viewDefinition(southeast) }, { id: "b", name: "B", definition: viewDefinition(southeast) }, { id: "c", name: "All", definition: viewDefinition({}) }];
	assert.equal(currentView(views, southeast, "b").id, "b");
	assert.equal(currentView(views, southeast, "c").id, "a", "a chosen view that no longer matches");
	assert.equal(currentView(views, { ...southeast, search: "x" }), null);
});

test("saving a name already used replaces its definition; rename, update and delete", () => {
	let views = withSavedView([], { id: "a", name: "East", definition: southeast });
	views = withSavedView(views, { id: "b", name: "east", definition: {} });
	assert.equal(views.length, 1);
	assert.deepEqual(views[0].definition.filters, []);
	views = renamedView(views, "a", " Eastern ");
	assert.equal(views[0].name, "Eastern");
	views = updatedView(views, "a", southeast);
	assert.equal(views[0].definition.sort, "net_sales");
	assert.deepEqual(withoutView(views, "a"), []);
	const full = Array.from({ length: maximumSavedViews }, (_, index) => ({ id: `v${index}`, name: `V${index}`, definition: {} }));
	assert.equal(withSavedView(full, { id: "x", name: "One more", definition: {} }).length, maximumSavedViews, "no more than the limit");
});

test("a view's menu entry says what it shows", () => {
	assert.equal(viewSummary(southeast, (key) => ({ net_sales: "Net sales" })[key]), "1 filter · sorted by Net sales (descending)");
	assert.equal(viewSummary({ search: "R1", unique: true, filters: [{}, {}] }), "2 filters · search “R1” · unique rows");
	assert.equal(viewSummary({}), "all rows");
});

test("a view hides its columns again, and an older view leaves them as they are", async () => {
	const { columnsToChange, viewSummary } = await import("./saved-views-model.js");
	const noPay = { ...southeast, hidden: ["pay", "bonus"] };
	assert.deepEqual(viewDefinition(noPay).hidden, ["bonus", "pay"]);
	assert.ok(!sameDefinition(noPay, { ...southeast, hidden: ["bonus"] }), "pay shown again is not the view");
	assert.ok(sameDefinition(noPay, { ...southeast, hidden: ["pay", "bonus"] }));
	assert.ok(sameDefinition(southeast, { ...southeast, hidden: ["pay"] }), "a view saved before views kept columns still matches its rows");
	assert.deepEqual(columnsToChange(noPay, ["region"], ["region", "pay", "bonus", "net_sales"]), { show: ["region"], hide: ["pay", "bonus"].sort() });
	assert.deepEqual(columnsToChange(noPay, [], ["region", "pay"]), { show: [], hide: ["pay"] }, "a column no longer in the table is skipped");
	assert.deepEqual(columnsToChange(southeast, ["pay"], ["pay"]), { show: [], hide: [] });
	assert.match(viewSummary(noPay), /2 hidden columns/);
});

test("a view's summary calls a restricted column restricted, not hidden", () => {
	const definition = { hidden: ["net_sales", "status"] };
	assert.equal(viewSummary(definition, (key) => key, new Set(["net_sales"])), "1 hidden column · 1 restricted column");
	assert.equal(viewSummary({ hidden: ["net_sales"] }, (key) => key, new Set(["net_sales"])), "1 restricted column");
	assert.equal(viewSummary(definition), "2 hidden columns");
});

test("an out of date pivot names the view it was built from and the one Update will use", async () => {
	const { pivotViewNote } = await import("./saved-views-model.js");
	const filter = (value) => ({ search: "", searchColumns: [], filters: [{ column: "region", operator: "equals", value }] });
	const views = [{ id: "a", name: "West only", definition: { ...filter("West"), sort: "net", direction: "desc" } }, { id: "b", name: "Leaders", definition: filter("Central") }];
	assert.equal(pivotViewNote(views, filter("Central"), filter("West")), "built from view “Leaders”, and Update will use view “West only”");
	assert.equal(pivotViewNote(views, filter("Central"), filter("")), "built from view “Leaders”, and Update will use the filters now set");
	assert.equal(pivotViewNote(views, {}, filter("West")), "built from all rows, and Update will use view “West only”");
	assert.equal(pivotViewNote(views, filter("West"), filter("West")), "", "only the sort changed");
	assert.equal(pivotViewNote(views, filter("X"), filter("Y")), "", "no view is involved");
	assert.equal(pivotViewNote([], filter("X"), {}), "");
});

// hr (round 31): a view saved before a restriction never showed as the one on screen.
test("a view saved before a column was restricted is still the view on screen", () => {
	const views = [{ id: "v", name: "Full view", definition: { sort: "region", hidden: [], searchColumns: [] } }];
	const now = { sort: "region", hidden: ["pay"], searchColumns: ["region"] };
	assert.equal(currentView(views, now), null);
	assert.equal(currentView(views, now, "", ["pay"])?.name, "Full view");
});

test("a calculated column made since is left out of the views saved before it, until put in", async () => {
	// hr (round 34): it showed in every saved view, and no schedule noticed.
	const { hiddenBy, printedView, withColumnsAdded, withNewColumns } = await import("./saved-views-model.js");
	const [old, kept] = withNewColumns([{ id: "o", name: "Old", definition: viewDefinition({}) }, { id: "v", name: "Leaders", definition: viewDefinition({ hidden: ["a"] }) }], ["calc:share"]);
	assert.equal(old.definition.newer, undefined, "a view that keeps no columns has none to leave out");
	assert.deepEqual(hiddenBy(kept.definition), ["a", "calc:share"]);
	assert.ok(!sameDefinition(kept.definition, { hidden: ["a"] }), "a sheet showing it differs, so Update is offered");
	assert.ok(sameDefinition(kept.definition, { hidden: ["a", "calc:share"] }));
	assert.deepEqual(printedView(kept.definition), viewDefinition({ hidden: ["a"] }), "to a schedule the view itself is unchanged");
	assert.match(viewSummary(kept.definition, () => "Share of dept"), /without Share of dept, made since/);
	const added = withColumnsAdded(kept.definition, ["calc:share"]);
	assert.deepEqual([added.newer, added.added, hiddenBy(added)], [undefined, ["calc:share"], ["a"]]);
	const [updated] = updatedView([kept], "v", { hidden: ["a"] });
	assert.deepEqual(updated.definition, added, "Update puts it in too");
	assert.notDeepEqual(printedView(added), printedView(kept.definition), "which is a change of the view");
});
