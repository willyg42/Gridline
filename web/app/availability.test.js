import test from "node:test";
import assert from "node:assert/strict";
import { guardUnavailable, isUnavailable, setUnavailable, unavailableReason } from "./availability.js";

function fakeControl(tagName, title = "") {
	return {
		tagName, title, disabled: false, ariaDisabled: null, dataset: {},
		closest(selector) { return selector === '[aria-disabled="true"]' && this.ariaDisabled === "true" ? this : null; },
	};
}

test("an unavailable button stays focusable, shows its reason and gets its own tooltip back", () => {
	const button = fakeControl("BUTTON", "Previous page");
	setUnavailable(button, "This is the first page");
	assert.equal(button.disabled, false, "a disabled button could not be focused or show a tooltip everywhere");
	assert.equal(button.ariaDisabled, "true");
	assert.equal(button.title, "Previous page\nThis is the first page", "it still says what it is, above why it is off");
	assert.equal(isUnavailable(button), true);
	assert.equal(unavailableReason(button), "This is the first page");
	setUnavailable(button, "This is the first page");
	setUnavailable(button, "");
	assert.equal(button.ariaDisabled, null);
	assert.equal(button.title, "Previous page");
	assert.equal(isUnavailable(button), false);
	assert.equal(unavailableReason(button), "");
});

test("a tooltip the control changed while unavailable is the one restored", () => {
	const button = fakeControl("BUTTON", "Count matches");
	setUnavailable(button, "Counting in Snowflake…");
	button.title = "Recount the rows";
	setUnavailable(button, "Still counting");
	setUnavailable(button, "");
	assert.equal(button.title, "Recount the rows");
	const bare = fakeControl("BUTTON");
	setUnavailable(bare, "No rules to clear");
	setUnavailable(bare, "");
	assert.equal(bare.title, "");
});

test("a form field is disabled with its reason as the tooltip", () => {
	const select = fakeControl("SELECT");
	setUnavailable(select, "A pinned table does not change, so it never refreshes");
	assert.equal(select.disabled, true);
	assert.equal(select.ariaDisabled, null);
	assert.equal(select.title, "A pinned table does not change, so it never refreshes");
	setUnavailable(select);
	assert.equal(select.disabled, false);
});

test("a click on an unavailable button is stopped and reports the reason", () => {
	const button = fakeControl("BUTTON");
	setUnavailable(button, "No later location");
	const said = [];
	let stopped = 0;
	const event = { target: button, preventDefault: () => stopped++, stopImmediatePropagation: () => stopped++ };
	assert.equal(guardUnavailable(event, (text) => said.push(text)), true);
	assert.deepEqual(said, ["No later location"]);
	assert.equal(stopped, 2);
	setUnavailable(button, "");
	assert.equal(guardUnavailable(event, (text) => said.push(text)), false);
});
