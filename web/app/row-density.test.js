import test, { after } from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ elements }, state, density] = await loadBrowserModules(["./elements.js", "./state.js", "./row-density.js"]);
const saved = elements.densityButton;
const savedHeight = state.virtualRowHeight;
after(() => { elements.densityButton = saved; state.setVirtualRowHeight(savedHeight); });

function fakeButton() {
	const handlers = {};
	elements.densityButton = { attrs: {}, title: "", setAttribute(key, value) { this.attrs[key] = value; }, addEventListener: (type, handler) => { handlers[type] = handler; } };
	return handlers;
}
const root = () => ({ style: { values: {}, setProperty(name, value) { this.values[name] = value; } } });

test("compact is the default; only an explicit comfortable choice changes it", () => {
	assert.equal(density.readDensity({ getItem: () => null }), "compact");
	assert.equal(density.readDensity({ getItem: () => "comfortable" }), "comfortable");
	assert.equal(density.readDensity({ getItem: () => "junk" }), "compact");
	assert.equal(density.readDensity({ getItem: () => { throw new Error("blocked"); } }), "compact");
});

test("the script row height and the CSS row height always change together", () => {
	fakeButton();
	const documentRoot = root();
	density.applyRowDensity("comfortable", documentRoot);
	assert.equal(state.virtualRowHeight, 43);
	assert.equal(documentRoot.style.values["--row-height"], "43px");
	density.applyRowDensity("compact", documentRoot);
	assert.equal(state.virtualRowHeight, 30);
	assert.equal(documentRoot.style.values["--row-height"], "30px");
	assert.equal(elements.densityButton.attrs["aria-pressed"], "true");
	density.applyRowDensity("nonsense", documentRoot);
	assert.equal(state.virtualRowHeight, 30, "an unknown density falls back to compact");
});
