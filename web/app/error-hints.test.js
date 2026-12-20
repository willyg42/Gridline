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
	assert.match(errorHint("#CYCLE!"), /itself/);
	assert.equal(errorHint("hello"), "");
	assert.equal(errorHint(42), "");
	assert.equal(errorHint("#SOMETHING"), "");
});
