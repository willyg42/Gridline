import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ state }, { elements }, rules] = await loadBrowserModules(["./state.js", "./elements.js", "./table-rules.js"]);

// steward (round 43): a restriction for everyone named no schedule it reaches.
test("restricting a column for everyone names the scheduled exports that use it", async (t) => {
	const before = { fetch: globalThis.fetch, source: state.source, calculated: state.calculatedColumns };
	t.after(() => { globalThis.fetch = before.fetch; Object.assign(state, { source: before.source, calculatedColumns: before.calculated }); });
	// The server names everybody's schedules that use the column.
	let asked = "";
	globalThis.fetch = async (url) => { asked = String(url); return { ok: true, status: 200, json: async () => ({ schedules: [{ name: "Pay pack", owner: "BEN" }] }) }; };
	Object.assign(state, { source: "DB.S.STAFF", calculatedColumns: [] });
	const note = { hidden: true, textContent: "" };
	Object.assign(elements, { restrictEveryoneReason: {}, restrictEveryoneSchedules: note, restrictEveryoneTitle: {}, restrictEveryoneDialog: { dataset: {}, open: false, showModal() { this.open = true; } } });
	rules.askToRestrictForEveryone({ key: "pay", label: "Pay" });
	await new Promise((resolve) => setTimeout(resolve, 50));
	assert.equal(note.hidden, false);
	assert.equal(note.textContent, "This scheduled export uses it and will run without it: Pay pack (BEN).");
	assert.equal(asked, "/api/v1/table-rules/schedules?source=DB.S.STAFF&column=pay");
});

test("the reason a column was restricted is said with the change, where the server gives it", async () => {
	const { historyLine } = await import("./table-rules.js");
	const change = { at: "2026-10-28T12:00:00Z", by: "local", label: "Pay", restricted: true, reason: "Works council" };
	assert.match(historyLine(change), /restricted Pay · Reason: Works council$/);
	assert.match(historyLine({ ...change, reason: "" }), /restricted Pay$/);
});
