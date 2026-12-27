import test from "node:test";
import assert from "node:assert/strict";
import { quietScanNote, countingRead, valuesRead, costLine, rowsInWords, scanApprovalKey, scanApprovedFor, scanConfirmation, scanScope, storedApprovals, warehouseNote } from "./scan-rules.js";

test("only a very large table, not yet agreed to, needs a question", () => {
	assert.equal(scanConfirmation({ rows: 5_000_000, what: "Column statistics", approved: false }), null);
	assert.equal(scanConfirmation({ rows: null, what: "Column statistics", approved: false }), null, "an unknown size asks nothing");
	assert.equal(scanConfirmation({ rows: 2_000_000_000, what: "Column statistics", approved: true }), null);
	const big = scanConfirmation({ rows: 1_248_395_172, what: "Column statistics", approved: false });
	assert.match(big.text, /^Column statistics reads about 1\.2 billion rows/);
	assert.match(scanConfirmation({ rows: 250_000_000, what: "Totalling a column", approved: false }).text, /about 250 million rows/);
	assert.equal(big.confirm, "Continue");
});

test("agreeing to one kind of read covers only that kind, unless every read was agreed to", () => {
	const approved = new Set([scanApprovalKey("DB.S.T", "Column statistics")]);
	assert.equal(scanApprovedFor(approved, "DB.S.T", "Column statistics"), true);
	assert.equal(scanApprovedFor(approved, "DB.S.T", "Totalling whole columns"), false, "a whole-column formula still asks");
	assert.equal(scanApprovedFor(approved, "DB.S.T", "Totalling the selection"), true, "a selected column's statistics and its summary are one kind");
	approved.add(scanApprovalKey("DB.S.T", "Totalling whole columns"));
	assert.equal(scanApprovedFor(approved, "DB.S.T", "Looking values up across the table"), true, "whole-column formulas are one kind");
	assert.equal(scanApprovedFor(approved, "DB.S.T", "Ranking whole columns"), false);
	assert.equal(scanApprovedFor(approved, "DB.S.OTHER", "Column statistics"), false, "another table still asks");
	approved.add(scanApprovalKey("DB.S.T", "", true));
	assert.equal(scanApprovedFor(approved, "DB.S.T", "Showing unique rows"), true, "don't ask again covers every read of the table");
	assert.equal(scanApprovedFor(undefined, "DB.S.T", "x"), false);
});

test("the question says what Continue covers, and for how long", () => {
	assert.equal(scanScope("Totalling whole columns"), "whole-column formulas");
	assert.equal(scanScope("Column statistics"), "column statistics and totals");
	assert.equal(scanScope("Showing unique rows"), "showing unique rows");
	assert.equal(scanScope("Building a pivot"), "pivots, and changes to them,", "one agreement covers every pivot of the table");
	assert.equal(scanApprovedFor(new Set([scanApprovalKey("T", "Building a pivot")]), "T", "Building a pivot"), true);
	assert.equal(scanApprovedFor(new Set([scanApprovalKey("T", "Building a pivot")]), "T", "Column statistics"), false, "agreeing to pivots does not cover other reads");
	const formula = scanConfirmation({ rows: 1_248_395_172, what: "Totalling whole columns", approved: false });
	assert.match(formula.text, /Continue covers whole-column formulas on this table until this tab is closed/);
});

test("agreements kept for the tab are read back, and anything else is ignored", () => {
	const kept = [scanApprovalKey("DB.S.T", "Totalling whole columns"), scanApprovalKey("DB.S.T", "", true)];
	assert.deepEqual([...storedApprovals(JSON.stringify(kept))], kept);
	assert.equal(scanApprovedFor(storedApprovals(JSON.stringify(kept)), "DB.S.T", "Showing unique rows"), true);
	assert.equal(storedApprovals("not json").size, 0);
	assert.equal(storedApprovals(JSON.stringify({ a: 1 })).size, 0);
	assert.equal(storedApprovals(JSON.stringify([1, "no separator"])).size, 0);
	assert.equal(storedApprovals(null).size, 0);
});

test("the question names the warehouse and its credit rate when known", () => {
	assert.equal(warehouseNote("ANALYTICS_WH", { warehouseSize: "X-Small", creditsPerHour: 1 }), " It runs on ANALYTICS_WH (X-Small, 1 credit an hour while it runs).");
	assert.equal(warehouseNote("BIG_WH", { warehouseSize: "Large", creditsPerHour: 8 }), " It runs on BIG_WH (Large, 8 credits an hour while it runs).");
	assert.equal(warehouseNote("", null), "");
	const big = scanConfirmation({ rows: 1_248_395_172, what: "Column statistics", approved: false, warehouse: "DEMO_WH", info: { warehouseSize: "X-Small", creditsPerHour: 1 } });
	assert.match(big.text, /uses warehouse credits\. It runs on DEMO_WH \(X-Small, 1 credit an hour while it runs\)\. A filter/);
	assert.equal(big.what, "Column statistics");
});

