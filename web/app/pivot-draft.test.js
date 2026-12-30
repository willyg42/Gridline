import test from "node:test";
import assert from "node:assert/strict";
import {
	sortBasisText, asFlatList, exactDateToGroup, fieldsNote, flatProblem, flatRows, missingText, activeColumnSort, forgetShownShareDecimals, noteShownShareDecimals, keepsRows, decimalsFromInput, draftFromPivot, exportValueColumns, valueFileCode, draftProblem, limitMessage, measureFormat, measureLabel, percentDecimals, newPivotDraft, nextHeaderRule, normalizeMeasure, pivotBannerText, rowsLeftOut,
	pivotFields, pivotHint, pivotRowHeading, placeField, rowRuleForControls, rowRuleFromControls, ruleDescription, withoutMeasure,
} from "./pivot-draft.js";
import { aggregateKey } from "./globals.js";

const columns = [
	{ key: "region", label: "Region" },
	{ key: "status", label: "Status" },
	{ key: "net_sales", label: "Net sales" },
	{ key: "avg", label: "Average", calculated: true },
];
const format = (value) => String(value);

test("a new pivot counts rows and places nothing", () => {
	assert.deepEqual(newPivotDraft(), { rows: [], columns: [], measures: [{ function: "count", column: "" }] });
	newPivotDraft().rows.push("x");
	assert.deepEqual(newPivotDraft().rows, []);
});

test("a draft starts from the pivot in force (copied) or from nothing", () => {
	const pivot = { rows: ["region"], columns: ["status"], measures: [{ function: "sum", column: "net_sales" }] };
	const draft = draftFromPivot(pivot, true);
	assert.deepEqual(draft, pivot);
	draft.rows.push("x");
	assert.deepEqual(pivot.rows, ["region"]);
	assert.deepEqual(draftFromPivot(pivot, false), newPivotDraft());
});

test("the field list skips calculated columns and follows the search text", () => {
	assert.deepEqual(pivotFields(columns, "").map((field) => field.key), ["region", "status", "net_sales"]);
	assert.deepEqual(pivotFields(columns, "  REG ").map((field) => field.key), ["region"]);
	assert.deepEqual(pivotFields(columns, "zzz"), []);
	assert.deepEqual(pivotFields(columns, "", true).map((field) => field.key), ["region", "status", "net_sales", "avg"], "where Snowflake works out formulas, calculated columns are fields too");
});

test("a field is added to the end of an axis", () => {
	assert.deepEqual(placeField(newPivotDraft(), "rows", "region"), { rows: ["region"], columns: [] });
	assert.deepEqual(placeField({ rows: ["region"], columns: [] }, "columns", "status"), { rows: ["region"], columns: ["status"] });
});

test("a field can be dropped at a position, which is kept within the list", () => {
	const draft = { rows: ["a", "b"], columns: [] };
	assert.deepEqual(placeField(draft, "rows", "c", 0).rows, ["c", "a", "b"]);
	assert.deepEqual(placeField(draft, "rows", "c", 1).rows, ["a", "c", "b"]);
	assert.deepEqual(placeField(draft, "rows", "c", 99).rows, ["a", "b", "c"]);
	assert.deepEqual(placeField(draft, "rows", "c", -5).rows, ["c", "a", "b"]);
});

test("a field moves between axes and within one", () => {
	assert.deepEqual(placeField({ rows: ["region"], columns: ["status"] }, "columns", "region"), { rows: [], columns: ["status", "region"] });
	assert.deepEqual(placeField({ rows: ["a", "b", "c"], columns: [] }, "rows", "c", 0).rows, ["c", "a", "b"]);
});

test("limits: four rows, three columns, six fields", () => {
	assert.deepEqual(placeField({ rows: ["a", "b", "c", "d"], columns: [] }, "rows", "e"), { refused: limitMessage });
	assert.deepEqual(placeField({ rows: [], columns: ["a", "b", "c"] }, "columns", "d"), { refused: limitMessage });
	assert.deepEqual(placeField({ rows: ["a", "b", "c", "d"], columns: ["e", "f"] }, "columns", "g"), { refused: limitMessage });
	assert.ok(placeField({ rows: ["a", "b", "c", "d"], columns: [] }, "columns", "e").rows, "a fifth field fits on the other axis");
	assert.ok(placeField({ rows: ["a", "b", "c", "d"], columns: ["e"] }, "columns", "f").rows, "and a sixth");
});

test("moving a field within a full axis is allowed", () => {
	assert.deepEqual(placeField({ rows: ["a", "b", "c", "d"], columns: ["e", "f"] }, "rows", "a", 2).rows, ["b", "c", "a", "d"]);
});

test("a bad request places nothing", () => {
	assert.equal(placeField(null, "rows", "a"), null);
	assert.equal(placeField(newPivotDraft(), "values", "a"), null);
});

test("placing does not modify the draft", () => {
	const draft = { rows: ["a"], columns: ["b"] };
	placeField(draft, "columns", "a");
	assert.deepEqual(draft, { rows: ["a"], columns: ["b"] });
});

test("the hint says what is missing, then the limit", () => {
	assert.equal(pivotHint({ rows: [], columns: [], measures: [] }), "Add a row or column field.");
	assert.equal(pivotHint({ rows: ["a"], columns: [], measures: [] }), "Add at least one value.");
	assert.equal(pivotHint({ rows: [], columns: ["b"], measures: [] }), "Add at least one value.");
	assert.equal(pivotHint({ rows: ["a"], columns: ["b"], measures: [] }), "Add at least one value.");
	assert.equal(pivotHint({ rows: ["a"], columns: ["b"], measures: [{}] }), "Snowflake returns at most 500 pivot cells plus accurate totals.");
});

test("a pivot needs a row or column field and a value, and numeric values need a column", () => {
	const ok = { rows: ["a"], columns: ["b"], measures: [{ function: "count", column: "" }] };
	assert.equal(draftProblem(ok), "");
	assert.equal(draftProblem({ ...ok, rows: [] }), "", "columns only is allowed");
	assert.equal(draftProblem({ ...ok, columns: [] }), "", "rows only is allowed");
	assert.match(draftProblem({ ...ok, rows: [], columns: [] }), /^Choose at least one row or column field/);
	assert.match(draftProblem({ ...ok, measures: [] }), /^Choose at least one row or column field/);
	assert.match(draftProblem(null), /^Choose at least one row or column field/);
	assert.equal(draftProblem({ ...ok, measures: [{ function: "sum", column: "" }] }), "Numeric values require a column.");
});

test("a value without display settings gets automatic formatting and automatic decimals", () => {
	assert.deepEqual(normalizeMeasure({ function: "count", column: "" }), { function: "count", column: "", format: "automatic", showAs: "normal", decimals: null });
	assert.deepEqual(normalizeMeasure({ function: "sum", column: "x", format: "currency", decimals: 2 }), { function: "sum", column: "x", format: "currency", showAs: "normal", decimals: 2 });
	assert.equal(normalizeMeasure({ decimals: "abc" }).decimals, null);
});

test("decimals are blank for automatic, otherwise 0 to 6", () => {
	assert.equal(decimalsFromInput(""), null);
	assert.equal(decimalsFromInput("3"), 3);
	assert.equal(decimalsFromInput("12"), 6);
	assert.equal(decimalsFromInput("-4"), 0);
	assert.equal(decimalsFromInput("0"), 0);
});

test("a value's cell format is only what it asks for", () => {
	assert.equal(measureFormat(undefined), null);
	assert.equal(measureFormat({ format: "automatic" }), null);
	// A blank (automatic) decimals setting is stored as null: no decimals are imposed, so an
	// average ticket of $16.84 keeps its cents rather than reading $17.
	assert.equal(measureFormat({ format: "automatic", decimals: null }), null);
	assert.deepEqual(measureFormat({ format: "currency", decimals: "" }), { numberFormat: "currency" });
	assert.equal(percentDecimals({ format: "percent", decimals: null }), 1);
	assert.deepEqual(measureFormat({ format: "currency", decimals: 0 }), { numberFormat: "currency", decimals: 0 });
	assert.deepEqual(measureFormat({ format: "percent" }), { numberFormat: "percent" });
	assert.deepEqual(measureFormat({ format: "automatic", decimals: 2 }), { decimals: 2 });
	assert.equal(measureFormat({ decimals: 9 }), null, "decimals above six are ignored");
});

test("values are named by function and column, with Rows for a plain count", () => {
	assert.equal(measureLabel({ function: "sum", column: "net_sales" }, columns), "Sum of Net sales");
	assert.equal(measureLabel({ function: "count", column: "" }, columns), "Count of Rows");
	assert.equal(measureLabel({ function: "average", column: "net_sales" }, columns), "Average of Net sales");
	assert.equal(measureLabel({ function: "max", column: "gone" }, columns), "Max of Rows");
});

test("a value can carry a custom name, which replaces its default name", async () => {
	const { defaultMeasureLabel, measureForField, withMeasureName } = await import("./pivot-draft.js");
	const sales = { function: "sum", column: "net_sales" };
	assert.equal(measureLabel({ ...sales, name: "  Revenue " }, columns), "Revenue");
	assert.equal(measureLabel({ ...sales, name: "   " }, columns), "Sum of Net sales", "a blank name falls back to the default");
	assert.equal(defaultMeasureLabel({ ...sales, name: "Revenue" }, columns), "Sum of Net sales");
	assert.equal(defaultMeasureLabel({ ...sales, function: "" }, columns), "Value of Net sales", "a value saved with no function is still named");
	assert.deepEqual(withMeasureName(sales, " Revenue ", columns), { ...sales, name: "Revenue" });
	assert.deepEqual(withMeasureName({ ...sales, name: "Revenue" }, "", columns), sales, "clearing the box removes the name");
	assert.deepEqual(withMeasureName(sales, "Sum of Net sales", columns), sales, "typing the default name keeps no name");
	assert.equal(withMeasureName(sales, "x".repeat(100), columns).name.length, 80, "names are at most 80 characters");
	assert.deepEqual(measureForField("net_sales", true), { function: "sum", column: "net_sales" });
	assert.deepEqual(measureForField("region", false), { function: "count", column: "region" });
	const { nextMeasure } = await import("./pivot-draft.js");
	assert.deepEqual(nextMeasure([], ["net_sales", "transactions"]), { function: "sum", column: "net_sales" }, "Add value sums the first number field");
	assert.deepEqual(nextMeasure([{ function: "sum", column: "net_sales" }], ["net_sales", "transactions"]), { function: "sum", column: "net_sales" }, "then the last value's field again, to show as a change or a share");
	assert.deepEqual(nextMeasure([{ function: "count", column: "" }], ["net_sales", "transactions"]), { function: "sum", column: "net_sales" }, "after a count, the first number");
	assert.deepEqual(nextMeasure([{ function: "count", column: "status" }], ["net_sales"]), { function: "sum", column: "net_sales" }, "after a count of a text field, the first number");
	assert.deepEqual(nextMeasure([], []), { function: "count", column: "" }, "a table without numbers counts rows");
});

test("removing a value keeps the ranking on the same value", () => {
	const draft = { measures: [{ id: "a" }, { id: "b" }, { id: "c" }], rowRule: { measureIndex: 2, limit: 5 } };
	assert.deepEqual(withoutMeasure(draft, 0), { measures: [{ id: "b" }, { id: "c" }], rowRule: { measureIndex: 1, limit: 5 } });
	assert.deepEqual(withoutMeasure(draft, 1).rowRule, { measureIndex: 1, limit: 5 });
	assert.equal(withoutMeasure(draft, 2).rowRule, null, "removing the ranked value drops the ranking");
});

test("removing a value without a ranking leaves it without one", () => {
	assert.equal(withoutMeasure({ measures: [{}, {}], rowRule: null }, 0).rowRule, null);
	assert.equal(withoutMeasure({ measures: [{}, {}] }, 1).rowRule, undefined);
});

test("removing a value does not modify the draft", () => {
	const draft = { measures: [{ id: "a" }, { id: "b" }], rowRule: { measureIndex: 1 } };
	withoutMeasure(draft, 0);
	assert.equal(draft.measures.length, 2);
	assert.equal(draft.rowRule.measureIndex, 1);
});

test("the ranking controls make a rule only when a value is chosen", () => {
	assert.equal(rowRuleFromControls({ measure: "-1" }, 2), null);
	assert.equal(rowRuleFromControls({ measure: "2" }, 2), null, "a value that does not exist");
	assert.equal(rowRuleFromControls({ measure: "abc" }, 2), null);
	assert.deepEqual(rowRuleFromControls({ measure: "1", direction: "asc", limit: "5", operator: "greater_than", value: "12.5" }, 2), { measureIndex: 1, direction: "asc", limit: 5, operator: "greater_than", value: 12.5 });
});

