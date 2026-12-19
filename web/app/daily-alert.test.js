import test from "node:test"; import assert from "node:assert/strict"; import { loadBrowserModules } from "./test-env.js"; const [{ capText, dailyAlertText }] = await loadBrowserModules(["./daily-alert.js"]); test("the dialog says whether the alert is on", () => { assert.match(dailyAlertText(null), /^Off\./); assert.match(dailyAlertText(2), /once a day when the estimate reaches 2\.00 credits/); assert.match(dailyAlertText(2), /does not stop anything/); });
test("the dialog says where the estimate is kept", () => { assert.match(dailyAlertText(2), /counted in this browser/); assert.match(dailyAlertText(2, true), /kept by Gridline for you across browsers/); assert.match(dailyAlertText(null, true), /when your estimated/); });
test("the cap's text says what it stops and what stays available", () => {
	assert.match(capText(3), /stop for the day once the estimate reaches 3\.00 credits/);
	assert.match(capText(3), /catalog, this dialog and the connection stay available/);
	assert.match(capText(null), /^No cap\./);
});
