import test from "node:test";
import assert from "node:assert/strict";
import { actions, registerActions, resetActions } from "./actions.js";

test.beforeEach(() => resetActions());

test("an action used before registration fails with a clear message", () => {
	assert.throws(() => actions.render(), /action "render" was used before it was registered/);
});

test("registered actions receive their arguments and return their result", () => {
	const calls = [];
	registerActions({ loadPage: (cursor, options) => { calls.push([cursor, options]); return "loaded"; } });
	assert.equal(actions.loadPage("abc", { pageIndex: 2 }), "loaded");
	assert.deepEqual(calls, [["abc", { pageIndex: 2 }]]);
});

test("registering again replaces the implementation", () => {
	registerActions({ render: () => 1 });
	registerActions({ render: () => 2 });
	assert.equal(actions.render(), 2);
});

test("unknown actions and non-functions are rejected", () => {
	assert.throws(() => registerActions({ explode: () => {} }), /unknown action "explode"/);
	assert.throws(() => registerActions({ render: "nope" }), /must be a function/);
});

test("importers hold stable wrappers, so late registration still works", () => {
	const render = actions.render;
	registerActions({ render: () => "drawn" });
	assert.equal(render(), "drawn");
});