test("unusual control values fall back to safe ones", () => {
	assert.deepEqual(rowRuleFromControls({ measure: "0", direction: "sideways", limit: "x", operator: "", value: "" }, 1), { measureIndex: 0, direction: "desc", limit: 0, operator: "", value: 0 });
});

test("the controls show the draft's rule only while its value exists", () => {
	const rule = { measureIndex: 1 };
	assert.equal(rowRuleForControls({ measures: [{}, {}], rowRule: rule }), rule);
	assert.equal(rowRuleForControls({ measures: [{}], rowRule: rule }), null);
	assert.equal(rowRuleForControls({ measures: [{}], rowRule: null }), null);
});

test("the ranking in words", async () => {
	const pivot = { measures: [{ function: "sum", column: "net_sales" }], rowRule: { measureIndex: 0, direction: "desc", limit: 5, operator: "", value: 0 } };
	assert.equal(ruleDescription(pivot, columns, format), "Top 5 by Net sales");
	const share = { ...pivot, measures: [...pivot.measures, { function: "sum", column: "net_sales", showAs: "percentOfColumn" }], rowRule: { measureIndex: pivot.measures.length, direction: "desc", limit: 0 } };
	assert.match(ruleDescription(share, columns, format), /^sorted by Net sales \(.+\), largest first$/, "a value shown as a share is named as shown");
	pivot.rowRule = { measureIndex: 0, direction: "asc", limit: 0, operator: "greater_than_or_equal", value: 100 };
	assert.equal(ruleDescription(pivot, columns, format), "sorted by Net sales, smallest first · only Sum of Net sales at least 100");
	const { valueFilterText } = await import("./pivot-draft.js");
	assert.equal(valueFilterText(pivot, columns, format), "Sum of Net sales at least 100");
	assert.equal(valueFilterText({ ...pivot, rowRule: { ...pivot.rowRule, operator: "" } }, columns, format), "");
	// supply (round 23): typed as -2 in "Threshold (%)", it read "less than -0.02".
	const change = { ...pivot, measures: [{ function: "sum", column: "net_sales", showAs: "percentDiffFromPreviousRow" }], rowRule: { measureIndex: 0, direction: "asc", limit: 0, operator: "less_than", value: -0.02 } };
	assert.match(ruleDescription(change, columns, format), / less than -2%$/);
	pivot.rowRule.limit = 10;
	assert.match(ruleDescription(pivot, columns, format), /^Bottom 10 /);
});

test("no ranking, or one for a value that is gone, has no description", () => {
	assert.equal(ruleDescription({ measures: [{}] }, columns, format), "");
	assert.equal(ruleDescription({ measures: [], rowRule: { measureIndex: 0 } }, columns, format), "");
	assert.equal(ruleDescription(undefined, columns, format), "");
});

test("row fields are joined with slashes, falling back to the key", () => {
	assert.equal(pivotRowHeading(["region", "status"], columns), "Region / Status");
	assert.equal(pivotRowHeading(["gone"], columns), "gone");
});

test("the banner lists rows by columns, the ranking, truncation, and an empty result", () => {
	const base = { rowFields: ["region"], columnFields: ["status", "net_sales"], pivot: { measures: [] }, result: { leaf: { truncated: false } }, empty: false };
	assert.equal(pivotBannerText(base, columns, format), "Pivot: Region by Status → Net sales · totals cover the whole table");
	assert.match(pivotBannerText({ ...base, filtered: true }, columns, format), /· totals cover every row the search and filters keep$/, "with a search or filter the totals cover the rows they keep");
	assert.equal(pivotBannerText({ ...base, result: { leaf: {}, grandTotal: { spans: [{ column: "region", first: "2025-10-01", last: "2026-10-27" }] } } }, columns, format), "Pivot: Region by Status → Net sales · Region: Oct 1, 2025 – Oct 27, 2026 · totals cover the whole table", "the dates the data covers, so last month is read against them");
	assert.match(pivotBannerText({ ...base, result: { leaf: {}, grandTotal: { spans: [{ column: "region", first: "", last: "" }] } } }, columns, format), /→ Net sales · totals/, "no dates, no range");
	assert.match(pivotBannerText({ ...base, result: { leaf: { truncated: true } } }, columns, format), /· cell limit reached: only the first 500 cells were read, the rest show … \(raise the cell limit in the Pivot panel\) · totals/);
	// scale (round 25): a cut pivot sorted by a column or its labels says the sort covers only what was read.
	const columnSorted = { ...base, pivot: { measures: [{ function: "sum", column: "net_sales" }], rowRule: { measureIndex: 0, direction: "desc", limit: 0, operator: "", value: 0 }, columnSort: { key: JSON.stringify(["2025-12-01"]), label: "Dec 2025", measureIndex: 0, direction: "desc" } }, result: { leaf: { truncated: true } } };
	assert.match(pivotBannerText(columnSorted, columns, format), /the rest show … \(raise the cell limit in the Pivot panel\); the sort by Dec 2025 orders only the cells read · /);
	assert.match(pivotBannerText({ ...base, pivot: { measures: [], labelSort: "asc" }, result: { leaf: { truncated: true } } }, columns, format), /\); the sort orders only the rows read · /);
	const totalSorted = { ...columnSorted, pivot: { ...columnSorted.pivot, columnSort: undefined } };
	assert.doesNotMatch(pivotBannerText(totalSorted, columns, format), /the sort/, "a sort by the totals ranks every row Snowflake read");
	assert.match(pivotBannerText({ ...totalSorted, result: { leaf: { truncated: true }, rowTotals: { truncated: true } } }, columns, format), /the sort orders only the rows read/, "unless there were more rows than could be ranked");
	const rankedCut = { ...base, pivot: { ...base.pivot, measures: [{ function: "sum", column: "net_sales", showAs: "rankLargest" }] }, result: { leaf: { truncated: true } } };
	assert.match(pivotBannerText(rankedCut, columns, format), /Pivot panel\), and ranks count only these · totals/, "a rank on a cut pivot says it counts only the rows shown");
	assert.match(pivotBannerText({ ...base, result: { leaf: {}, wholePeriods: { kept: [{ period: "month", first: "2025-11-01", last: "2026-09-30" }] } } }, columns, format), /^Whole months only, Nov 1, 2025 – Sep 30, 2026 · Pivot: Region .*→ Net sales · totals/);
	assert.match(pivotBannerText({ ...base, result: { leaf: {}, wholePeriods: { none: true, period: "year" } } }, columns, format), /^No year is covered in full, so partial ones are shown · Pivot: .+ · totals/);
	assert.match(pivotBannerText({ ...base, result: { leaf: {}, blendedWith: "DEMO.PUBLIC.SALES_TARGETS" } }, columns, format), /→ Net sales · compared with SALES_TARGETS · totals/);
	assert.match(pivotBannerText({ ...base, result: { leaf: {}, blendedWith: "DEMO.PUBLIC.SALES_TARGETS", blendMissing: { problem: "has no Status field", label: "Status" } } }, columns, format), /· compared with SALES_TARGETS; it has no Status field, so its values show on the subtotals above Status · totals/);
	assert.match(pivotBannerText({ ...base, result: { leaf: {}, blendProblem: "SALES_TARGETS has no Status field" } }, columns, format), /· SALES_TARGETS has no Status field, so its values are blank · totals/);
	assert.match(pivotBannerText({ ...base, pivot: { ...base.pivot, leafLimit: 5000 }, result: { leaf: { truncated: true } } }, columns, format), /first 5000 cells were read, the rest show … \(raise the cell limit in the Pivot panel\)/);
	assert.match(pivotBannerText({ ...base, pivot: { ...base.pivot, leafLimit: 100_000 }, result: { leaf: { truncated: true } } }, columns, format), /first 100000 cells were read, the rest show … \(add a filter to narrow it\)/, "at the highest limit there is no higher one to offer");
	// scale (round 35): three values stop at 25,000 cells whatever limit was chosen.
	const three = { ...base.pivot, leafLimit: 100_000, measures: ["sum", "avg", "max"].map((name) => ({ function: name, column: "net_sales" })) };
	assert.match(pivotBannerText({ ...base, pivot: three, result: { leaf: { truncated: true } } }, columns, format), /first 25000 cells were read, the rest show … \(a pivot with 3 values reads at most 25000 cells, and one with one or two values 100000: take a value away, or add a filter to narrow it\)/);
	assert.match(pivotBannerText({ ...base, pivot: { ...three, leafLimit: 5000 }, result: { leaf: { truncated: true } } }, columns, format), /\(raise the cell limit in the Pivot panel\)/);
	assert.match(pivotBannerText({ ...base, empty: true }, columns, format), /· no rows matched · totals/);
	const ranked = { ...base, pivot: { measures: [{ function: "count", column: "" }], rowRule: { measureIndex: 0, direction: "desc", limit: 3, operator: "", value: 0 } } };
	assert.match(pivotBannerText(ranked, columns, format), /by Status → Net sales · Top 3 by Count of Rows · totals/);
});

test("clicking a Total header ranks largest first, then smallest first, then clears", () => {
	const first = nextHeaderRule(null, 1);
	assert.deepEqual(first, { measureIndex: 1, direction: "desc", limit: 0, operator: "", value: 0 });
	const second = nextHeaderRule(first, 1);
	assert.deepEqual(second, { measureIndex: 1, direction: "asc", limit: 0, operator: "", value: 0 });
	assert.equal(nextHeaderRule(second, 1), null);
});

test("clicking another value's Total header switches to it and keeps the limit and filter", () => {
	const rule = { measureIndex: 0, direction: "asc", limit: 5, operator: "greater_than", value: 100 };
	assert.deepEqual(nextHeaderRule(rule, 2), { measureIndex: 2, direction: "desc", limit: 5, operator: "greater_than", value: 100 });
	assert.equal(nextHeaderRule({ ...rule, other: true }, 2).other, true, "Other stays with the rows it stands for");
});

test("clicking the ranked value's header on a Top 10 turns the kept rows round, never into a Bottom 10", async () => {
	const { shownOrder } = await import("./pivot-draft.js");
	const top = { measureIndex: 0, direction: "desc", limit: 10, operator: "", value: 0 };
	const once = nextHeaderRule(top, 0);
	assert.deepEqual(once, { ...top, shownDirection: "asc" });
	assert.equal(once.direction, "desc", "still the 10 largest");
	assert.equal(shownOrder(once), "asc");
	assert.deepEqual(nextHeaderRule(once, 0), top, "a second click puts them back largest first");
	const { requestRowRule } = await import("./pivot-blend-model.js");
	const measures = [{ function: "sum", column: "net_sales" }];
	assert.deepEqual(requestRowRule({ measures, rowRule: once }, measures, (m) => `${m.function}:${m.column}`), top, "the query asks for the same rows");
});

test("a date column sits on the pivot once, whatever its bucket, and is labelled with it", async () => {
	const { placeField, pivotRowHeading } = await import("./pivot-draft.js");
	const placed = placeField({ rows: ["region", "business_date@month"], columns: [] }, "columns", "business_date@year");
	assert.deepEqual(placed, { rows: ["region"], columns: ["business_date@year"] });
	const columns = [{ key: "region", label: "Region" }, { key: "business_date", label: "Business date" }];
	assert.equal(pivotRowHeading(["region", "business_date@quarter"], columns), "Region / Business date (quarter)");
});

test("ticking a number adds a Sum, ticking anything else adds a row", async () => {
	const { tickField, untickField, fieldUsage, valueLimitMessage } = await import("./pivot-draft.js");
	const empty = { rows: [], columns: [], measures: [{ function: "count", column: "" }] };
	const number = tickField(empty, "net_sales", "net_sales", true);
	assert.deepEqual(number.measures, [{ function: "sum", column: "net_sales" }], "the untouched default count gives way to the sum that was asked for");
	const second = tickField(number, "transactions", "transactions", true);
	assert.deepEqual(second.measures, [{ function: "sum", column: "net_sales" }, { function: "sum", column: "transactions" }], "later numbers add to it");
	const counted = { ...empty, measures: [{ function: "count", column: "" }, { function: "count", column: "" }] };
	assert.equal(tickField(counted, "net_sales", "net_sales", true).measures.length, 3, "a deliberate set of values is left alone");
	assert.deepEqual(untickField(number, "net_sales").measures, [{ function: "count", column: "" }], "unticking the only value brings the count back");
	assert.deepEqual(tickField(empty, "region", "region", false).rows, ["region"]);
	assert.equal(tickField({ ...empty, measures: Array(8).fill({ function: "count", column: "" }) }, "net_sales", "net_sales", true).refused, valueLimitMessage);
	assert.ok(tickField({ rows: ["a", "b", "c", "d"], columns: [], measures: [] }, "e", "e", false).refused, "the row limit still applies");
	assert.equal(fieldUsage({ rows: ["day@month"], columns: [], measures: [] }, "day"), "rows");
	assert.equal(fieldUsage(number, "net_sales"), "values");
	assert.equal(fieldUsage(number, "region"), "");
});

