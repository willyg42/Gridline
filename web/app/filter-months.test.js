import test from "node:test";
import assert from "node:assert/strict";
import { monthFilters, monthRuns, monthsOf, tickedMonths } from "./filter-months.js";

const between = (value, valueTo, more = {}) => ({ column: "day", operator: "between", value, valueTo, ...more });

test("months ticked in a row are one run, over a year's end too", () => {
	assert.deepEqual(monthRuns(["2026-01", "2025-12", "2026-02", "2026-02"]), [{ value: "2025-12-01", valueTo: "2026-02-28" }]);
	assert.deepEqual(monthRuns(["2024-02", "2026-09"]), [{ value: "2024-02-01", valueTo: "2024-02-29" }, { value: "2026-09-01", valueTo: "2026-09-30" }]);
	assert.deepEqual(monthRuns([]), []);
});

test("a Between of whole months is read back as months, and no other condition is", () => {
	assert.deepEqual(monthsOf(between("2025-12-01", "2026-02-28")), ["2025-12", "2026-01", "2026-02"]);
	for (const filter of [between("2026-09-02", "2026-09-30"), between("2026-09-01", "2026-09-29"), between("2026-09-01", ""), between("2026-10-01", "2026-09-30"), between("0001-01-01", "2026-09-30"), { column: "day", operator: "last_month" }, { ...between("2026-09-01", "2026-09-30"), operator: "not_between" }]) assert.equal(monthsOf(filter), null, JSON.stringify(filter));
});

test("ticked months become conditions the server knows, and are found again", () => {
	const west = { column: "region", operator: "equals", value: "West", group: "group-1", groupLogic: "and" };
	const one = monthFilters({ column: "day", months: ["2026-09"], group: "group-1", groupLogic: "and", others: [west] });
	assert.deepEqual(one, [between("2026-09-01", "2026-09-30", { group: "group-1", groupLogic: "and" })]);
	assert.deepEqual(tickedMonths([west, ...one], "day"), { indexes: [1], group: "group-1", months: ["2026-09"] });

	const two = monthFilters({ column: "day", months: ["2026-05", "2026-09"], group: "group-1", groupLogic: "and", others: [west] });
	assert.deepEqual(two.map(({ group, groupLogic }) => [group, groupLogic]), [["group-2", "or"], ["group-2", "or"]], "either month, in West");
	assert.deepEqual(tickedMonths([west, ...two], "day"), { indexes: [1, 2], group: "group-2", months: ["2026-05", "2026-09"] });
	assert.equal(monthFilters({ column: "day", months: ["2026-05", "2026-09"], group: "group-1", groupLogic: "and" })[0].group, "group-1", "with no other filter, no second group");

	assert.equal(tickedMonths([west], "day"), null);
	assert.equal(tickedMonths([between("2026-09-01", "2026-09-30", { group: "g", groupLogic: "or" }), { ...west, group: "g", groupLogic: "or" }], "day"), null, "September or West is not a choice of months");
});
