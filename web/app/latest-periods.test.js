import test from "node:test";
import assert from "node:assert/strict";
import { cleanLatestPeriods, keptPeriodsText, latestPeriodFilters, latestPeriodsNote, registerLatestPeriods } from "./latest-periods.js";
import { wholePeriodFilters } from "./partial-periods.js";

const spans = [{ column: "day", first: "2025-10-28", last: "2026-10-27" }];
const keep = (fields, latest, of = spans) => latestPeriodFilters(fields, of, latest);
const text = (fields, latest, of) => keptPeriodsText(keep(fields, latest, of).kept);

// supply (round 28): a rolling report could keep every whole month or none.
test("the latest whole periods are counted back from where the data ends", () => {
	const two = keep(["region", "day@month"], 2);
	assert.deepEqual(two.filters.map(({ operator, value, valueTo }) => [operator, value, valueTo]), [["between", "2026-08-01", "2026-09-30"]]);
	assert.deepEqual(keep(["day@month"], 0), wholePeriodFilters(["day@month"], spans), "none asked for keeps every whole period");
	assert.deepEqual(keep(["day@week"], 1).filters[0].value, "2026-10-19");
	assert.equal(keep(["day@month"], 500).kept[0].first, "2025-11-01", "never before the data starts");
});

test("a date grouped two ways is counted by its shortest period", () => {
	const { filters } = keep(["day@year", "day@month"], 1);
	assert.deepEqual(filters.map(({ value, valueTo }) => [value, valueTo]), [["2026-09-01", "2026-09-30"]], "a month of a year that is not over");
});

test("with no whole period nothing is kept back", () => {
	const none = keep(["day@month"], 2, [{ column: "day", first: "2026-10-05", last: "2026-10-20" }]);
	assert.equal(none.none, true);
});

test("the banner names the periods kept", () => {
	assert.equal(text(["day@month"], 1), "Sep 2026, the latest whole month");
	assert.equal(text(["day@month"], 2), "Aug and Sep 2026, the latest two whole months");
	assert.equal(text(["day@month"], 3), "Jul, Aug and Sep 2026, the latest three whole months");
	assert.equal(text(["day@month"], 5), "May – Sep 2026, the latest five whole months");
	assert.equal(text(["day@month"], 40), "Nov 2025 – Sep 2026, the only 11 whole months there are");
	assert.equal(text(["day@week"], 1), "week of Oct 19, 2026, the latest whole week");
	assert.equal(text(["day@week"], 2), "weeks of Oct 12 and Oct 19, 2026, the latest two whole weeks");
	assert.equal(text(["day@month"], 0), "whole months only, Nov 1, 2025 – Sep 30, 2026");
});

test("only a whole number from 1 is taken, up to the server's limit", () => {
	assert.deepEqual(["", " ", "0", "-1", "1.5", "x", null, undefined].map(cleanLatestPeriods), [0, 0, 0, 0, 0, 0, 0, 0]);
	assert.deepEqual(["2", 3, "500"].map(cleanLatestPeriods), [2, 3, 120]);
	assert.equal(latestPeriodsNote(1), "Only the latest whole period in the data is kept, worked out again on each run.");
	assert.equal(latestPeriodsNote(2), "Only the latest two whole periods in the data are kept, worked out again on each run.");
	assert.equal(latestPeriodsNote(0), "");
});

// supply (round 30): the box was greyed out until partial periods were left out.
test("choosing how many of the latest periods to keep leaves partial ones out too, and says so", () => {
	const draft = {};
	const said = [];
	let change;
	const input = { value: "4", addEventListener: (_, run) => { change = run; } };
	registerLatestPeriods(input, () => draft, () => said.push("changed"), () => said.push("turned on"));
	change();
	assert.deepEqual([draft, said], [{ wholePeriods: true, latestPeriods: 4 }, ["changed", "turned on"]]);
	input.value = "2";
	change();
	assert.deepEqual([draft.latestPeriods, said.length], [2, 3], "said once");
	input.value = "";
	change();
	assert.deepEqual(draft, { wholePeriods: true }, "cleared, every whole period is kept");
});