test("unticking removes a column everywhere and keeps the ranking on its value", async () => {
	const { untickField } = await import("./pivot-draft.js");
	const draft = {
		rows: ["region"], columns: ["status"],
		measures: [{ function: "count", column: "" }, { function: "sum", column: "net_sales" }, { function: "max", column: "net_sales" }, { function: "sum", column: "orders" }],
		rowRule: { measureIndex: 3, direction: "desc", limit: 5, operator: "", value: 0 },
	};
	const result = untickField(draft, "net_sales");
	assert.deepEqual(result.measures.map((measure) => measure.column), ["", "orders"]);
	assert.equal(result.rowRule.measureIndex, 1, "the rule follows the Orders value");
	assert.deepEqual(untickField(draft, "region").rows, []);
	assert.deepEqual(untickField(draft, "status").columns, []);
	assert.equal(untickField({ ...draft, rowRule: { ...draft.rowRule, measureIndex: 1 } }, "net_sales").rowRule, null, "a rule on a removed value goes");
});

test("show-as labels, layout switches and the label sort cycle", async () => {
	const { showAsLabel, pivotLayout, flatRows, nextLabelSort } = await import("./pivot-draft.js");
	assert.equal(showAsLabel({ showAs: "percentOfRow" }), "% of row total");
	assert.equal(showAsLabel({ showAs: "normal" }), "");
	assert.equal(showAsLabel({ showAs: "percentDiffFromPreviousRow" }), "% difference from the previous row");
	const { percentDecimals } = await import("./pivot-draft.js");
	assert.equal(percentDecimals({ format: "currency", decimals: 0 }), 1, "a whole-dollar value still shows its % change to one decimal");
	assert.equal(percentDecimals({ format: "percent", decimals: 2 }), 2);
	assert.equal(percentDecimals({}), 1);
	assert.equal(showAsLabel({}), "");
	const { shownMeasureLabel } = await import("./pivot-draft.js");
	const fields = [{ key: "net_sales", label: "Net sales" }];
	const sum = { function: "sum", column: "net_sales", showAs: "normal" };
	const running = { function: "sum", column: "net_sales", showAs: "runningTotal" };
	const budget = { function: "sum", column: "net_sales", showAs: "normal", name: "Budget" };
	const versus = { function: "sum", column: "net_sales", showAs: "diffFromValue", compareTo: "__aggregate__sum__net_sales" };
	const measures = [sum, running, budget, versus];
	assert.equal(shownMeasureLabel(sum, measures, fields), "Sum of Net sales");
	assert.equal(shownMeasureLabel(running, measures, fields), "Sum of Net sales (Running total)", "two values of one field are told apart");
	assert.equal(shownMeasureLabel(budget, measures, fields), "Budget", "a custom name stands alone");
	const again = { function: "sum", column: "net_sales", showAs: "normal" };
	const twice = [sum, running, again, { ...again }];
	assert.equal(shownMeasureLabel(again, twice, fields), "Sum of Net sales (2)", "a second value with the same name is numbered");
	assert.equal(shownMeasureLabel(twice[3], twice, fields), "Sum of Net sales (3)");
	assert.equal(shownMeasureLabel(sum, twice, fields), "Sum of Net sales", "the first keeps its name");
	const { numberedMeasureName } = await import("./pivot-draft.js");
	assert.deepEqual(twice.map((measure) => numberedMeasureName(measure, twice, fields)), ["", "", "Sum of Net sales (2)", "Sum of Net sales (3)"], "a file's header is numbered the same");
	const { exportValueColumns, numberedNames } = await import("./pivot-draft.js");
	assert.deepEqual([...numberedNames([sum, budget, again], (measure) => (measure === budget ? "Budget" : "Sum of Net sales")).values()], ["Sum of Net sales", "Budget", "Sum of Net sales (2)"], "the grid's headings are numbered the same");
	assert.deepEqual(exportValueColumns([sum, again], [sum], fields).values.map((value) => value.name), ["Sum of Net sales", "Sum of Net sales (2)"], "and a laid-out file's and an email's");
	assert.equal(shownMeasureLabel(versus, [budget, versus], fields), "Sum of Net sales (Difference from Budget)", "a comparison names the value it compares with");
	assert.equal(shownMeasureLabel({ ...versus, compareTo: "missing" }, measures, fields), "Sum of Net sales (Difference from another value)");
	assert.deepEqual(pivotLayout({}), { grandTotalRow: true, grandTotalColumn: true, subtotals: true, layout: "compact", subtotalsAt: "top", sparkline: "", flat: false });
	assert.deepEqual(pivotLayout({ grandTotalRow: false, subtotals: false, layout: "tabular", subtotalsAt: "bottom", sparkline: "column" }), { grandTotalRow: false, grandTotalColumn: true, subtotals: false, layout: "tabular", subtotalsAt: "bottom", sparkline: "column", flat: false });
	assert.equal(flatRows({ rows: ["a", "b"], layout: "tabular", subtotals: false, flat: true }), true);
	assert.equal(flatRows({ rows: ["a", "b"], layout: "tabular", flat: true }), false, "not with subtotals");
	assert.equal(flatRows({ rows: ["a", "b"], subtotals: false, flat: true }), false, "not compact");
	assert.equal(flatRows({ rows: ["a"], layout: "tabular", subtotals: false, flat: true }), false, "one field is already one list");
	assert.equal(pivotLayout({ sparkline: "pie" }).sparkline, "", "only line and column trends");
	assert.deepEqual(["", "asc", "desc"].map(nextLabelSort), ["asc", "desc", ""]);
});

test("live update is on unless turned off, or the source is very large and nothing was chosen", async () => {
	const { liveUpdateOn, largeSourceRows } = await import("./pivot-draft.js");
	assert.equal(liveUpdateOn("", 1000), true);
	assert.equal(liveUpdateOn("", undefined), true);
	assert.equal(liveUpdateOn("", largeSourceRows - 1), true);
	assert.equal(liveUpdateOn("", largeSourceRows), false);
	assert.equal(liveUpdateOn("on", largeSourceRows * 10), true, "a person's choice beats the guard");
	assert.equal(liveUpdateOn("off", 10), false);
});

test("a draft equal to the pivot in force needs no new run", async () => {
	const { draftIsApplied, appliedShape } = await import("./pivot-draft.js");
	const pivot = { rows: ["region"], columns: [], measures: [{ function: "count", column: "", format: "automatic", showAs: "normal", decimals: null }] };
	assert.equal(draftIsApplied(structuredClone(pivot), pivot), true);
	assert.equal(draftIsApplied({ ...structuredClone(pivot), rowRule: null }, pivot), true, "no rule is the same as an absent one");
	assert.equal(draftIsApplied({ ...structuredClone(pivot), columns: ["status"] }, pivot), false);
	assert.equal(draftIsApplied({ ...structuredClone(pivot), rowRule: { measureIndex: 0, direction: "desc", limit: 0, operator: "", value: 0 } }, pivot), false);
	assert.equal(draftIsApplied(pivot, { rows: [], columns: [], measures: [] }), false);
	assert.equal(draftIsApplied(null, pivot), false);
	assert.equal(appliedShape({ rows: [], columns: ["a"], measures: [], rowRule: { measureIndex: 0 } }).rowRule, null, "a ranking is dropped without rows");
});

test("pivot filters are sent one group each, bounded, and count in the banner and comparison", async () => {
	const { pivotFiltersForRequest, withPivotFilter, maximumPivotFilters, draftIsApplied } = await import("./pivot-draft.js");
	const one = { column: "region", operator: "equals", value: "West" };
	const two = { column: "net_sales", operator: "greater_than", value: "5" };
	assert.deepEqual(pivotFiltersForRequest([one, two]).map((filter) => [filter.group, filter.groupLogic]), [["pivot-1", "and"], ["pivot-2", "and"]]);
	assert.deepEqual(pivotFiltersForRequest(undefined), []);
	assert.deepEqual(withPivotFilter(undefined, one).filters, [one]);
	assert.match(withPivotFilter([], { column: "", operator: "equals" }).refused, /Choose a field/);
	assert.match(withPivotFilter(Array(maximumPivotFilters).fill(one), two).refused, /at most 10/);
	const pivot = { rows: ["region"], columns: [], measures: [{ function: "count", column: "", format: "automatic", showAs: "normal", decimals: null }] };
	assert.equal(draftIsApplied({ ...structuredClone(pivot), filters: [] }, pivot), true, "no filters is the same as an absent list");
	assert.equal(draftIsApplied({ ...structuredClone(pivot), filters: [one] }, pivot), false);
	assert.equal(draftIsApplied({ ...structuredClone(pivot), filters: [one] }, { ...structuredClone(pivot), filters: [one] }), true);
	assert.match(pivotBannerText({ rowFields: ["region"], columnFields: [], pivot: { ...pivot, filters: [one] }, result: { leaf: {} } }, columns, format), /· Only rows matching .+ · totals/);
});

test("the cell limit is a choice of four, stored only when it is not the default", async () => {
	const { leafCap, appliedShape, draftIsApplied } = await import("./pivot-draft.js");
	const pivot = { rows: ["region"], columns: [], measures: [{ function: "count", column: "", format: "automatic", showAs: "normal", decimals: null }] };
	assert.equal(leafCap(pivot), 500);
	assert.equal(leafCap({ leafLimit: 2000 }), 2000);
	assert.equal(leafCap({ leafLimit: 123 }), 500, "an unknown limit falls back to the default");
	assert.equal("leafLimit" in appliedShape({ ...structuredClone(pivot), leafLimit: 500 }), false);
	assert.equal(appliedShape({ ...structuredClone(pivot), leafLimit: 5000 }).leafLimit, 5000);
	assert.equal(draftIsApplied({ ...structuredClone(pivot), leafLimit: 1000 }, pivot), false, "changing the limit needs a new run");
	assert.equal(draftIsApplied({ ...structuredClone(pivot), leafLimit: 1000 }, { ...structuredClone(pivot), leafLimit: 1000 }), true);
});

test("Top 10 on the row field ranks by the first value and a second use removes it", async () => {
	const { toggleTopRows } = await import("./pivot-draft.js");
	const draft = { rows: ["restaurant"], columns: [], measures: [{ function: "sum", column: "net_sales" }] };
	assert.deepEqual(toggleTopRows(draft).rowRule, { measureIndex: 0, direction: "desc", limit: 10, operator: "", value: 0, field: "restaurant" });
	assert.equal(toggleTopRows({ ...draft, rowRule: { measureIndex: 0, direction: "desc", limit: 10, operator: "", value: 0 } }).rowRule, null);
	const keepsThreshold = toggleTopRows({ ...draft, rowRule: { measureIndex: 0, direction: "asc", limit: 0, operator: "greater_than", value: 50 } }).rowRule;
	assert.deepEqual(keepsThreshold, { measureIndex: 0, direction: "asc", limit: 10, operator: "greater_than", value: 50, field: "restaurant" }, "an existing ranking keeps its value, order and filter");
	assert.match(toggleTopRows({ rows: [], columns: ["status"], measures: draft.measures }).refused, /Add a value/);
});

test("Top 10 works on any row field, ranking it within the field above", async () => {
	const { appliedShape, rankedField, ruleDescription, toggleTopRows, topRowsActive } = await import("./pivot-draft.js");
	const columns = [{ key: "region", label: "Region" }, { key: "restaurant", label: "Restaurant" }, { key: "net_sales", label: "Net sales" }];
	const draft = { rows: ["region", "restaurant"], columns: [], measures: [{ function: "sum", column: "net_sales" }] };
	const inner = { ...draft, rowRule: toggleTopRows(draft, "restaurant").rowRule };
	assert.equal(inner.rowRule.field, "restaurant");
	assert.ok(topRowsActive(inner, "restaurant") && !topRowsActive(inner, "region"), "only the ranked field's button is on");
	assert.equal(toggleTopRows(inner, "restaurant").rowRule, null, "a second use on the same field removes it");
	assert.equal(toggleTopRows(inner, "region").rowRule.field, "region", "using it on another field moves the ranking there");
	assert.equal(ruleDescription(inner, columns, String), "Top 10 Restaurant in each Region by Net sales");
	assert.equal(ruleDescription({ ...inner, rowRule: { ...inner.rowRule, field: "region" } }, columns, String), "Top 10 Region by Net sales");
	assert.equal(ruleDescription({ ...inner, rowRule: { ...inner.rowRule, field: undefined } }, columns, String), "Top 10 by Net sales", "whole rows read as before");
	assert.equal(rankedField({ measureIndex: 0 }, ["region"]), "region", "with one row field, whole rows are that field");
	assert.equal(rankedField({ measureIndex: 0 }, ["region", "restaurant"]), "");
	assert.equal(appliedShape({ ...inner, rows: ["region"] }).rowRule, null, "the ranking goes when its field leaves the rows");
});

