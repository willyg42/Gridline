const test = require("node:test");
const assert = require("node:assert/strict");
const { formulaFunctions } = require("./formula-authoring.js");
const { rows, where } = require("./formula-reference.js");

test("every formula function has a reference entry with notes, in alphabetical order", () => {
	const entries = rows(formulaFunctions);
	assert.ok(entries.length >= 40);
	for (const entry of entries) {
		assert.ok(entry.notes.length > 10, `${entry.name} has notes`);
		assert.ok(entry.example.startsWith("="), `${entry.name} has an example`);
	}
	assert.deepEqual(entries.map((entry) => entry.name), [...entries.map((entry) => entry.name)].sort((a, b) => a.localeCompare(b)));
	assert.equal(new Set(entries.map((entry) => entry.name)).size, entries.length);
});

test("the reference says where each function runs", () => {
	const byName = Object.fromEntries(rows(formulaFunctions).map((entry) => [entry.name, entry]));
	assert.equal(byName.SUMPRODUCT.where, "Cells only");
	assert.equal(byName.SUM.where, "Cells and calculated columns");
	assert.equal(byName.WITHIN.where, "Calculated columns only");
	assert.equal(byName.LOOKUP.where, "Calculated columns only");
	assert.equal(byName.MIN.where, "Cells and calculated columns");
	assert.equal(where(["calculated"]), "Calculated columns only");
});

test("no note is left for a function that no longer exists", () => {
	const names = new Set(rows(formulaFunctions).map((entry) => entry.name));
	for (const name of Object.keys(require("./formula-reference.js").notes)) assert.ok(names.has(name), `${name} is a function`);
});
