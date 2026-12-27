import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ forgetDistinct, manyValuesWarning, noteDistinct, noteListedValues, notePivotGroups, uncheckedField, uncheckedWarning }] = await loadBrowserModules(["./unique-fields.js"]);
const columns = [{ key: "ORDER_ID", label: "Order ID" }, { key: "REGION", label: "Region" }];
const warning = (draft, options = {}) => manyValuesWarning("T", draft, { columns, cells: "500", ...options });

test("a pivot by a column known to be nearly unique is warned about before Update", (t) => {
	t.after(forgetDistinct);
	const draft = { rows: ["REGION", "ORDER_ID"], columns: [] };
	assert.equal(warning(draft), "", "nothing is known, so nothing is said");
	noteDistinct("T", "ORDER_ID", { distinct: 1_190_000_000, rows: 1_248_395_172 });
	assert.match(warning(draft), /^Order ID has about 1\.2 billion different values, nearly one for each row\. .* first 500 cells/);
	assert.match(warning({ rows: [], columns: ["ORDER_ID"] }), /^Order ID/);
	assert.equal(manyValuesWarning("OTHER", draft, { columns }), "", "another table's column");
	assert.equal(warning(draft, { filters: [{ column: "ORDER_ID", operator: "in_list" }] }), "", "a filter on it may leave few");
	noteDistinct("T", "ORDER_ID", { distinct: 40, rows: 40 });
	assert.notEqual(warning(draft), "", "statistics under a filter saw fewer");
});

test("few values, and dates grouped by month, are not warned about", (t) => {
	t.after(forgetDistinct);
	noteDistinct("T", "REGION", { distinct: 6, rows: 1_248_395_172 });
	noteDistinct("T", "DAY", { distinct: 1_000_000, rows: 1_248_395_172 });
	assert.equal(warning({ rows: ["REGION", "DAY@month"], columns: [] }), "");
	assert.match(warning({ rows: ["DAY"], columns: [] }), /about 1 million different values\. A pivot/, "many, though not one for each row");
});

test("a list whose commonest values have one row each, and a pivot cut off, tell it too", (t) => {
	t.after(forgetDistinct);
	const once = { truncated: true, values: [{ value: "a", count: 1 }, { value: "b", count: 1 }] };
	noteListedValues("T", "ORDER_ID", { ...once, truncated: false }, { rows: 5_000_000 });
	noteListedValues("T", "ORDER_ID", once, { search: "a", rows: 5_000_000 });
	assert.equal(warning({ rows: ["ORDER_ID"] }), "", "a whole list or a search says nothing of the rest");
	noteListedValues("T", "ORDER_ID", once, { rows: 5_000_000 });
	assert.match(warning({ rows: ["ORDER_ID"] }), /5 million/);
	notePivotGroups("T", { rows: ["REGION", "ORDER_ID"], columns: [] }, { leaf: { groups: 900_000 } });
	assert.equal(warning({ rows: ["REGION"] }), "", "two fields' groups are neither's");
	notePivotGroups("T", { rows: ["REGION"], columns: [] }, { leaf: { groups: 900_000 } });
	assert.match(warning({ rows: ["REGION"] }), /^Region has about 900,000 different values/);
});

// scale (round 29): nothing was said of an order number until statistics had been read.
test("a field whose loaded values all differ is said to look nearly unique, and not checked", (t) => {
	t.after(forgetDistinct);
	const rows = Array.from({ length: 250 }, (_, index) => ({ ORDER_ID: `ORD-${String(index + 1).padStart(10, "0")}`, STORE: `R${1001 + index * 37}`, REGION: "West" }));
	const look = (field, options = {}) => uncheckedField("T", { rows: [field], columns: [] }, { columns, rows, tableRows: 1_248_395_172, ...options });
	assert.deepEqual(look("ORDER_ID"), { column: "ORDER_ID", label: "Order ID", seen: 250 });
	assert.equal(uncheckedWarning(look("ORDER_ID")), "Order ID looks nearly unique: all 250 loaded values are different. The whole table has not been checked.");
	assert.equal(look("STORE"), null, "five digits have no room for a value in every ten rows");
	assert.equal(look("REGION"), null);
	assert.equal(look("ORDER_ID", { tableRows: 5000 }), null, "a small table");
	assert.equal(look("ORDER_ID", { rows: rows.slice(0, 50) }), null, "too few rows to tell");
	assert.equal(look("ORDER_ID", { filters: [{ column: "ORDER_ID" }] }), null);
	noteDistinct("T", "ORDER_ID", { distinct: 40, rows: 1_248_395_172 });
	assert.equal(look("ORDER_ID"), null, "once counted, there is no guessing");
	assert.equal(uncheckedWarning(null), "");
});