test("a named number format gives the measure its code, with the chosen decimals", () => {
	assert.deepEqual(measureFormat({ format: "accounting" }), { numberFormat: "custom", code: '#,##0_);(#,##0);"–"_)' });
	assert.deepEqual(measureFormat({ format: "thousands", decimals: 1 }), { numberFormat: "custom", code: '#,##0.0,"K"_);(#,##0.0,"K");"–"_)' });
	assert.deepEqual(measureFormat({ format: "millions", decimals: 0 }), { numberFormat: "custom", code: '#,##0,,"M"_);(#,##0,,"M");"–"_)' });
});

test("a change to how a value is shown applies to the pivot at once, with no new query", async () => {
	const { restyledPivot } = await import("./pivot-draft.js");
	const pivot = { rows: ["region"], columns: [], measures: [{ function: "sum", column: "net_sales", format: "automatic" }] };
	const draft = structuredClone(pivot);
	assert.equal(restyledPivot(draft, pivot), null, "nothing changed");
	draft.measures[0].format = "millions";
	draft.measures[0].decimals = 1;
	draft.measures[0].name = "Sales";
	assert.deepEqual(restyledPivot(draft, pivot).measures[0], { function: "sum", column: "net_sales", format: "millions", decimals: 1, name: "Sales" });
	assert.equal(pivot.measures[0].format, "automatic", "the applied pivot is not changed in place");
	delete draft.measures[0].name;
	assert.equal(restyledPivot(draft, { ...pivot, measures: [{ ...pivot.measures[0], name: "Old" }] }).measures[0].name, undefined, "a name taken off goes");
	assert.equal(restyledPivot({ ...draft, rows: ["status"] }, pivot), null, "a new field needs the warehouse");
	assert.equal(restyledPivot({ ...draft, measures: [{ ...draft.measures[0], function: "average" }] }, pivot), null, "so does a new summary");
	assert.equal(restyledPivot({ ...draft, measures: [...draft.measures, { function: "count", column: "" }] }, pivot), null);
	// Show values as and its compared value are worked out in the browser too.
	const two = { rows: ["region"], columns: ["business_date@month"], measures: [{ function: "sum", column: "net_sales" }, { function: "sum", column: "net_sales" }, { function: "sum", column: "target" }] };
	const shown = structuredClone(two);
	Object.assign(shown.measures[1], { showAs: "percentOfValue", compareTo: "__aggregate__sum__target" });
	assert.deepEqual(restyledPivot(shown, two)?.measures[1], { function: "sum", column: "net_sales", showAs: "percentOfValue", compareTo: "__aggregate__sum__target" }, "a share of the target shows at once");
	shown.measures[1].showAs = "percentDiffFromPreviousColumn";
	delete shown.measures[1].compareTo;
	assert.equal(restyledPivot(shown, two)?.measures[1].showAs, "percentDiffFromPreviousColumn", "so does a change from the previous column");
	const bare = { rows: ["region"], columns: [], measures: [{ function: "sum", column: "net_sales" }] };
	const filled = { rows: ["region"], columns: [], measures: [{ function: "sum", column: "net_sales", format: "automatic", showAs: "percentOfColumn", decimals: null }] };
	assert.equal(restyledPivot(filled, bare)?.measures[0].showAs, "percentOfColumn", "settings set in any order are the same pivot");
	assert.deepEqual(measureFormat({ format: "currency", decimals: 2 }), { numberFormat: "currency", decimals: 2 });
});

test("a value's variance settings are read with safe defaults", async () => {
	const { varianceChoice, showAsOptions } = await import("./pivot-draft.js");
	assert.deepEqual(varianceChoice({ showAs: "normal" }), { variance: false, needsValue: false, direction: "higher", letters: true, flagAbove: null, tolerance: null });
	assert.deepEqual(varianceChoice({ showAs: "percentOfRow" }), { variance: false, needsValue: false, direction: "higher", letters: true, flagAbove: null, tolerance: null });
	assert.deepEqual(varianceChoice({ showAs: "diffFromValue", direction: "lower", flagAbove: "12.5" }), { variance: true, needsValue: true, direction: "lower", letters: true, flagAbove: 12.5, tolerance: null });
	assert.deepEqual(varianceChoice({ showAs: "percentDiffFromPreviousColumn", direction: "x", flagAbove: "" }), { variance: true, needsValue: false, direction: "higher", letters: true, flagAbove: null, tolerance: null });
	assert.equal(varianceChoice({ showAs: "diffFromValue", flagAbove: 0 }).flagAbove, 0);
	const neither = varianceChoice({ showAs: "diffFromPreviousColumn", direction: "neither" });
	assert.deepEqual([neither.direction, neither.letters], ["neither", false], "a headcount going up is neither good nor bad, and has no letter in a file");
	assert.equal(varianceChoice(undefined).variance, false);
	assert.equal(showAsOptions.length, 30, "normal, five shares, four ranks, six variances and a share of another value, running total, three to-dates, six moving averages and three prior-year choices");
	assert.deepEqual(varianceChoice({ showAs: "percentOfValue" }), { variance: true, needsValue: true, direction: "higher", letters: true, flagAbove: null, tolerance: null }, "% of another value compares with a value of the same cell");
});

test("a value with a condition is named by it and needs a value to compare with", async () => {
	const { defaultMeasureLabel, draftProblem, newPivotDraft } = await import("./pivot-draft.js");
	const columns = [{ key: "net_sales", label: "Net sales", type: "currency" }, { key: "status", label: "Status", type: "text" }];
	const measure = { function: "sum", column: "net_sales", when: { column: "status", operator: "equals", value: "Actual" } };
	assert.equal(defaultMeasureLabel(measure, columns), "Sum of Net sales where Status Equals Actual");
	assert.equal(defaultMeasureLabel({ function: "sum", column: "net_sales" }, columns), "Sum of Net sales");
	const draft = { ...newPivotDraft(), rows: ["status"], measures: [measure] };
	assert.equal(draftProblem(draft), "");
	assert.match(draftProblem({ ...draft, measures: [{ ...measure, when: { ...measure.when, value: " " } }] }), /condition needs a value/);
	assert.equal(draftProblem({ ...draft, measures: [{ ...measure, when: { column: "status", operator: "is_blank", value: "" } }] }), "");
	assert.match(draftProblem({ ...draft, measures: [{ ...measure, when: { column: "net_sales", operator: "between", value: "1", valueTo: "" } }] }), /condition needs a value/);
});

test("names a ratio by both fields and a balance by its rule across dates", async () => {
	const { defaultMeasureLabel } = await import("./pivot-draft.js");
	const columns = [{ key: "sales", label: "Sales" }, { key: "orders", label: "Orders" }, { key: "day", label: "Day", type: "date" }];
	assert.equal(defaultMeasureLabel({ function: "ratio", column: "sales", denominator: "orders" }, columns), "Sales per Orders");
	assert.equal(defaultMeasureLabel({ function: "sum", column: "sales", timeRule: "last", timeColumn: "day" }, columns), "Sum of Sales (last date)");
	assert.equal(defaultMeasureLabel({ function: "sum", column: "sales", timeRule: "average", timeColumn: "day" }, columns), "Sum of Sales (average per date)");
	const ok = { rows: ["region"], columns: [], measures: [{ function: "count", column: "" }] };
	assert.equal(draftProblem({ ...ok, measures: [{ function: "ratio", column: "sales" }] }), "A ratio needs a field to divide by.");
	assert.equal(draftProblem({ ...ok, measures: [{ function: "sum", column: "sales", timeRule: "last" }] }), "A value combined across dates needs a date field.");
});

test("a pivot filter's value list covers the rows the pivot does, less its own column's filters", async () => {
	const { pivotValueRequest } = await import("./pivot-draft.js");
	const view = {
		source: "DB.S.T", search: "late", searchColumns: ["status"],
		filters: [{ column: "net_sales", operator: "greater_than", value: "100" }],
		calculatedColumns: [{ key: "__calculated__x", name: "Margin", expression: "=[a]-[b]", type: "number", id: "x" }],
		pivotFilters: [{ column: "status", operator: "equals", value: "Open" }, { column: "region", operator: "equals", value: "West" }],
	};
	const request = pivotValueRequest(view, "region", "We");
	assert.equal(request.search, "We", "the typed text narrows the values");
	assert.deepEqual(request.filters, view.filters, "the worksheet's filters apply");
	assert.deepEqual(request.pivotFilters, [{ column: "status", operator: "equals", value: "Open", group: "pivot-1", groupLogic: "and" }], "the pivot's filter on another column applies; its Region filter does not");
	assert.deepEqual([request.rowSearch, request.rowSearchColumns], ["late", ["status"]]);
	assert.deepEqual(request.calculatedColumns, [{ key: "__calculated__x", name: "Margin", expression: "=[a]-[b]", type: "number" }]);
	const plain = pivotValueRequest({ source: "DB.S.T", search: "", searchColumns: ["status"], filters: [], calculatedColumns: [], pivotFilters: [] }, "region", "");
	assert.deepEqual([plain.pivotFilters, plain.rowSearch, plain.rowSearchColumns], [undefined, undefined, undefined], "nothing extra is sent");
});

test("a sort by value made on one set of rows is not carried to new row fields", async () => {
	const { withoutCarriedSort } = await import("./pivot-draft.js");
	const sort = { measureIndex: 0, direction: "desc", limit: 0, operator: "", value: 0 };
	const applied = { rows: ["region"], rowRule: sort };
	assert.equal(withoutCarriedSort({ rows: ["business_date@week"], rowRule: sort }, applied).rowRule, null, "weeks come back in date order");
	assert.deepEqual(withoutCarriedSort({ rows: ["region"], rowRule: sort }, applied).rowRule, sort, "the same rows keep their sort");
	const top = { ...sort, limit: 5 };
	assert.deepEqual(withoutCarriedSort({ rows: ["restaurant"], rowRule: top }, { rows: ["region"], rowRule: top }).rowRule, top, "a Top 5 stays");
	// steward (round 36): taking the date out of Region → date reset the sort of the regions.
	const nested = { rows: ["region", "business_date@month"], rowRule: sort };
	assert.deepEqual(withoutCarriedSort({ rows: ["region"], rowRule: sort }, nested).rowRule, sort, "the regions stay sorted");
	assert.equal(withoutCarriedSort({ rows: ["business_date@month"], rowRule: sort }, nested).rowRule, null, "months come back in date order");
	const byMonth = { ...sort, field: "business_date@month" };
	assert.equal(withoutCarriedSort({ rows: ["region"], rowRule: byMonth }, { ...nested, rowRule: byMonth }).rowRule, null, "a sort of the field taken out goes with it");
	const chosen = { ...sort, direction: "asc" };
	assert.deepEqual(withoutCarriedSort({ rows: ["restaurant"], rowRule: chosen }, applied).rowRule, chosen, "a sort chosen with the new rows stays");
});

// scale (round 25): after A to Z on Restaurant, a Top 10 by Count of Rows still
// showed the rows by label, with the arrow on Restaurant.
test("a Top N newly chosen orders the rows by its value, dropping an earlier sort by label or column", async () => {
	const { withoutCarriedSort } = await import("./pivot-draft.js");
	const top = { measureIndex: 0, direction: "desc", limit: 10, operator: "", value: 0, field: "restaurant" };
	const labelled = withoutCarriedSort({ rows: ["restaurant"], rowRule: top, labelSort: "asc" }, { rows: ["restaurant"], rowRule: null, labelSort: "asc" });
	assert.equal(labelled.labelSort, undefined);
	assert.deepEqual(labelled.rowRule, top, "the Top 10 stays");
	const byColumn = { key: JSON.stringify(["Central"]), label: "Central", measureIndex: 0, direction: "desc" };
	assert.equal(withoutCarriedSort({ rows: ["restaurant"], rowRule: top, columnSort: byColumn }, { rows: ["restaurant"], rowRule: { ...top, limit: 0 } }).columnSort, undefined);
	// Put in label order after the Top 10, the kept rows stay in label order.
	assert.equal(withoutCarriedSort({ rows: ["restaurant"], rowRule: top, labelSort: "asc" }, { rows: ["restaurant"], rowRule: { ...top, shownDirection: "asc" } }).labelSort, "asc");
});

