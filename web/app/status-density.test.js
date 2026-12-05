import test, { after } from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ elements }, density] = await loadBrowserModules(["./elements.js", "./status-density.js"]);
const saved = { metrics: elements.datasetMetrics, toggle: elements.metricsToggle };

function fakes() {
	const classes = new Set();
	const handlers = {};
	elements.datasetMetrics = { classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), contains: (name) => classes.has(name) } };
	elements.metricsToggle = { attrs: {}, title: "", textContent: "", setAttribute(key, value) { this.attrs[key] = value; }, addEventListener: (type, handler) => { handlers[type] = handler; } };
	return { classes, handlers };
}
after(() => { elements.datasetMetrics = saved.metrics; elements.metricsToggle = saved.toggle; });

test("compact is the default and only an explicit 0 turns it off", () => {
	assert.equal(density.readCompact({ getItem: () => null }), true);
	assert.equal(density.readCompact({ getItem: () => "1" }), true);
	assert.equal(density.readCompact({ getItem: () => "0" }), false);
	assert.equal(density.readCompact({ getItem: () => { throw new Error("blocked"); } }), true);
});

test("the toggle switches density, labels itself, and remembers the choice", () => {
	const { classes, handlers } = fakes();
	const store = new Map();
	density.registerStatusDensityEvents({ getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) });
	assert.ok(classes.has("compact"));
	assert.equal(elements.metricsToggle.attrs["aria-expanded"], "false");
	assert.equal(elements.metricsToggle.textContent, "Details");
	handlers.click();
	assert.ok(!classes.has("compact"));
	assert.equal(elements.metricsToggle.attrs["aria-expanded"], "true");
	assert.equal(elements.metricsToggle.textContent, "Hide");
	assert.equal(store.get(density.statusDensityKey), "0");
	handlers.click();
	assert.equal(store.get(density.statusDensityKey), "1");
});

test("a blocked storage does not break the toggle", () => {
	const { handlers } = fakes();
	density.registerStatusDensityEvents({ getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); } });
	assert.doesNotThrow(() => handlers.click());
});