test("with a filter on, the question says how many rows match, not only the table's size", () => {
	const filtered = scanConfirmation({ rows: 1_248_395_172, what: "Column statistics", approved: false, narrowed: true, matching: 17_544_538 });
	assert.equal(filtered.title, "Read the matching rows?");
	assert.match(filtered.text, /^Column statistics works over the 17\.5 million rows that match the filters and search, which Snowflake finds by reading up to 1\.2 billion rows\./);
	const counting = scanConfirmation({ rows: 1_248_395_172, what: "Column statistics", approved: false, narrowed: true, matching: null });
	assert.match(counting.text, /works over the rows that match the filters and search/, "a count not yet known is not guessed");
	assert.match(scanConfirmation({ rows: 1_248_395_172, what: "Unique rows", approved: false, narrowed: true, matching: 1 }).text, /the 1 row that match/);
	assert.equal(scanConfirmation({ rows: 1_248_395_172, what: "Totalling the whole table", approved: false, narrowed: true, matching: 5 }).title, "Read the whole table?", "a whole-table total leaves the filters aside");
	const whole = scanConfirmation({ rows: 1_248_395_172, what: "Column statistics", approved: false });
	assert.equal(whole.title, "Read the whole table?");
	assert.doesNotMatch(whole.text, /match the filters/);
	assert.equal(rowsInWords(250_400_000), "250 million");
	assert.deepEqual([rowsInWords(1_248_395_172), rowsInWords(17_544_538), rowsInWords(2_450_000), rowsInWords(48_000)], ["1.2 billion", "17.5 million", "2.5 million", "48,000"]);
});

test("a read of every row says no filter narrows it", () => {
	const question = scanConfirmation({ rows: 1_200_000_000, what: "A whole-column formula such as RANK or SUM", approved: false, wholeTable: true });
	assert.match(question.text, /reads every row, whatever the search and filters, each time the sheet loads a page/);
	assert.doesNotMatch(question.text, /narrows/);
});

test("the question leads with the read and its cost, and folds the rest away", () => {
	const question = scanConfirmation({ rows: 1_248_395_172, what: "Column statistics", approved: false, warehouse: "DEMO_WH", info: { warehouseSize: "X-Small", creditsPerHour: 1 } });
	assert.equal(question.lead, "Column statistics reads about 1.2 billion rows in Snowflake. It uses warehouse credits: 1 credit an hour on DEMO_WH (X-Small) while it runs. Continue covers column statistics and totals on this table until this tab is closed.", "how long Continue lasts is said up front");
	assert.match(question.details, /^It can take a while\. A filter or search narrows what it works over\. They run again by themselves/);
	assert.equal(costLine("", null), "It uses warehouse credits.");
	assert.equal(costLine("ANALYTICS_WH", null), "It uses warehouse credits on ANALYTICS_WH.");
});

// scale (round 24): one Continue for a total under a search covered a SUM of the whole table once the search was cleared.
test("an agreement to total the matching rows covers reads of up to that many rows", async () => {
	const { scanApprovalKey, scanApprovedFor, scanConfirmation, scanReadRows } = await import("./scan-rules.js");
	const what = "Totalling the selection";
	const question = scanConfirmation({ rows: 1_248_395_172, what, approved: false, narrowed: true, matching: 132_246 });
	assert.equal(question.reads, 132_246);
	assert.match(question.lead, /over up to 132,246 rows, until this tab is closed; a larger read, such as the whole table, asks again\./);
	const approved = new Set([scanApprovalKey("orders", what, false, question.reads)]);
	assert.equal(scanApprovedFor(approved, "orders", what, 132_246), true);
	assert.equal(scanApprovedFor(approved, "orders", "Column statistics", 9_000), true, "a smaller read of the same kind");
	assert.equal(scanApprovedFor(approved, "orders", what, 1_248_395_172), false, "the whole table asks again");
	assert.equal(scanApprovedFor(approved, "orders", what, null), false, "a read of unknown size asks again");
	assert.equal(scanApprovedFor(approved, "other", what, 10), false, "another table");
	assert.equal(scanReadRows({ rows: 500, what, narrowed: true, matching: null }), 500, "uncounted, with nothing to name it by: up to the whole table");
	const uncounted = scanConfirmation({ rows: 1_248_395_172, what, approved: false, narrowed: true, scope: "search R4444" });
	assert.equal(uncounted.reads, "q:search R4444");
	assert.match(uncounted.lead, /Continue covers column statistics and totals under this search and these filters until this tab is closed; other rows ask again\./);
	const underSearch = new Set([scanApprovalKey("orders", what, false, uncounted.reads)]);
	assert.equal(scanApprovedFor(underSearch, "orders", what, "q:search R4444"), true);
	assert.equal(scanApprovedFor(underSearch, "orders", what, "q:search R2029"), false, "another search asks again");
	assert.equal(scanApprovedFor(underSearch, "orders", what, 10), false, "it gives no row allowance");
	const whole = scanConfirmation({ rows: 1_248_395_172, what, approved: false });
	assert.equal(whole.reads, 1_248_395_172);
	assert.match(whole.lead, /Continue covers column statistics and totals on this table until this tab is closed\./);
	assert.equal(scanApprovedFor(new Set([scanApprovalKey("orders", what, true)]), "orders", what, 1_248_395_172), true, "Don't ask again covers every read");
	assert.equal(scanApprovedFor(new Set(["orders\u001fColumns"]), "orders", what, 1_248_395_172), true, "an agreement kept from before covers the table");
});

