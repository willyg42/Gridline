import test from "node:test";
import assert from "node:assert/strict";
import { noRowsView } from "./no-rows-model.js";

test("an empty result lists the search and each filter that narrowed it", () => {
	const view = noRowsView({ search: "zz", filters: [{ column: "region", operator: "equals", value: "Mars" }], columns: [{ key: "region", label: "Region", type: "text" }] });
	assert.equal(view.title, "No rows match");
	assert.equal(view.detail, "No rows meet the search and filter. Remove one, or clear them all.");
	assert.deepEqual(view.items.map((item) => item.kind), ["search", "filter"]);
	assert.equal(view.items[0].text, "Search: “zz”");
	assert.match(view.items[1].text, /Region/);
	assert.equal(view.items[1].index, 0);
	assert.equal(view.canClear, true);
});

test("several filters are counted, and a table with nothing narrowing it is just empty", () => {
	const filters = [{ column: "a", operator: "is_blank" }, { column: "b", operator: "is_blank" }];
	assert.equal(noRowsView({ filters }).detail, "No rows meet the 2 filters. Remove one, or clear them all.");
	assert.deepEqual(noRowsView({}), { title: "This table has no rows", detail: "Snowflake returned no rows for this table.", items: [], canClear: false });
});
