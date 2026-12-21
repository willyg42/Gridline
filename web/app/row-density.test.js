import test, { after } from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ elements }, state, density] = await loadBrowserModules(["./elements.js", "./state.js", "./row-density.js"]);
const saved = elements.densityButton;
const savedHeights = [state.virtualRowHeight, state.virtualHeaderHeight];
after(() => {
	elements.densityButton = saved;
	state.setVirtualRowHeight(savedHeights[0]);
	state.setVirtualHeaderHeight(savedHeights[1]);
});

function fakeButton() {
	const handlers = {};
	elements.densityButton = { attrs: {}, dataset: {}, title: "", setAttribute(key, value) { this.attrs[key] = value; }, addEventListener: (type, handler) => { handlers[type] = handler; } };
	return handlers;
}
const root = () => ({ dataset: {}, style: { values: {}, setProperty(name, value) { this.values[name] = value; } } });

test("standard is the default; a stored step is kept and anything else is ignored", () => {
	assert.equal(density.readDensity({ getItem: () => null }), "standard");
	assert.equal(density.readDensity({ getItem: () => "comfortable" }), "comfortable");
	assert.equal(density.readDensity({ getItem: () => "compact" }), "compact");
	assert.equal(density.readDensity({ getItem: () => "junk" }), "standard");
	assert.equal(density.readDensity({ getItem: () => { throw new Error("blocked"); } }), "standard");
});

test("the three steps cycle in order", () => {
	assert.deepEqual(density.densities.map(density.nextDensity), ["standard", "comfortable", "compact"]);
});

test("the script heights and the CSS heights and text size always change together", () => {
	fakeButton();
	const documentRoot = root();
	for (const step of density.densities) {
		density.applyRowDensity(step, documentRoot);
		assert.equal(state.virtualRowHeight, density.rowHeights[step]);
		assert.equal(state.virtualHeaderHeight, density.headerHeights[step]);
		assert.equal(documentRoot.style.values["--row-height"], `${density.rowHeights[step]}px`);
		assert.equal(documentRoot.style.values["--header-height"], `${density.headerHeights[step]}px`);
		assert.equal(documentRoot.style.values["--grid-text"], `${density.gridTextSizes[step]}px`);
	}
	assert.match(elements.densityButton.title, /^Row density: Comfortable \(click for Compact\)$/);
	density.applyRowDensity("nonsense", documentRoot);
	assert.equal(state.virtualRowHeight, density.rowHeights.standard, "an unknown step falls back to standard");
});

test("every step keeps rows tall enough for their text and smaller than the header", () => {
	for (const step of density.densities) {
		assert.ok(density.rowHeights[step] >= density.gridTextSizes[step] * 1.8, `${step} rows have room for their text`);
		assert.ok(density.headerHeights[step] > density.rowHeights[step], `${step} header is taller than a row`);
	}
});