// first-time (round 26): the demo asked about warehouse credits it never charges.
test("on demo data the question says nothing is charged, not what credits it uses", () => {
	const info = { warehouseSize: "X-Small", creditsPerHour: 1, sample: true };
	const question = scanConfirmation({ rows: 1_200_000_000, what: "Building a pivot", approved: false, warehouse: "DEMO_WH", info });
	assert.match(question.lead, /^Building a pivot reads about 1\.2 billion rows in Snowflake\. This is demo data: nothing is charged\. Continue covers/);
	assert.doesNotMatch(`${question.lead} ${question.text} ${question.details}`, /credit/);
	const elsewhere = scanConfirmation({ rows: 1_200_000_000, what: "Building a pivot", approved: false, demo: true });
	assert.match(elsewhere.text, /nothing is charged/);
	const real = scanConfirmation({ rows: 1_200_000_000, what: "Building a pivot", approved: false, warehouse: "WH", info: { ...info, sample: false } });
	assert.match(real.lead, /uses warehouse credits/, "a real account still says what it costs");
});

// scale (round 27): Count matches and a filter's list of values read the whole
// table without the question totals and pivots ask.
test("counting matches and listing values ask, each as a kind of its own", () => {
	const count = scanConfirmation({ rows: 1_248_395_172, what: countingRead, approved: false, narrowed: true });
	assert.equal(count.title, "Read the whole table?", "a count reads the table to find what matches");
	assert.match(count.text, /^Counting the matching rows reads about 1\.2 billion rows/);
	assert.match(count.text, /Continue covers counts of matching rows on this table until this tab is closed\.$/, "it does not run again by itself");
	const values = scanConfirmation({ rows: 1_248_395_172, what: valuesRead, approved: false });
	assert.match(values.lead, /Continue covers lists of a column's values on this table/);
	assert.equal(scanConfirmation({ rows: 1_248_395_172, what: valuesRead, approved: false, narrowed: true }).title, "Read the matching rows?");
	assert.equal(scanConfirmation({ rows: 5_000_000, what: countingRead, approved: false }), null, "a table that is not large is not asked about");
	const approved = new Set([scanApprovalKey("T", countingRead)]);
	assert.equal(scanApprovedFor(approved, "T", countingRead, 5_000_000_000), true);
	assert.equal(scanApprovedFor(approved, "T", valuesRead), false);
});

// scale (round 28): Details said only "It can take a while".
test("Details of a count and of a list of values say what they read and what follows", () => {
	const details = (what) => scanConfirmation({ rows: 1_248_395_172, what, approved: false }).details;
	assert.match(details(countingRead), /columns the search and filters use.*a new search or filter on this table is counted by itself/);
	assert.match(details(valuesRead), /reads this one column.*list is kept/);
});

test("a sort or search of a very large table is noted, not asked, and not under a filter", () => {
	assert.equal(quietScanNote("Sorting", { rows: 1_248_395_172 }), "Sorting can read about 1.2 billion rows, using warehouse credits.");
	assert.equal(quietScanNote("Searching", { rows: 1_248_395_172, sample: true }), "Searching can read about 1.2 billion rows (free on demo data).");
	assert.equal(quietScanNote("Sorting", { rows: 1_248_395_172, narrowed: true }), "");
	assert.equal(quietScanNote("Sorting", { rows: 5_000_000 }), "");
	assert.equal(quietScanNote("Sorting", {}), "", "a size not known says nothing");
});

// firstrun (round 29): demo data asked once for the pivot and again for a total.
test("on demo data Continue covers every kind of read, and on an account only its own", () => {
	const read = { rows: 1_200_000_000, what: "Building a pivot", approved: false };
	assert.match(scanConfirmation({ ...read, info: { sample: true } }).lead, /Continue covers every read of this table until this tab is closed\.$/);
	assert.match(scanConfirmation(read).lead, /Continue covers pivots, and changes to them, on this table/);
});