test("the first value chosen takes the starting Count of Rows' place, however it is added", async () => {
	const { withAddedMeasure, newPivotDraft } = await import("./pivot-draft.js");
	const sum = { function: "sum", column: "net" };
	assert.deepEqual(withAddedMeasure(newPivotDraft().measures, sum), [sum]);
	assert.deepEqual(withAddedMeasure([sum], { function: "count", column: "" }), [sum, { function: "count", column: "" }], "a count added later stays");
	assert.deepEqual(withAddedMeasure([{ function: "count", column: "", name: "Orders" }], sum), [{ function: "count", column: "", name: "Orders" }, sum], "a named count was chosen, so it stays");
	assert.deepEqual(withAddedMeasure([{ function: "count", column: "region" }], sum).length, 2, "a count of a field stays");
});

test("a starting count with the panel's settings filled in is still the starting count", async () => {
	const { withAddedMeasure } = await import("./pivot-draft.js");
	const sum = { function: "sum", column: "net" };
	assert.deepEqual(withAddedMeasure([{ function: "count", column: "", format: "automatic", showAs: "normal", decimals: null }], sum), [sum]);
	assert.equal(withAddedMeasure([{ function: "count", column: "", format: "number", showAs: "normal", decimals: null }], sum).length, 2, "a count given a format was chosen");
	assert.equal(withAddedMeasure([{ function: "count", column: "", showAs: "percentOfTotal" }], sum).length, 2);
});

test("a starting count given any setting of its own is kept", async () => {
	const { withAddedMeasure } = await import("./pivot-draft.js");
	assert.equal(withAddedMeasure([{ function: "count", column: "", timeRule: "last", timeColumn: "business_date" }], { function: "sum", column: "net" }).length, 2);
});

test("a pivot's file has the value columns the pivot shows, each named and shown as there", async () => {
	const { exportValueColumns } = await import("./pivot-draft.js");
	const { aggregateKey } = await import("./globals.js");
	const sales = { function: "sum", column: "net_sales" };
	const count = { function: "count" };
	const measures = [
		sales,
		{ ...sales, showAs: "percentOfValue", compareTo: aggregateKey(count) },
		{ ...count, name: "Orders" },
		{ ...sales, showAs: "runningTotal" },
		{ function: "sum", column: "target", from: "DEMO.PUBLIC.SALES_TARGETS" },
	];
	const requested = [sales, count];
	const { values, plain } = exportValueColumns(measures, requested, columns);
	assert.deepEqual(values, [
		{ measure: 0, name: "Sum of Net sales" },
		{ measure: 0, name: "Sum of Net sales (% of Orders)", kind: "percentOfValue", compareTo: 1, code: "0.0%", flag: { direction: "higher", zero: 0.0005 } },
		{ measure: 1, name: "Orders" },
		{ measure: 0, name: "Sum of Net sales (values, not running total)" },
	], "one summary twice; a share written as one; a running total as plain values; a compared table's value left out");
	assert.deepEqual(plain, ["Running total"]);
	const target = { function: "sum", column: "target", from: "DEMO.PUBLIC.SALES_TARGETS" };
	// The columns are both tables', so a compared value is named by its own column.
	const both = [...columns, { key: "target", label: "Target sales" }];
	const attainment = exportValueColumns([sales, target, { ...sales, name: "Attainment", showAs: "percentOfValue", compareTo: aggregateKey(target) }], [sales], both, [{ function: "sum", column: "target" }]);
	assert.deepEqual(attainment.values.slice(1), [
		{ measure: 1, name: "Sum of Target sales" },
		{ measure: 0, name: "Attainment", kind: "percentOfValue", compareTo: 1, code: "0.0%", flag: { direction: "higher", zero: 0.0005 } },
	], "a compared table's values follow the pivot's, and a value can be a share of one");
	const missing = exportValueColumns([{ ...sales, showAs: "diffFromValue", compareTo: "gone" }], [sales], columns);
	assert.deepEqual(missing.values, [{ measure: 0, name: "Sum of Net sales (values, not difference from another value)" }], "compared with a value not read, it is written as it is");
});

test("a date field's grouping is one setting in the field list and where it is placed", async () => {
	const { fieldGrouping, regroupField, regroupPlace } = await import("./pivot-draft.js");
	const draft = { rows: ["region", "business_date"], columns: [], measures: [], rowRule: { field: "business_date", limit: 3 } };
	assert.equal(fieldGrouping(draft, "business_date"), "", "placed once, by the exact date");
	assert.equal(fieldGrouping(draft, "status"), null, "not placed");
	assert.equal(regroupField(draft, "business_date", "month"), true, "the field list regroups the placed field");
	assert.deepEqual(draft.rows, ["region", "business_date@month"]);
	assert.equal(draft.rowRule.field, "business_date@month", "its ranking follows");
	assert.equal(fieldGrouping(draft, "business_date"), "month", "and the list shows it");
	assert.equal(regroupField(draft, "business_date", "month"), false, "the same grouping changes nothing");
	// By year in rows and by month in columns: each place keeps its own grouping.
	const twice = { rows: ["business_date@year"], columns: ["business_date@month"], measures: [] };
	assert.equal(fieldGrouping(twice, "business_date"), null);
	assert.equal(regroupField(twice, "business_date", "quarter"), false, "the list does not pick one of two places");
	assert.equal(regroupPlace(twice, "columns", 0, "quarter"), true);
	assert.deepEqual([twice.rows, twice.columns], [["business_date@year"], ["business_date@quarter"]]);
	assert.equal(regroupPlace({ rows: ["d@year", "d@month"], columns: [] }, "rows", 1, "year"), false, "not the same grouping twice in one box");
});

test("a pivot's file shows each value as the pivot does", () => {
	assert.equal(valueFileCode({ function: "sum", column: "sales" }), "", "an automatic value is shown by its column's type");
	assert.equal(valueFileCode({ function: "sum", column: "sales", format: "currency" }), '"$"#,##0.00');
	assert.equal(valueFileCode({ function: "sum", column: "sales", format: "currency", decimals: 0 }), '"$"#,##0');
	assert.equal(valueFileCode({ function: "sum", column: "sales", format: "millions" }), '#,##0.0,,"M"_);(#,##0.0,,"M");"–"_)');
	assert.equal(valueFileCode({ function: "average", column: "margin", format: "percent", decimals: 2 }), "0.00%");
	assert.equal(valueFileCode({ function: "count", column: "", format: "number" }), "#,##0");
	assert.equal(valueFileCode({ function: "sum", column: "sales", format: "currency" }, "percentOfValue"), "0.0%", "attainment is a percentage, whatever the amount's format");
	const sales = { function: "sum", column: "net_sales" };
	const target = { function: "sum", column: "target" };
	const { values } = exportValueColumns([{ ...sales, format: "millions" }, { ...sales, showAs: "percentOfValue", compareTo: aggregateKey(target) }], [sales, target], columns);
	assert.deepEqual(values.map((value) => value.code), ['#,##0.0,,"M"_);(#,##0.0,,"M");"–"_)', "0.0%"]);
});

test("a percentage becomes an average, and + Add value offers amounts first", async () => {
	const { measureForField, nextMeasure, tickField } = await import("./pivot-draft.js");
	assert.deepEqual(measureForField("labor_pct", true, "percent"), { function: "average", column: "labor_pct" });
	assert.deepEqual(measureForField("net_sales", true, "currency"), { function: "sum", column: "net_sales" });
	assert.deepEqual(nextMeasure([{ function: "count", column: "" }], ["labor_pct", "net_sales", "units"], ["labor_pct"]), { function: "sum", column: "net_sales" });
	assert.deepEqual(nextMeasure([{ function: "average", column: "labor_pct" }], ["labor_pct", "net_sales"], ["labor_pct"]), { function: "average", column: "labor_pct" }, "a percentage again is averaged");
	const ticked = tickField({ rows: [], columns: [], measures: [] }, "labor_pct", "labor_pct", true, "percent");
	assert.deepEqual(ticked.measures, [{ function: "average", column: "labor_pct" }]);
});

test("a pivot's file keeps the dollar sign on money in millions", () => {
	const money = [{ key: "net_sales", label: "Net sales", type: "currency" }];
	const sales = { function: "sum", column: "net_sales" };
	const { values } = exportValueColumns([{ ...sales, format: "millions" }], [sales], money);
	assert.equal(values[0].code, '"$"#,##0.0,,"M"_);("$"#,##0.0,,"M");"–"_)');
});

test("a sort from a value under a column ranks by that column while its sort applies", () => {
	const columns = [{ key: "net_sales", label: "Net sales", type: "currency" }];
	const measures = [{ function: "sum", column: "net_sales" }];
	const columnSort = { key: "2025-12-01", label: "Dec 2025", measureIndex: 0, direction: "desc" };
	const pivot = { rows: ["region"], measures, rowRule: { measureIndex: 0, direction: "desc", limit: 0 }, columnSort };
	assert.equal(activeColumnSort(pivot), columnSort);
	assert.equal(ruleDescription(pivot, columns, String), "sorted by Net sales under Dec 2025, largest first");
	// firstrun (round 36): the sort read as two facts, parted by the dot that parts them all.
	assert.equal(ruleDescription({ ...pivot, columns: ["business_date@month"] }, columns, String), "sorted by Net sales in Dec 2025, largest first");
	assert.equal(ruleDescription({ ...pivot, columnSort: undefined, rowRule: { ...pivot.rowRule, limit: 5, shownDirection: "asc" } }, columns, String), "Top 5 by Net sales, smallest first");
	assert.equal(activeColumnSort({ ...pivot, rowRule: { ...pivot.rowRule, direction: "asc" } }), null, "another sort ends it");
	assert.equal(activeColumnSort({ ...pivot, rowRule: { ...pivot.rowRule, limit: 5 } }), null, "a Top 5 picks rows by their totals");
	assert.equal(ruleDescription({ ...pivot, columnSort: undefined }, columns, String), "sorted by Net sales, largest first");
});

test("an export keeps the rows in the order the pivot shows them", async () => {
	const { exportOrder } = await import("./pivot-draft.js");
	const pivot = { rows: ["region"], columns: ["business_date@month"], measures: [{ function: "sum", column: "net_sales" }, { function: "sum", column: "net_sales", showAs: "percentOfValue" }] };
	const positions = [0, 1];
	assert.equal(exportOrder(pivot, positions), null, "labels A to Z need nothing");
	assert.deepEqual(exportOrder({ ...pivot, labelSort: "desc" }, positions), { labelOrder: "desc" });
	assert.deepEqual(exportOrder({ ...pivot, rowRule: { measureIndex: 1, direction: "desc", limit: 0 } }, positions), { order: { value: 1, direction: "desc" } }, "by a value's totals");
	const byColumn = { ...pivot, rowRule: { measureIndex: 1, direction: "asc", limit: 0 }, columnSort: { key: JSON.stringify(["2025-12-01"]), label: "Dec 2025", measureIndex: 1, direction: "asc" } };
	assert.deepEqual(exportOrder(byColumn, positions), { order: { value: 1, direction: "asc", column: ["2025-12-01"] } }, "under the column it was sorted from");
	assert.deepEqual(exportOrder({ ...byColumn, rowRule: { ...byColumn.rowRule, direction: "desc" } }, positions), { order: { value: 1, direction: "desc" } }, "a sort made since is by totals");
	assert.equal(exportOrder({ ...pivot, rowRule: { measureIndex: 0, direction: "desc" } }, [-1, 0]), null, "a value the file does not write");
});

test("the on-plan band is one setting for every value compared with the same one", async () => {
	const { shareTolerance, siblingTolerance } = await import("./pivot-draft.js");
	const target = "__aggregate__sum__target_sales";
	const attainment = { function: "sum", column: "net_sales", showAs: "percentOfValue", compareTo: target };
	const variance = { function: "sum", column: "net_sales", showAs: "diffFromValue", compareTo: target, tolerance: 2 };
	const percent = { function: "sum", column: "net_sales", showAs: "percentDiffFromValue", compareTo: target, tolerance: 0.5 };
	const budget = { function: "sum", column: "net_sales", showAs: "diffFromValue", compareTo: "__aggregate__sum__budget", tolerance: 3 };
	const plain = { function: "sum", column: "net_sales" };
	const measures = [plain, attainment, variance, percent, budget];
	shareTolerance(measures, percent);
	assert.deepEqual([attainment.tolerance, variance.tolerance, budget.tolerance, plain.tolerance], [0.5, 0.5, 3, undefined]);
	delete percent.tolerance;
	shareTolerance(measures, percent);
	assert.deepEqual([attainment.tolerance, variance.tolerance, budget.tolerance], [undefined, undefined, 3], "cleared on all of them");
	budget.tolerance = 3;
	const fresh = { function: "sum", column: "net_sales", showAs: "diffFromValue", compareTo: "__aggregate__sum__budget" };
	assert.equal(siblingTolerance([...measures, fresh], fresh), 3, "a value newly compared with Budget takes its band");
	assert.equal(siblingTolerance(measures, plain), null);
});

