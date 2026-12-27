import test from "node:test";
import assert from "node:assert/strict";
import { errorHint } from "./error-hints.js";

test("a #REF! hint explains whole-result row numbers and names the loaded rows", () => {
	const hint = errorHint("#REF!", { first: 3994001, last: 3994250 });
	assert.match(hint, /whole result/);
	assert.match(hint, /3,994,001–3,994,250/);
	assert.match(hint, /Ctrl\+G/);
});

test("other errors have short hints and ordinary values have none", () => {
	assert.match(errorHint("#DIV/0!"), /zero/);
	assert.match(errorHint("#CYCLE!"), /circular reference/);
	assert.equal(errorHint("hello"), "");
	assert.equal(errorHint(42), "");
	assert.equal(errorHint("#SOMETHING"), "");
});

test("every error a formula can produce has an explanation for the cell and the formula bar", async () => {
	const { readFileSync } = await import("node:fs");
	const { errorCodes, errorExplanation } = await import("./error-hints.js");
	const sources = ["../formula-engine.js", "./cell-values.js", "./formula-values.js"].map((path) => {
		try { return readFileSync(new URL(path, import.meta.url), "utf8"); } catch { return ""; }
	}).join("\n");
	const produced = new Set([...sources.matchAll(/"(#[A-Z0-9/]+[!?])"/g)].map((match) => match[1]));
	assert.ok(produced.size >= 6, `the engine's errors were found: ${[...produced]}`);
	for (const code of produced) assert.ok(errorCodes.includes(code), `${code} has an explanation`);
	for (const code of errorCodes) {
		const explanation = errorExplanation(code);
		assert.equal(explanation.code, code);
		assert.match(explanation.summary, /^This formula /);
		assert.ok(explanation.full.startsWith(`${code}: this formula`), explanation.full);
	}
	assert.equal(errorExplanation("plain"), null);
});

test("a #REF! from a hidden column names the column instead of blaming rows not loaded", () => {
	const hint = errorHint("#REF!", { first: 1, last: 250 }, "points at Labor % on Worksheet 1 (written F), which is hidden.");
	assert.equal(hint, "#REF!: this formula points at Labor % on Worksheet 1 (written F), which is hidden. Show the column again and the formula comes back as it was.");
	assert.doesNotMatch(hint, /Ctrl\+G/);
	assert.match(errorHint("#REF!", { first: 1, last: 250 }), /Ctrl\+G/, "without a hidden column the hint is as before");
});

test("a declined whole-table read says, beside the formula, how to agree to it", async () => {
	const { errorExplanation } = await import("./error-hints.js");
	const blocked = errorExplanation("#BLOCKED!");
	assert.equal(blocked.action, "To read it, press F2 then Enter, and choose Continue.");
	assert.ok(blocked.full.endsWith(blocked.action), "the cell's tooltip says it too");
	assert.equal(errorExplanation("#DIV/0!").action, undefined, "an error with nothing to do has no action");
});

test("a #VALUE! points at the format of TEXT, or at a TEXTSPLIT on its own", async () => {
	const { formulaProblem } = await import("./error-hints.js");
	assert.match(formulaProblem("#VALUE!", '=TEXT(A1,"$#,##0.0x")'), /does not support the format/);
	assert.match(formulaProblem("#VALUE!", '=TEXTSPLIT(A1,"_")'), /pick a part with INDEX/);
	assert.equal(formulaProblem("#VALUE!", '=TEXT(A1,"$#,##0.0,,,")'), "");
	assert.equal(formulaProblem("#DIV/0!", '=TEXTSPLIT(A1,"_")'), "");
	assert.match(errorHint("#VALUE!", null, "TEXT does not support that."), /TEXT does not support that/);
});
