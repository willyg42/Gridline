const test = require("node:test");
const assert = require("node:assert/strict");
const { applyFormatChanges, commonFormatValue, mergeCellFormat, normalizeCellFormat } = require("./cell-formatting.js");

test("normalizes and clears sparse formatting properties", () => {
	assert.deepEqual(normalizeCellFormat({ numberFormat: "currency", decimals: 2, alignment: "right", unsafe: true }), { numberFormat: "currency", decimals: 2, alignment: "right" });
	assert.equal(normalizeCellFormat({ numberFormat: "automatic", decimals: 99 }), null);
	assert.deepEqual(mergeCellFormat({ numberFormat: "currency", decimals: 2 }, { decimals: 0, alignment: "center" }), { numberFormat: "currency", decimals: 0, alignment: "center" });
	assert.equal(mergeCellFormat({ numberFormat: "currency" }, { numberFormat: "automatic" }), null);
});

test("applies and reverses formatting changes atomically", () => {
	const formats = { a: { numberFormat: "number" } };
	const changes = [
		{ key: "a", previous: { numberFormat: "number" }, next: { numberFormat: "currency", decimals: 0 } },
		{ key: "b", previous: null, next: { alignment: "center" } },
	];
	applyFormatChanges(formats, changes, "next");
	assert.deepEqual(formats, { a: { numberFormat: "currency", decimals: 0 }, b: { alignment: "center" } });
	applyFormatChanges(formats, changes, "previous");
	assert.deepEqual(formats, { a: { numberFormat: "number" } });
});

test("reports common and mixed formatting values", () => {
	assert.equal(commonFormatValue([null, {}], "numberFormat", "automatic"), "automatic");
	assert.equal(commonFormatValue([{ alignment: "right" }, { alignment: "right" }], "alignment", "default"), "right");
	assert.equal(commonFormatValue([{ decimals: 1 }, { decimals: 2 }], "decimals", "default"), "mixed");
});
