import test from "node:test";
import assert from "node:assert/strict";
import { scanConfirmation } from "./scan-rules.js";

test("only a very large table, not yet agreed to, needs a question", () => {
	assert.equal(scanConfirmation({ rows: 5_000_000, what: "Column statistics", approved: false }), null);
	assert.equal(scanConfirmation({ rows: null, what: "Column statistics", approved: false }), null, "an unknown size asks nothing");
	assert.equal(scanConfirmation({ rows: 2_000_000_000, what: "Column statistics", approved: true }), null);
	const big = scanConfirmation({ rows: 1_248_395_172, what: "Column statistics", approved: false });
	assert.match(big.text, /^Column statistics reads about 1\.2 billion rows/);
	assert.match(scanConfirmation({ rows: 250_000_000, what: "Totalling a column", approved: false }).text, /about 250 million rows/);
	assert.equal(big.confirm, "Continue");
});
