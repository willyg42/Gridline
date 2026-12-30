import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { leftOutText } from "./pivot-left-out.js";

// The Go tests read the same fixture, so a file says what the screen does.
const cases = JSON.parse(readFileSync(new URL("../../internal/server/testdata/compared_left_out.json", import.meta.url), "utf8"));
const key = "__aggregate__sum__target_sales";
const labels = { region: "Region", business_date: "Business date" };
const asked = ({ fields, others, own, theirs }) => ({
	own: { rows: own.map((values) => Object.fromEntries(fields.map((field, index) => [field, values[index]]))) },
	theirs: { rows: theirs.map((values) => ({ ...Object.fromEntries(others.map((field, index) => [field, values[index]])), [key]: 5 })) },
	matches: fields.map((field, index) => ({ field, other: others[index], ...(field.endsWith("@week") ? { spread: "week" } : {}) })),
	keys: [key], table: "SALES_TARGETS", labelOf: (name) => labels[name] || name,
});

test("what only the compared table has is named, as a file names it", () => {
	for (const each of cases) assert.equal(leftOutText(asked(each)), each.text, each.name);
});

test("nothing is claimed of cells that were cut short, nor of a target that is blank", () => {
	const whole = asked(cases[0]);
	assert.equal(leftOutText({ ...whole, own: { ...whole.own, truncated: true } }), "");
	assert.equal(leftOutText({ ...whole, theirs: { rows: whole.theirs.rows.map((row) => ({ ...row, [key]: null })) } }), "");
});
