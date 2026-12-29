import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ emailOffered, showEmailOffer }, { elements }, { state }, { pivotCellMenu }] = await loadBrowserModules(["./email-offer.js", "./elements.js", "./state.js", "./pivot-context-menu.js"]);

// firstrun (round 34): nothing beside a pivot or its chart said it could be emailed.
test("a built pivot offers Email where schedules run, and nowhere else", (t) => {
	const kept = { pivotResult: state.pivotResult, pivotStatus: state.pivotStatus, file: elements.scheduledExportsButton.hidden };
	t.after(() => { Object.assign(state, { pivotResult: kept.pivotResult, pivotStatus: kept.pivotStatus }); elements.scheduledExportsButton.hidden = kept.file; });
	Object.assign(state, { pivotResult: { rows: [] }, pivotStatus: "ready" });
	elements.scheduledExportsButton.hidden = true;
	showEmailOffer();
	assert.deepEqual([emailOffered(), elements.pivotEmail.hidden], [false, true], "File does not list schedules here");
	elements.scheduledExportsButton.hidden = false;
	showEmailOffer();
	assert.deepEqual([emailOffered(), elements.pivotEmail.hidden], [true, false]);
	state.pivotResult = null;
	showEmailOffer();
	assert.equal(elements.pivotEmail.hidden, true, "nothing built to send");
});

test("a pivot's right-click menu offers it too, only where it works", () => {
	assert.equal(pivotCellMenu({ kind: "value", measure: 0, email: true }).find((entry) => entry.id === "email").label, "Email this pivot…");
	assert.equal(pivotCellMenu({ kind: "value", measure: 0 }).some((entry) => entry.id === "email"), false);
});
