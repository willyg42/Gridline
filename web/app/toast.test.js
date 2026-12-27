import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ elements }, { placeToast }] = await loadBrowserModules(["./elements.js", "./toast.js"]);

// scale (round 30): messages covered the row and cell counts for seconds.
test("a message sits above the status bar when the bar is on screen", (t) => {
	const kept = elements.toast;
	const height = globalThis.innerHeight;
	t.after(() => { elements.toast = kept; globalThis.innerHeight = height; });
	globalThis.innerHeight = 900;
	let bar = null;
	const placed = {};
	elements.toast = { style: { setProperty: (name, value) => { placed[name] = value; } }, ownerDocument: { querySelector: () => bar } };
	const clear = () => { placeToast(); return placed["--toast-clear"]; };
	assert.equal(clear(), "0px", "no table chosen: no bar");
	bar = { getBoundingClientRect: () => ({ top: 829, height: 42 }) };
	assert.equal(clear(), "71px");
	bar = { getBoundingClientRect: () => ({ top: 1200, height: 42 }) };
	assert.equal(clear(), "0px", "a bar scrolled out of view needs no room");
});
