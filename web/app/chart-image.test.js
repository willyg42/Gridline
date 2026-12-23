import test from "node:test";
import assert from "node:assert/strict";
import { chartImageFileName, chartImageSvg, inlineStyles, legendRows, svgDataUrl } from "./chart-image.js";

test("a chart's picture is named after its title", () => {
	assert.equal(chartImageFileName("Sum of Net sales by Region", "png"), "Sum-of-Net-sales-by-Region.png");
	assert.equal(chartImageFileName("", "svg"), "chart.svg");
	assert.equal(chartImageFileName("Q1/Q2: <draft>", "png"), "Q1-Q2-draft.png");
});

test("legend entries wrap onto a new row when they would run past the plot", () => {
	const rows = legendRows([{ label: "Central" }, { label: "East" }, { label: "A very long region name" }], 160);
	assert.equal(rows.length, 2);
	assert.deepEqual(rows[0].map((item) => item.label), ["Central", "East"]);
	assert.equal(rows[1][0].x, 0, "a new row starts at the left");
	assert.ok(rows[0][1].x > rows[0][0].x);
});

test("the picture holds the title, legend and plot on a solid background, escaped", () => {
	const image = chartImageSvg({ title: "Sales & <margin>", legend: [{ label: "On plan", color: "#2a6" }], plot: "<rect width=\"10\" height=\"10\"/>", plotWidth: 400, plotHeight: 200, background: "#fff" });
	assert.match(image.text, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
	assert.match(image.text, /Sales &amp; &lt;margin&gt;/);
	assert.match(image.text, /fill="#2a6"/);
	assert.match(image.text, />On plan</);
	assert.match(image.text, /<svg x="16" y="\d+" width="400" height="200" viewBox="0 0 400 200"><rect width="10" height="10"\/><\/svg>/);
	assert.equal(image.width, 432);
	assert.ok(image.height > 200 + 32 + 26, `room for the title and legend: ${image.height}`);
	const bare = chartImageSvg({ plot: "", plotWidth: 100, plotHeight: 50 });
	assert.equal(bare.height, 82, "no title or legend: just the margin");
});

test("the picture loads from a data address, which the page allows for images", () => {
	const url = svgDataUrl("<svg>a #1 & b</svg>");
	assert.match(url, /^data:image\/svg\+xml;charset=utf-8,/);
	assert.equal(decodeURIComponent(url.split(",")[1]), "<svg>a #1 & b</svg>");
});

test("each shape takes its drawn style, and loses classes and page variables", () => {
	const node = (attributes) => {
		const values = new Map(Object.entries(attributes));
		return {
			values,
			get attributes() { return [...values].map(([name, value]) => ({ name, value })); },
			setAttribute: (name, value) => values.set(name, value),
			removeAttribute: (name) => values.delete(name),
			querySelectorAll: () => [],
		};
	};
	const original = node({ class: "chart-mark", fill: "var(--series-1)" });
	const copy = node({ class: "chart-mark", fill: "var(--series-1)", width: "10" });
	inlineStyles(original, copy, () => ({ getPropertyValue: (property) => ({ fill: "rgb(1, 2, 3)", "font-weight": "normal" })[property] || "" }));
	assert.deepEqual(Object.fromEntries(copy.values), { width: "10", style: "fill:rgb(1, 2, 3)" });
});
