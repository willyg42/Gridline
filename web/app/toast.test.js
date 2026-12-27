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

// scale (round 31): "Updating the pivot…" was painted over the Cancel button of the build it was about.
test("a message sits above a running query's status and its Cancel button", (t) => {
	const kept = { toast: elements.toast, loading: elements.loading };
	const height = globalThis.innerHeight;
	t.after(() => { Object.assign(elements, kept); globalThis.innerHeight = height; });
	globalThis.innerHeight = 900;
	const placed = {};
	const hiding = new Set();
	elements.toast = { style: { setProperty: (name, value) => { placed[name] = value; } }, ownerDocument: { querySelector: () => ({ getBoundingClientRect: () => ({ top: 829, height: 42 }) }) } };
	elements.loading = { classList: { contains: (name) => hiding.has(name) }, getBoundingClientRect: () => ({ top: 760, height: 40 }) };
	const clear = () => { placeToast(); return placed["--toast-clear"]; };
	assert.equal(clear(), "140px", "above the status");
	hiding.add("quiet");
	assert.equal(clear(), "71px", "not shown yet, only the status bar is in the way");
	hiding.clear(); hiding.add("hidden");
	assert.equal(clear(), "71px", "back down once the query ends");
});