test("a value moved to another field takes that field's summary, unless one was chosen", async () => {
	const { summaryForNewField } = await import("./pivot-draft.js");
	const typeOf = (key) => ({ labor_pct: "percent", net_sales: "currency", transactions: "number" })[key] || "";
	assert.equal(summaryForNewField("average", "labor_pct", "net_sales", typeOf), "sum", "Average of Labor % moved to Net sales is a Sum");
	assert.equal(summaryForNewField("sum", "net_sales", "labor_pct", typeOf), "average");
	assert.equal(summaryForNewField("max", "net_sales", "labor_pct", typeOf), "max", "a summary chosen on purpose stays");
	assert.equal(summaryForNewField("sum", "net_sales", "transactions", typeOf), "sum");
	assert.equal(summaryForNewField("count", "", "net_sales", typeOf), "count", "Count of Rows given a field stays a count");
});

test("the toolbar formats every value under the selection at once", async () => {
	const { formattedMeasures, sharedMeasureFormat } = await import("./pivot-draft.js");
	const measures = [
		{ column: "net_sales", fn: "sum", format: "currency", decimals: 0 },
		{ column: "transactions", fn: "sum", format: "automatic", decimals: null },
		{ column: "target_sales", fn: "sum", format: "automatic", decimals: null, source: "compare" },
	];
	const millions = formattedMeasures(measures, [0, 2], { format: "millions" });
	assert.deepEqual(millions.map((measure) => measure.format), ["millions", "automatic", "millions"], "only the selected values change");
	assert.equal(millions[0].decimals, null, "a new format brings its own decimals back");
	assert.equal(millions[1], measures[1], "an unselected value is left as it was");
	assert.equal(sharedMeasureFormat(millions, [0, 2]), "millions");
	assert.equal(sharedMeasureFormat(millions, [0, 1]), "mixed");
	const more = formattedMeasures(millions, [0, 2], { decimalsStep: 1 });
	assert.deepEqual(more.map((measure) => measure.decimals), [2, null, 2], "Millions shows one decimal, so one more is two");
	assert.deepEqual(formattedMeasures(measures, [1], { decimalsStep: -1 }), null, "no decimals to take away");
	assert.equal(formattedMeasures(measures, [0], { format: "date" }), null, "a pivot's value takes no date format");
	assert.equal(formattedMeasures(millions, [0, 2], { format: "millions" }), null, "already applied");
});

test("a value against another carries its flag rule to the file", async () => {
	const { exportFlag, exportValueColumns: written } = await import("./pivot-draft.js");
	const sales = { function: "sum", column: "net_sales" };
	const change = { ...sales, showAs: "percentDiffFromPreviousRow" };
	const flagOf = (measure) => written([sales, measure], [sales], [], [], { previousRows: true }).values[1].flag;
	assert.ok(flagOf(change));
	assert.equal(flagOf({ ...change, letters: false }), undefined, "with its letters off, a file has no F/U column");
	assert.deepEqual(exportFlag({ showAs: "percentOfValue", tolerance: 1 }, "percentOfValue"), { direction: "higher", tolerance: 1, zero: 0.0005 }, "a share reads to one decimal of a percent");
	assert.deepEqual(exportFlag({ showAs: "diffFromValue", direction: "lower", format: "millions" }, "diffFromValue"), { direction: "lower", zero: 50000 }, "$0.0M is no change");
	assert.deepEqual(exportFlag({ showAs: "diffFromValue", format: "currency", decimals: 0 }, "diffFromValue"), { direction: "higher", zero: 0.5 });
	assert.equal(exportFlag({ showAs: "percentDiffFromValue", format: "percent", decimals: 2 }, "percentDiffFromValue").zero, 0.00005, "12.34% reads to a ten-thousandth");
});

test("an Excel file of a pivot with columns compares each column with the one before it", () => {
	const sales = { function: "sum", column: "net_sales" };
	const change = { ...sales, showAs: "percentDiffFromPreviousColumn" };
	const laid = exportValueColumns([sales, change], [sales], columns, [], { previousColumns: true });
	assert.deepEqual(laid.values[1], { measure: 0, name: "Sum of Net sales (% difference from the previous column)", kind: "percentDiffFromPreviousColumn", compareTo: 0, code: "0.0%", flag: { direction: "higher", zero: 0.0005 } });
	assert.deepEqual(laid.plain, []);
	const flat = exportValueColumns([sales, change], [sales], columns);
	assert.deepEqual(flat.values[1], { measure: 0, name: "Sum of Net sales (values, not % difference from the previous column)" }, "a file without columns to compare writes the values, saying so");
	assert.deepEqual(flat.plain, ["% difference from the previous column"]);
});

test("an Excel file of a pivot with rows compares each row with the one above it", () => {
	const sales = { function: "sum", column: "net_sales" };
	const change = { ...sales, showAs: "percentDiffFromPreviousRow" };
	const laid = exportValueColumns([sales, change], [sales], columns, [], { previousRows: true });
	assert.deepEqual(laid.values[1], { measure: 0, name: "Sum of Net sales (% difference from the previous row)", kind: "percentDiffFromPreviousRow", compareTo: 0, code: "0.0%", flag: { direction: "higher", zero: 0.0005 } });
	assert.deepEqual(laid.plain, []);
	const lines = exportValueColumns([sales, change], [sales], columns, [], { previousColumns: true });
	assert.deepEqual(lines.plain, ["% difference from the previous row"], "a file without rows laid out writes the values, saying so");
});

test("a share of the total is sent as a share, in every file", () => {
	const pay = { function: "sum", column: "net_sales", name: "Share of pay", showAs: "percentOfGrand" };
	const written = exportValueColumns([pay], [{ function: "sum", column: "net_sales" }], columns);
	assert.deepEqual(written.values, [{ measure: 0, name: "Share of pay", kind: "percentOfGrand", compareTo: 0, code: "0.0%" }], "the server divides it by its total");
	assert.deepEqual(written.plain, [], "not 'written as plain values'");
});

test("a sort never clears a Top N or value filter: the clicks only flip the order", () => {
	const filter = { measureIndex: 1, direction: "asc", limit: 0, operator: "less_than", value: -0.02 };
	assert.deepEqual(nextHeaderRule(filter, 1), { ...filter, direction: "desc" });
	assert.deepEqual(nextHeaderRule({ ...filter, direction: "desc" }, 1), filter);
	assert.equal(keepsRows(filter), true);
	assert.equal(keepsRows({ measureIndex: 0, direction: "desc", limit: 10 }), true);
	assert.equal(keepsRows({ measureIndex: 0, direction: "desc", limit: 0, operator: "" }), false);
});

test("an automatic share shows a small one's first digits instead of 0.0%", async () => {
	const { percentDecimals, shareDecimals } = await import("./pivot-draft.js");
	assert.equal(shareDecimals(0.25), 1);
	assert.equal(shareDecimals(0.001), 1);
	assert.equal(shareDecimals(0.00012), 3); // 0.012%
	assert.equal(shareDecimals(0.0000004), 4); // 0.00004% is cut at four
	assert.equal(shareDecimals(0), 1);
	assert.equal(percentDecimals({ format: "percent", decimals: 2 }, 0.00012), 2, "chosen decimals win");
});

test("percentile values are named for their percentile", async () => {
	const { defaultMeasureLabel } = await import("./pivot-draft.js");
	const { aggregateFunctions } = await import("./field-keys.js");
	const columns = [{ key: "pay", label: "Pay", type: "currency" }];
	assert.equal(defaultMeasureLabel({ function: "p90", column: "pay" }, columns), "90th percentile of Pay");
	assert.deepEqual(aggregateFunctions.filter(([key]) => /^p\d+$/.test(key)).map(([, label]) => label), ["25th percentile", "75th percentile", "90th percentile"]);
});

test("Ratio fills in an amount over a count, as revenue per order is", async () => {
	const { ratioFields } = await import("./pivot-draft.js");
	const numbers = [{ key: "net_sales", type: "currency" }, { key: "transactions", type: "number" }, { key: "units", type: "number" }];
	assert.deepEqual(ratioFields("net_sales", numbers), { column: "net_sales", denominator: "transactions" });
	assert.deepEqual(ratioFields("transactions", numbers), { column: "net_sales", denominator: "transactions" }, "a count goes below the amount");
	assert.deepEqual(ratioFields("units", [{ key: "units", type: "number" }, { key: "weight", type: "number" }]), { column: "units", denominator: "weight" }, "with no amount, the value keeps its field");
});

test("the pivot's info bar names the latest whole month once, and says a range once", async () => {
	const { latestWholeText, periodName } = await import("./partial-periods.js");
	const spans = [{ column: "business_date", first: "2025-10-01", last: "2026-10-27" }];
	assert.equal(latestWholeText(["region", "business_date@month"], spans), "latest whole month Sep 2026");
	assert.equal(latestWholeText(["business_date@quarter"], spans), "latest whole quarter Q3 2026");
	assert.equal(latestWholeText(["business_date@month"], [{ column: "business_date", first: "2025-10-01", last: "2026-09-30" }]), "", "the last month is whole");
	assert.equal(latestWholeText(["region"], spans), "", "no period field");
	assert.match(latestWholeText(["business_date@week"], spans), /^latest whole week of [A-Z][a-z]{2} \d+, 2026$/, "a week is not named twice");
	assert.equal(periodName("2026-09-21", "week"), "week of Sep 21, 2026");
	const columns = [{ key: "business_date", label: "Business date", type: "date" }, { key: "net_sales", label: "Net sales", type: "currency" }];
	const base = { rowFields: ["business_date@month"], columnFields: [], pivot: { measures: [{ function: "sum", column: "net_sales" }] } };
	const open = pivotBannerText({ ...base, result: { leaf: {}, grandTotal: { spans } } }, columns, String);
	assert.match(open, /^Latest whole month Sep 2026 · Pivot: .+ · Business date: Oct 1, 2025 – Oct 27, 2026/);
	const whole = pivotBannerText({ ...base, result: { leaf: {}, grandTotal: { spans: [{ column: "business_date", first: "2025-11-01", last: "2026-09-30" }] }, wholePeriods: { kept: [{ column: "business_date", period: "month", first: "2025-11-01", last: "2026-09-30" }] } } }, columns, String);
	assert.equal((whole.match(/Nov 1, 2025 – Sep 30, 2026/g) || []).length, 1, whole);
	assert.match(whole, /^Whole months only, Nov 1, 2025 – Sep 30, 2026/);
	assert.match(whole, /totals cover every row in those periods$/);
	// first-time (round 26): "last month" quietly meant September when the data
	// ended in October and today is in December. The bar now says so plainly.
	const later = pivotBannerText({ ...base, result: { leaf: {}, grandTotal: { spans } }, today: "2026-12-26", dataSpans: spans }, columns, String);
	assert.match(later, /^Latest whole month Sep 2026 · Data ends Oct 27, 2026: there is no data for Nov or Dec 2026 · /);
	assert.doesNotMatch(pivotBannerText({ ...base, result: { leaf: {}, grandTotal: { spans } }, today: "2026-11-20", dataSpans: spans }, columns, String), /Data ends/, "no whole month is missing yet");
});

test("a time comparison with no period to work along says so under Show values as", async () => {
	const { timeShowAsNote } = await import("./pivot-draft.js");
	assert.match(timeShowAsNote("percentDiffFromPriorYear", { rows: ["region", "month"], columns: [] }), /Needs a date field grouped by day/);
	// first-time (round 25): which period last year is was said only in the cells' titles.
	assert.equal(timeShowAsNote("percentDiffFromPriorYear", { rows: ["region", "month@month"], columns: [] }), "Each month is compared with the same month a year before. Where the pivot has no month a year before, the cell shows –.");
	assert.match(timeShowAsNote("percentDiffFromPriorYear", { rows: ["region"], columns: ["month@quarter"] }), /^Each quarter is compared with the same quarter a year before/);
	assert.match(timeShowAsNote("priorYear", { rows: ["month@week"], columns: [] }), /^Along weeks, last year is the same week 52 weeks back/);
	assert.match(timeShowAsNote("priorYear", { rows: ["month@fy4"], columns: [] }), /same fiscal period a year before/);
	assert.equal(timeShowAsNote("yearToDate", { rows: ["month@month"], columns: [] }), "");
	assert.match(timeShowAsNote("priorYear", { rows: ["month@day"], columns: [] }), /52 weeks back, or the same date/);
	assert.equal(timeShowAsNote("runningTotal", { rows: ["month@day"], columns: [] }), "");
	assert.equal(timeShowAsNote("normal", { rows: ["region"], columns: [] }), "");
});

