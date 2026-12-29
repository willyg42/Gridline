import test from "node:test";
import assert from "node:assert/strict";
import { cutColumnRule, showCutColumn, withoutCutPadding } from "./cut-column.js";

// supply (round 26): a column partly in view at the right edge showed its
// heading over blank cells. Its cells are padded by what is out of view.
test("the column cut by the right edge is padded by what is out of view, by index and key", () => {
	assert.equal(cutColumnRule(null), "");
	assert.equal(
		cutColumnRule({ index: 9, key: "__calculated__a1", hidden: 72.4 }),
		'#dataGrid tbody td[data-column="9"][data-column-key="__calculated__a1"]:not(.runs-past-edge) { padding-right: calc(var(--space-2) + 72px); }',
	);
	assert.match(cutColumnRule({ index: 1, key: 'odd"key\\', hidden: 5 }), /data-column-key="odd\\"key\\\\"/, "a key is quoted safely");
	assert.match(cutColumnRule({ index: 1, key: "two\nlines", hidden: 5 }), /data-column-key="two\\a lines"/);
});

test("the padding follows the scroll, and is lifted while columns are measured", (t) => {
	const previous = globalThis.document;
	t.after(() => { globalThis.document = previous; });
	const appended = [];
	globalThis.document = {
		...previous,
		createElement: () => ({ textContent: "", disabled: false }),
		head: { append: (element) => appended.push(element) },
	};
	const columns = [{ key: "id", width: 100, pinned: true }, { key: "region", width: 100 }, { key: "avg", width: 170 }];
	showCutColumn(columns, { scrollLeft: 0, viewportWidth: 350, gutter: 52 });
	const [style] = appended;
	assert.match(style.textContent, /data-column="2"\]\[data-column-key="avg"\].*\+ 72px/);
	let disabledWhileMeasuring = null;
	assert.equal(withoutCutPadding(() => { disabledWhileMeasuring = style.disabled; return 7; }), 7);
	assert.equal(disabledWhileMeasuring, true);
	assert.equal(style.disabled, false, "back on after");
	showCutColumn(columns, { scrollLeft: 0, viewportWidth: 2000, gutter: 52 });
	assert.equal(style.textContent, "", "nothing cut: no padding");
	assert.equal(appended.length, 1, "one style element, rewritten");
});
