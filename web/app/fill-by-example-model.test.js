import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fill, formulaOf, proper, synthesize } from "./fill-by-example-model.js";

const require = createRequire(import.meta.url);
globalThis.FormulaEngine ??= require("../formula-engine.js");
const engine = require("../calculated-column-engine.js");

const name = { key: "name", label: "Name" };
const email = { key: "email", label: "Email" };
const city = { key: "city", label: "City" };
const rows = [
	{ name: "ada lovelace", email: "ada.lovelace@example.com", city: "London" },
	{ name: "alan turing", email: "alan.turing@example.org", city: "Wilmslow" },
	{ name: "grace hopper", email: "grace@navy.example", city: "Arlington" },
	{ name: "edsger dijkstra", email: "e.w.dijkstra@example.nl", city: "Nuenen" },
	{ name: "barbara", email: "", city: "" },
];

// evaluated is a formula's text for a row, worked out by the formula engine
// the grid uses, so the model and the engine are checked against each other.
function evaluated(formula, columns, row) {
	const compiled = engine.compileCalculatedExpression(formula, columns);
	try {
		const value = engine.evaluateCalculatedExpression(compiled, (key) => row[key] ?? "");
		return value === null || value === undefined ? "" : String(value);
	} catch (error) {
		return `#ERROR ${error.message}`;
	}
}

function check(columns, examples, expected) {
	const found = synthesize(columns, examples.map(([index, text]) => ({ row: rows[index], text })));
	assert.ok(found, `a formula for ${JSON.stringify(examples)}`);
	for (const [index, text] of Object.entries(expected)) {
		assert.equal(fill(found, columns, rows[index]), text, `row ${index} by the model, ${found.formula}`);
		assert.equal(evaluated(found.formula, columns, rows[index]), text, `row ${index} by the engine, ${found.formula}`);
	}
	return found.formula;
}

test("PROPER is the formula engine's, which starts words where the warehouse does", () => {
	assert.equal(proper("o'neil mc-donald 2nd"), "O'Neil Mc-Donald 2Nd");
	for (const text of ["o'neil mc-donald 2nd", "🎉party", "5€off", "x²y", "élan—vital", "straße", "«quote» it"]) {
		assert.equal(proper(text), globalThis.FormulaEngine.properCase(text), text);
	}
	assert.equal(proper("5€off"), "5€off");
});

test("one example of a first name is enough, and it fills the other rows", () => {
	const formula = check([name], [[0, "ada"]], { 1: "alan", 2: "grace", 4: "barbara" });
	assert.match(formula, /TEXTBEFORE\(\[Name\], " ", 1, 0, 1\)/, "a piece before the space, not a count of letters");
});

test("case, initials and typed text are combined", () => {
	check([name], [[0, "Lovelace, Ada"]], { 1: "Turing, Alan", 2: "Hopper, Grace" });
	check([name], [[0, "A.L."], [2, "G.H."]], { 1: "A.T.", 3: "E.D." });
	check([name], [[0, "ADA"]], { 1: "ALAN" });
});

test("a second example settles what one leaves open", () => {
	// "ada" alone could be the first three letters; the second shows it is the first name.
	check([name], [[0, "ada"], [1, "alan"]], { 2: "grace", 3: "edsger" });
	// The part of an email before the @, whatever its dots.
	check([email], [[0, "ada.lovelace"], [2, "grace"]], { 1: "alan.turing", 3: "e.w.dijkstra" });
});

test("several columns can be joined", () => {
	check([name, city], [[0, "Ada (London)"]], { 1: "Alan (Wilmslow)", 2: "Grace (Arlington)" });
});

test("a row without the separator gets a blank part, in the model and in the engine", () => {
	const columns = [name];
	const found = synthesize(columns, [{ row: rows[0], text: "Lovelace" }, { row: rows[1], text: "Turing" }]);
	assert.equal(fill(found, columns, rows[4]), "");
	assert.equal(evaluated(found.formula, columns, rows[4]), "");
});

test("examples that disagree find nothing, and blanks are not examples", () => {
	assert.equal(synthesize([name], [{ row: rows[0], text: "ada" }, { row: rows[1], text: "zzz" }]), null);
	assert.equal(synthesize([name], [{ row: rows[0], text: "" }]), null);
	assert.equal(synthesize([], [{ row: rows[0], text: "x" }]), null);
});

test("typed text alone is quoted, and neighbouring typed pieces are one", () => {
	assert.equal(formulaOf([{ constant: 'say "hi"' }]), '="say ""hi"""');
	assert.equal(formulaOf([{ constant: "a" }, { constant: "b" }, { formula: "[Name]" }]), '="ab" & [Name]');
});

test("the search stays quick with long values and many columns", () => {
	const long = { key: "long", label: "Long" };
	const columns = [name, email, city, long];
	const row = { ...rows[0], long: "alpha-beta-gamma-delta epsilon/zeta.eta" };
	const started = performance.now();
	synthesize(columns, [{ row, text: "no part of it matches at all, just typed" }]);
	assert.ok(performance.now() - started < 1500, `took ${Math.round(performance.now() - started)} ms`);
});

test("the reviewer's cases: last word, brackets, domains, and no single-letter guesses", () => {
	const full = { key: "full", label: "Full" };
	const people = [{ full: "John Smith" }, { full: "Mary Ann Jones" }, { full: "Li Wei" }, { full: "Bob" }];
	let found = synthesize([full], [{ row: people[0], text: "Smith" }, { row: people[1], text: "Jones" }]);
	assert.deepEqual(people.map((row) => fill(found, [full], row)), ["Smith", "Jones", "Wei", "Bob"], found.formula);
	const phone = { key: "phone", label: "Phone" };
	found = synthesize([phone], [{ row: { phone: "(555) 123-4567" }, text: "555" }]);
	assert.equal(fill(found, [phone], { phone: "(212) 999-0000" }), "212", found.formula);
	found = synthesize([email], [{ row: { email: "john.smith@acme.com" }, text: "acme" }]);
	assert.equal(fill(found, [email], { email: "jo@fabrikam.org" }), "fabrikam", found.formula);
	const region = { key: "region", label: "Region" };
	found = synthesize([region], [{ row: { region: "Southeast" }, text: "SE" }]);
	assert.equal(found.formula, '="SE"', "two typed letters, not a letter read from the source");
});

test("formulas stay short enough for the warehouse", () => {
	const shop = { key: "shop", label: "Shop" };
	const found = synthesize([shop], [{ row: { shop: "R5108" }, text: "R".repeat(200) }]);
	assert.ok(!found || found.formula.length <= 4096);
});

test("long typed text is one part, however many pieces it was found in", () => {
	const text = "A long note typed for every row, with no part of it read from the row at all, longer than a hundred and thirty characters in total.";
	const found = synthesize([name], [{ row: rows[0], text }]);
	assert.equal(found?.formula, `="${text}"`);
});