// marketing (round 24): a store's 0.012% share read 0.0% in the file and the email.
test("a share's file format has the decimals its cells were shown with", () => {
	const share = { function: "sum", column: "sales", showAs: "percentOfGrand" };
	forgetShownShareDecimals();
	assert.equal(valueFileCode(share, "percentOfValue"), "0.0%");
	noteShownShareDecimals(share, 1);
	noteShownShareDecimals(share, 3);
	noteShownShareDecimals(share, 1);
	assert.equal(valueFileCode(share, "percentOfValue"), "0.000%", "the most any cell needed");
	assert.equal(valueFileCode({ ...share, showAs: "percentOfRow" }, "percentOfValue"), "0.0%", "another way of showing it is apart");
	forgetShownShareDecimals();
	assert.equal(valueFileCode(share, "percentOfValue"), "0.0%", "a new drawing starts again");
});

// scale (round 26): a cut-short pivot said only "the first 500 cells"; it says
// of how many when that is known, counted by the warehouse or from its totals.
test("a cut-short pivot says how many cells it has in all, when that is known", async () => {
	const { cellsInAll } = await import("./pivot-draft.js");
	const base = { rowFields: ["region"], columnFields: ["status"], pivot: { rows: ["region"], columns: ["status"], measures: [] }, empty: false };
	assert.match(pivotBannerText({ ...base, result: { leaf: { truncated: true, groups: 120900 } } }, columns, format), /only the first 500 of 120900 cells were read, the rest show …/);
	const fromTotals = { leaf: { truncated: true }, rowTotals: { rows: Array(100).fill({}) }, columnTotals: { rows: Array(13).fill({}) } };
	assert.match(pivotBannerText({ ...base, result: fromTotals }, columns, format), /only the first 500 of up to 1300 cells were read/, "rows × columns is at most how many there are");
	assert.deepEqual(cellsInAll({ rows: ["region"], columns: [] }, { leaf: { truncated: true }, rowTotals: { rows: Array(700).fill({}) } }), { count: 700, upTo: false }, "rows alone are counted exactly");
	assert.equal(cellsInAll(base.pivot, { ...fromTotals, rowTotals: { rows: Array(100).fill({}), truncated: true } }), null, "totals cut short too say nothing");
});

// scale (round 26): a Top 10 whose 10th tied with rows left out said nothing.
test("a Top N says how many rows left out tie with the last one kept", async () => {
	const { tieText } = await import("./pivot-draft.js");
	const pivot = { measures: [{ function: "sum", column: "net_sales" }], rowRule: { measureIndex: 0, direction: "desc", limit: 10 } };
	assert.equal(tieText(pivot, { tiedPastLimit: 3 }), " · 3 more rows tie with the 10th, left out by label order");
	assert.equal(tieText({ ...pivot, rowRule: { ...pivot.rowRule, limit: 1 } }, { tiedPastLimit: 1 }), " · 1 more row ties with the 1st, left out by label order");
	assert.equal(tieText({ ...pivot, rowRule: { ...pivot.rowRule, limit: 12 } }, { tiedPastLimit: 2 }), " · 2 more rows tie with the 12th, left out by label order");
	assert.equal(tieText(pivot, { tiedPastLimit: 0 }), "");
	assert.equal(tieText(pivot, {}), "", "not known, not said");
	assert.equal(tieText({ ...pivot, rowRule: { ...pivot.rowRule, limit: 0, operator: "greater_than" } }, { tiedPastLimit: 4 }), "", "a value filter has no Nth place");
	const banner = { rowFields: ["region"], columnFields: [], pivot, result: { leaf: {}, tiedPastLimit: 2 }, empty: false };
	assert.match(pivotBannerText(banner, columns, format), /· Top 10 by Net sales · 2 more rows tie with the 10th, left out by label order · totals/);
});

// first-time (round 26): + Add value added a field unasked; it offers them.
test("+ Add value offers the fields to add, the likeliest first, then a count", async () => {
	const { addValueChoices } = await import("./pivot-draft.js");
	const numbers = [{ key: "net_sales", label: "Net sales", type: "currency" }, { key: "transactions", label: "Transactions", type: "number" }, { key: "labor_pct", label: "Labor %", type: "percent" }];
	const choices = addValueChoices([{ function: "sum", column: "net_sales" }], numbers, ["labor_pct"]);
	assert.deepEqual(choices.map((choice) => choice.label), ["Sum of Net sales", "Sum of Transactions", "Average of Labor %", "Count of Rows"]);
	assert.deepEqual(choices[2].measure, { function: "average", column: "labor_pct" });
	assert.deepEqual(addValueChoices([{ function: "count", column: "" }], numbers, ["labor_pct"]).map((choice) => choice.id), ["field:net_sales", "field:transactions", "field:labor_pct", "count"]);
	assert.deepEqual(addValueChoices([], [], []).map((choice) => choice.label), ["Count of Rows"], "a table without numbers offers a count");
});

test("a date sits on the pivot once, and once more as a day of the week or month of the year", () => {
	const draft = { rows: ["date@monthofyear"], columns: [], measures: [] };
	assert.deepEqual(placeField(draft, "columns", "date@year"), { rows: ["date@monthofyear"], columns: ["date@year"] });
	assert.deepEqual(placeField({ ...draft, columns: ["date@year"] }, "rows", "date@month"), { rows: ["date@monthofyear", "date@month"], columns: [] }, "another period replaces the year");
	assert.deepEqual(placeField(draft, "columns", "date@weekday"), { rows: [], columns: ["date@weekday"] }, "and another part of the calendar the month");
	assert.deepEqual(placeField(draft, "columns", "date"), { rows: [], columns: ["date"] }, "the exact date still moves");
});

test("a value's rolling condition needs a count the server takes", () => {
	const draft = (value) => ({ rows: ["region"], columns: [], measures: [{ function: "sum", column: "net_sales", when: { column: "day", operator: "last_n_months", value } }] });
	assert.equal(draftProblem(draft("3")), "");
	assert.equal(draftProblem(draft("500")), "A value's condition: Type how many months, from 1 to 120.");
});

test("a cut-short pivot names the outer groups it does not show, a few at most", () => {
	assert.equal(missingText([]), "");
	assert.equal(missingText(["West"]), "; West not shown");
	assert.equal(missingText(["Southwest", "West"]), "; Southwest and West not shown");
	assert.equal(missingText(["A", "B", "C", "D", "E"]), "; A, B, C and 2 more not shown");
});

// marketing (round 28): Month of year in Rows was moved, not joined by the years, from the field list.
test("a date by month of year on one axis joins the other by year from the field list", async () => {
	const { addedKey } = await import("./pivot-draft.js");
	const draft = { rows: ["day@monthofyear"], columns: [], measures: [] };
	assert.equal(addedKey(draft, "columns", "day@monthofyear"), "day@year");
	assert.equal(addedKey(draft, "rows", "day@monthofyear"), "day@monthofyear", "on its own axis nothing changes");
	assert.equal(addedKey({ ...draft, rows: ["day@month"] }, "columns", "day@month"), "day@month", "a month moves, as before");
	assert.equal(addedKey({ ...draft, columns: ["day@year"] }, "columns", "day@monthofyear"), "day@monthofyear", "placed twice already");
	assert.equal(addedKey(draft, "columns", "region"), "region");
});

test("a ratio column is offered as an average, after the amounts", async () => {
	const { isRateColumn, summaryType } = await import("./pivot-draft.js");
	const rate = (expression) => isRateColumn({ calculated: true, expression });
	for (const formula of ["=[Net sales] / [Transactions]", "=ROUND([Net sales]/[Transactions], 2)", "=[A] / NULLIF([B], 0)", "=([A]-[B])/[A]"]) assert.equal(rate(formula), true, formula);
	for (const formula of ["=[Net sales] / 12", "=[Net sales] * [Rate]", "=[Net sales] / [Units] * [Orders]", '=[Region] & " a/[b]"']) assert.equal(rate(formula), false, formula);
	assert.equal(summaryType({ type: "currency" }), "currency");
	assert.equal(summaryType({ type: "currency", calculated: true, expression: "=[A]/[B]" }), "percent");
});

// scale (round 29): 5,000 cells was the most, and a cut pivot offered nothing to press.
test("the cell limit goes to 25,000, or 100,000 for one or two values, and a cut pivot is offered more", async () => {
	const { largestLeafLimit, leafCap, widerLimit } = await import("./pivot-draft.js");
	const pivot = (values, leafLimit) => ({ rows: ["a"], columns: ["b"], measures: Array.from({ length: values }, () => ({ function: "count", column: "" })), leafLimit });
	assert.deepEqual([1, 2, 3, 8].map((values) => largestLeafLimit(pivot(values))), [100_000, 100_000, 25_000, 25_000]);
	assert.equal(leafCap(pivot(3, 100_000)), 25_000, "a third value brings the limit down, as the server's");
	const cut = (groups) => ({ leaf: { truncated: true, groups } });
	assert.equal(widerLimit(pivot(1, 5000), cut(7_000)), 10_000, "the first that holds it all");
	assert.equal(widerLimit(pivot(1, 5000), cut(80_604)), 100_000);
	assert.equal(widerLimit(pivot(1, 5000), cut(2_000_000)), 10_000, "none holds it: the next one");
	assert.equal(widerLimit(pivot(1, 5000), cut(null)), 10_000);
	assert.equal(widerLimit(pivot(1, 100_000), cut(2_000_000)), null, "there is no higher one");
	assert.equal(widerLimit(pivot(1), { leaf: { truncated: false } }), null);
});

test("a pivot's order changes with its ranking or sort, not with a value or a limit", async () => {
	const { rowOrderOf } = await import("./pivot-draft.js");
	const sales = { function: "sum", column: "sales" }, count = { function: "count", column: "" };
	const rule = { measureIndex: 0, direction: "desc", limit: 0, operator: "", value: 0 };
	const pivot = { rows: ["region"], columns: [], measures: [sales], rowRule: rule };
	const order = rowOrderOf(pivot);
	assert.equal(rowOrderOf({ ...pivot, measures: [count, sales], rowRule: { ...rule, measureIndex: 1 }, leafLimit: 5000 }), order, "ranked by the same value, now the second");
	assert.notEqual(rowOrderOf({ ...pivot, rowRule: { ...rule, direction: "asc" } }), order);
	assert.notEqual(rowOrderOf({ ...pivot, rowRule: { ...rule, limit: 10 } }), order);
	assert.notEqual(rowOrderOf({ ...pivot, rowRule: null }), order);
	assert.notEqual(rowOrderOf({ ...pivot, rowRule: null, labelSort: "desc" }), rowOrderOf({ ...pivot, rowRule: null }));
});

