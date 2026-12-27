import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ elements }, { bannerPart, registerPivotBannerEvents, showBanner }, { pivotBannerParts }] = await loadBrowserModules(["./elements.js", "./pivot-banner.js", "./pivot-draft.js"]);

test("a statement is written once, without the dot that parts it", () => {
	assert.deepEqual(bannerPart(" · Data ends Oct 27, 2026"), [{ text: "Data ends Oct 27, 2026", detail: false }]);
	assert.deepEqual(bannerPart("Out of date ·"), [{ text: "Out of date", detail: false }]);
	assert.deepEqual(bannerPart(""), []);
});

// firstrun (round 29): the bar was one run of text, seven lines at 700 pixels.
test("what a pivot covers is folded, and what changes how its numbers read is not", () => {
	const columns = [{ key: "region", label: "Region", type: "text" }, { key: "day", label: "Day", type: "date" }];
	const spans = [{ column: "day", first: "2025-10-28", last: "2026-10-27" }];
	const parts = pivotBannerParts({ rowFields: ["region"], columnFields: ["day@month"], pivot: { rows: ["region"], columns: ["day@month"], measures: [{ function: "count", column: "" }], filters: [{ column: "region", operator: "equals", value: "West" }] }, result: { leaf: { truncated: true }, grandTotal: { spans } }, today: "2026-12-26", dataSpans: spans }, columns, String);
	const shown = parts.filter((part) => !part.detail).map((part) => part.text).join(" | ");
	assert.match(shown, /^Pivot: Region by Day \(month\) \| Only rows matching Region Equals West \| latest whole month Sep 2026 \| Data ends Oct 27, 2026: .+ \| cell limit reached/);
	assert.deepEqual(parts.filter((part) => part.detail).map((part) => part.text), ["Day: Oct 28, 2025 – Oct 27, 2026", "totals cover the whole table"]);
	const blend = (result) => pivotBannerParts({ rowFields: ["region"], columnFields: [], pivot: {}, result: { leaf: {}, ...result } }, columns, String).find((part) => /TARGETS/.test(part.text)).detail;
	assert.equal(blend({ blendedWith: "D.P.TARGETS" }), true);
	assert.equal(blend({ blendedWith: "D.P.TARGETS", blendProblem: "TARGETS has no Region field" }), false, "blank values are explained in view");
});

test("Details unfolds the rest, and says so to a screen reader", (t) => {
	const before = [elements.pivotBannerText, elements.pivotBannerDetails, globalThis.document.createElement];
	t.after(() => { [elements.pivotBannerText, elements.pivotBannerDetails, globalThis.document.createElement] = before; });
	globalThis.document.createElement = () => ({});
	const classes = new Set();
	const spans = [];
	elements.pivotBannerText = { replaceChildren: (...children) => spans.splice(0, spans.length, ...children), classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } };
	const said = {};
	let press;
	elements.pivotBannerDetails = { setAttribute: (name, value) => { said[name] = value; }, addEventListener: (_, run) => { press = run; } };
	registerPivotBannerEvents();
	showBanner([...bannerPart("Pivot: Region"), ...bannerPart("totals cover the whole table", true)]);
	assert.equal(spans.map((span) => span.textContent).join(""), "Pivot: Region · totals cover the whole table");
	assert.equal(spans[1].className, "pivot-banner-detail");
	assert.deepEqual([elements.pivotBannerDetails.hidden, said["aria-expanded"], classes.has("details-open")], [false, "false", false]);
	press();
	assert.deepEqual([elements.pivotBannerDetails.textContent, said["aria-expanded"], classes.has("details-open")], ["Hide details", "true", true]);
	press();
	showBanner(bannerPart("Pivot: building…"));
	assert.equal(elements.pivotBannerDetails.hidden, true, "nothing is folded");
});
