import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ asOfLabel, maxAsOfDays, parseAsOf, toLocalInput }] = await loadBrowserModules(["./as-of.js"]);

const now = new Date("2026-12-19T12:00:00Z");

test("a typed time must be a real time in the past within Snowflake's history", () => {
	assert.deepEqual(parseAsOf("2026-12-18T09:14", new Date("2026-12-19T12:00:00")), { iso: new Date("2026-12-18T09:14").toISOString() });
	assert.match(parseAsOf("", now).error, /Choose a date and time/);
	assert.match(parseAsOf("nonsense", now).error, /Choose a date and time/);
	assert.match(parseAsOf("2026-12-20T09:00:00Z", now).error, /in the past/);
	assert.match(parseAsOf("2026-08-01T09:00:00Z", now).error, new RegExp(`${maxAsOfDays} days`));
});

test("a time round-trips through the date field in the person's own zone", () => {
	const iso = new Date(2026, 11, 18, 9, 14).toISOString();
	assert.equal(toLocalInput(iso), "2026-12-18T09:14");
	assert.equal(toLocalInput("junk"), "");
});

test("the button names a pinned time and otherwise just says As of", () => {
	assert.equal(asOfLabel(""), "As of");
	assert.match(asOfLabel(new Date(2026, 11, 18, 9, 14).toISOString(), "en-US"), /^As of Dec 18, 9:14\s?AM$/);
});