// scale (round 30): 500 of 1,550 restaurants were listed under a grand total of them all, unsaid.
test("a cut pivot says how many of its rows are missing", () => {
	const pivot = { rows: ["region", "restaurant"], columns: [], measures: [{ function: "count", column: "" }], leafLimit: 500 };
	const totals = (rows, more) => ({ rows: Array.from({ length: rows }, () => ({})), truncated: true, ...more });
	const cut = (more = {}) => ({ leaf: { rows: [], truncated: true }, rowTotals: totals(500, more) });
	assert.deepEqual(rowsLeftOut(pivot, cut({ groups: 1550 })), { shown: 500, all: 1550, left: 1050 });
	assert.deepEqual(rowsLeftOut(pivot, cut()), { shown: 500, all: null, left: null }, "not counted, no number");
	assert.equal(rowsLeftOut(pivot, { ...cut(), rowTotals: { rows: [{}], truncated: false } }), null, "every row is listed");
	assert.equal(rowsLeftOut(pivot, { leaf: {}, rowTotals: totals(500) }), null, "nothing was cut");
	const text = (result, of = pivot) => pivotBannerText({ rowFields: ["region", "restaurant"], columnFields: of.columns, pivot: of, result }, [], String);
	assert.match(text(cut({ groups: 1550 })), /cell limit reached: 1050 of 1550 rows are missing, though the grand total counts them; only the first 500 .*cells were read \(raise/);
	assert.match(text(cut()), /only 500 rows are listed and more are missing, though the grand total counts them/);
	assert.match(text(cut({ groups: 1550 }), { ...pivot, columns: ["status"] }), /cells were read, others in these rows show … \(raise/);
	const read = { ...cut({ groups: 1550 }), leaf: { truncated: true, rows: [{ region: "West", restaurant: "R1", status: "a" }, { region: "West", restaurant: "R1", status: "b" }] } };
	assert.match(text(read, { ...pivot, columns: ["status"] }), /cells were read, enough for 1 of the 500 rows listed, other cells show … \(raise/);
});

test("a step of decimals starts from what the value shows on Automatic", async () => {
	const { formattedMeasures } = await import("./pivot-draft.js");
	const measures = [{ function: "average", column: "ratio", format: "automatic", decimals: null }, { function: "sum", column: "sales", format: "automatic", showAs: "percentOfGrand", decimals: null }];
	const ratio = new Map([[0, { decimals: 6, percent: false }]]);
	assert.equal(formattedMeasures(measures, [0], { decimalsStep: -1, shown: ratio })[0].decimals, 5, "0.737267 becomes 0.73727");
	assert.equal(formattedMeasures(measures, [0], { decimalsStep: 1, shown: ratio }), null, "a pivot value has at most 6");
	assert.equal(formattedMeasures(measures, [0], { decimalsStep: 1, shown: new Map([[0, { decimals: 4, percent: false }]]) })[0].decimals, 5);
	const [, share] = formattedMeasures(measures, [1], { decimalsStep: 1, shown: new Map([[1, { decimals: 1, percent: true }]]) });
	assert.equal(share.decimals, 2, "16.7% becomes 16.67%");
	assert.equal(share.format, "percent");
});

// supply (round 30): Sort as one list was greyed out until two other settings were changed.
test("sorting as one list sets the layout it needs and says what changed", () => {
	const two = { rows: ["region", "day@month"] };
	assert.equal(flatProblem(two), "");
	assert.match(flatProblem({ rows: ["region"] }), /needs two row fields/);
	const { layout, changed } = asFlatList(two);
	assert.equal(flatRows({ ...two, ...layout }), true);
	assert.equal(changed, "set Row labels to Tabular and turned Subtotals off");
	assert.equal(asFlatList({ ...two, layout: "tabular" }).changed, "turned Subtotals off");
	assert.equal(asFlatList({ ...two, ...layout }).changed, "");
});

// hr (round 30): a value against last year on exact dates showed only dashes.
test("a value along periods finds the exact date to group", () => {
	const isDate = (key) => key === "day";
	const at = (rows, columns = [], showAs = "percentDiffFromPriorYear") => exactDateToGroup(showAs, { rows, columns }, isDate);
	assert.deepEqual(at(["region", "day"]), { axis: "rows", index: 1, column: "day" });
	assert.deepEqual(at(["region"], ["day"]), { axis: "columns", index: 0, column: "day" });
	assert.equal(at(["region", "day@month"]), null, "it has its periods");
	assert.equal(at(["region"]), null, "no date to group");
	assert.equal(at(["day", "region"]), null, "grouping a date that is not last would not help");
	assert.equal(at(["day"], [], "percentDiffFromPreviousRow"), null, "row by row works along exact dates");
});

// hr (round 30): a search for a restricted field was an empty list and no word.
test("the field list says what it leaves out", () => {
	const columns = [{ key: "sales", label: "Net sales" }, { key: "region", label: "Region" }, { key: "c", label: "Double txn", calculated: true }];
	assert.equal(fieldsNote(columns, ["sales"], "", true), "", "nothing to explain until it is looked for");
	assert.equal(fieldsNote(columns, ["sales"], "net", true), "Net sales is restricted in this workbook, so a pivot does not offer it.");
	assert.equal(fieldsNote(columns, ["sales"], "zzz", true), "No field matches “zzz”.");
	assert.equal(fieldsNote(columns, [], "region", true), "");
	assert.match(fieldsNote(columns, [], "", false), /^Double txn is a calculated column worked out in the browser/);
});

// firstrun (round 31): nothing in the pivot's ranking section said which of its lists sorts, nor by what.
test("Sort and filter rows says whether the totals or one column sort the rows", () => {
	const draft = { rows: ["region"], columns: ["date@month"], measures: [{ function: "sum", column: "sales" }], rowRule: { measureIndex: 0, direction: "desc", limit: 0 } };
	assert.match(sortBasisText(draft), /^By each row's total\. To sort by one column/);
	const sorted = { ...draft, columnSort: { key: "k", label: "Sep 2026", measureIndex: 0, direction: "desc" } };
	assert.match(sortBasisText(sorted), /^Sorted by Sep 2026, whose heading was clicked/);
	assert.match(sortBasisText({ ...sorted, rowRule: { ...draft.rowRule, limit: 10 } }), /^By each row's total/, "a Top 10 goes by the totals");
	assert.equal(sortBasisText({ ...draft, columns: [] }), "By the value you choose");
});

test("the banner says the subtotals of a Top N inside each group cover only the rows shown", () => {
	const banner = (pivot, result = {}) => pivotBannerText({ rowFields: ["region", "status"], columnFields: [], pivot: { measures: [{ function: "count", column: "" }], ...pivot }, result: { leaf: {}, ...result }, empty: false }, columns, format);
	const rowRule = { measureIndex: 0, direction: "desc", limit: 10, field: "status" };
	assert.match(banner({ rowRule }), /· grand totals cover the whole table, subtotals only the rows shown$/);
	assert.match(banner({ rowRule: { ...rowRule, field: "region" } }), /· totals cover the whole table$/, "whole regions kept: their subtotals are whole");
	assert.match(banner({ rowRule, layout: { subtotals: false } }), /· totals cover the whole table$/, "no subtotals shown");
	assert.match(banner({ rowRule }, { rankedHere: true, levelTotals: [{ depth: 1 }] }), /· totals cover the whole table$/, "a rule on a shown value keeps the region's own subtotals");
});

test("a pivot's cells are counted one way, and both counts are named when they differ", async () => {
	const { pivotCellCount } = await import("./pivot-draft.js");
	const result = (count, leaf = {}) => ({ leaf: { rows: Array(count).fill({}), ...leaf } });
	assert.deepEqual(pivotCellCount({}, result(4), 4), { rows: 4, cells: "4 values" });
	assert.deepEqual(pivotCellCount({}, result(1), 1), { rows: 1, cells: "1 value" });
	assert.deepEqual(pivotCellCount({}, result(13434), 20163), { rows: 20163, cells: "20,163 values", withRows: 13434 });
	const cut = result(500, { truncated: true, groups: 13434 });
	assert.deepEqual(pivotCellCount({}, cut, 6500), { rows: 500, cells: "500 of 13,434 pivot cells read" }, "cut off, the number the banner gives, not the cells drawn");
	assert.match(pivotBannerText({ rowFields: ["region"], columnFields: ["status"], pivot: { rows: ["region"], columns: ["status"], measures: [{}] }, result: cut, empty: false }, columns, (value) => value.toLocaleString("en-US")), /only the first 500 of 13,434 cells were read/);
});

// Found while building round 31's fixes: after a reload the panel said "Changes not applied yet" on an untouched pivot.
test("a pivot opened with the workbook is applied as it stands, whatever defaults the panel fills in", async () => {
	const { draftIsApplied, normalizeMeasure } = await import("./pivot-draft.js");
	const pivot = { rows: ["region"], columns: [], measures: [{ function: "sum", column: "sales" }], rowRule: null };
	const draft = structuredClone(pivot);
	draft.measures.forEach(normalizeMeasure);
	assert.equal(draftIsApplied(draft, pivot), true);
	assert.deepEqual(pivot.measures[0], { function: "sum", column: "sales" }, "comparing changes neither");
	draft.measures[0].decimals = 2;
	assert.equal(draftIsApplied(draft, pivot), false, "a chosen setting is a change");
});

test("a change from the previous column is headed by the period it is from", async () => {
	const { previousPeriodHeading } = await import("./pivot-draft.js");
	const sales = { function: "sum", column: "net_sales" };
	const change = { ...sales, showAs: "percentDiffFromPreviousColumn" };
	const at = (...values) => ({ label: values.join(" · "), path: values.map((value) => ({ dimension: "x", value })) });
	const heading = (measure, measures, before = at("Aug 2026"), column = at("Sep 2026")) => previousPeriodHeading(measure, measures, before, column, "Sum of Net sales");
	assert.equal(heading(change, [sales, change]), "% change from Aug 2026");
	assert.equal(heading(change, [sales, { function: "sum", column: "orders" }, change]), "Sum of Net sales, % change from Aug 2026", "named when it could be another value's");
	assert.equal(heading({ ...change, showAs: "diffFromPreviousColumn" }, [sales]), "Change from Aug 2026");
	assert.equal(heading(change, [sales, change], at("West", "Aug"), at("West", "Sep")), "% change from Aug");
	assert.equal(heading(change, [sales, change], at("East", "Dec"), at("West", "Jan")), "% change from East · Dec");
	assert.equal(heading({ ...change, name: "MoM %" }, [sales]), "", "a name of its own stays");
	assert.equal(heading(change, [sales, change], null), "", "the first column has none before it");
});

test("a count of rows the pivot already shows stays when a value is added", async () => {
	// hr (round 34): + Add value took away the headcount that was built.
	const { withAddedMeasure, tickField } = await import("./pivot-draft.js");
	const count = { function: "count", column: "" };
	const sum = { function: "sum", column: "net" };
	assert.deepEqual(withAddedMeasure([count], sum, [count]), [count, sum]);
	assert.deepEqual(withAddedMeasure([count], sum, [sum]), [sum], "one that is not on screen is a new pivot's");
	const ticked = tickField({ rows: [], columns: [], measures: [count] }, { key: "net", label: "Net" }, "net", true, "", [count]);
	assert.equal(ticked.measures.length, 2);
});

test("a change with nothing before it is headed shortly, naming its value", async () => {
	const { changeHeading } = await import("./pivot-draft.js");
	const change = { function: "sum", column: "net", showAs: "percentDiffFromPreviousColumn" };
	assert.equal(changeHeading(change, [change], "Sum of Net"), "Sum of Net, % change");
	assert.equal(changeHeading({ ...change, showAs: "diffFromPreviousColumn" }, [change], "Sum of Net"), "Sum of Net, change");
	assert.equal(changeHeading({ ...change, name: "MoM" }, [change], "Sum of Net"), "", "a name of its own stays");
	assert.equal(changeHeading({ ...change, showAs: "normal" }, [change], "Sum of Net"), "");
});

test("columns picked for a chart go where ticking them would, dates grouped, and no more than fit", async () => {
	const { draftOfColumns } = await import("./pivot-draft.js");
	const columns = [{ key: "day", type: "date" }, { key: "region", type: "text" }, { key: "sales", type: "currency" }];
	const options = { isNumber: (column) => column.type === "currency", bucketOf: (column) => (column.type === "date" ? "month" : "") };
	const { draft, placed } = draftOfColumns({ rows: [], columns: [], measures: [] }, columns, options);
	assert.deepEqual([draft.rows, draft.columns, draft.measures.map((measure) => [measure.function, measure.column])], [["day@month", "region"], [], [["sum", "sales"]]]);
	assert.equal(placed.length, 3);
	const many = Array.from({ length: 12 }, (_, index) => ({ key: `t${index}`, type: "text" }));
	const full = draftOfColumns({ rows: [], columns: [], measures: [] }, many, options);
	assert.ok(full.placed.length < 12 && full.draft.rows.length + full.draft.columns.length === full.placed.length);
});

test("a file has the rows a Top N keeps in the order they are shown", async () => {
	const { exportOrder } = await import("./pivot-draft.js");
	const sales = { function: "sum", column: "net_sales" };
	const rule = { measureIndex: 0, direction: "desc", limit: 10, shownDirection: "asc" };
	const values = [{ measure: 0, name: "Sales" }];
	assert.deepEqual(exportOrder({ rows: ["region"], measures: [sales], rowRule: rule }, [0], values), { order: { value: 0, direction: "asc" } }, "the warehouse keeps the ten largest; the file writes them smallest first");
	const shown = { ...sales, showAs: "percentDiffFromValue", compareTo: "x" };
	assert.deepEqual(exportOrder({ rows: ["region"], measures: [shown], rowRule: rule }, [0], [{ measure: 0, kind: "percentDiffFromValue" }]), { order: { value: 0, direction: "desc", limit: 10, field: "region", shown: "asc" } }, "a file that ranks them itself is told both");
});

test("a count against another period starts as neither good nor bad", async () => {
	const { varianceChoice } = await import("./pivot-draft.js");
	const counted = { function: "count", showAs: "percentDiffFromPreviousColumn" };
	assert.equal(varianceChoice(counted).direction, "neither");
	assert.equal(varianceChoice(counted).letters, false);
	assert.equal(varianceChoice({ ...counted, direction: "higher" }).direction, "higher");
	assert.equal(varianceChoice({ function: "sum", showAs: "percentDiffFromPreviousColumn" }).direction, "higher");
	assert.equal(varianceChoice({ function: "count", showAs: "percentOfValue" }).direction, "higher");
});
