import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ state }, { elements }, rules] = await loadBrowserModules(["./state.js", "./elements.js", "./table-rules.js"]);

// steward (round 43): a restriction for everyone named no schedule it reaches.
test("restricting a column for everyone names the scheduled exports that use it", async (t) => {
	const before = { fetch: globalThis.fetch, source: state.source, calculated: state.calculatedColumns };
	t.after(() => { globalThis.fetch = before.fetch; Object.assign(state, { source: before.source, calculatedColumns: before.calculated }); });
	globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ schedules: [
		{ id: "1", name: "Pay pack", request: { source: "DB.S.STAFF", columns: ["name", "pay"] } },
		{ id: "2", name: "Names", request: { source: "DB.S.STAFF", columns: ["name"] } },
	] }) });
	Object.assign(state, { source: "DB.S.STAFF", calculatedColumns: [] });
	const note = { hidden: true, textContent: "" };
	Object.assign(elements, { restrictEveryoneSchedules: note, restrictEveryoneTitle: {}, restrictEveryoneDialog: { dataset: {}, open: false, showModal() { this.open = true; } } });
	rules.askToRestrictForEveryone({ key: "pay", label: "Pay" });
	await new Promise((resolve) => setTimeout(resolve, 50));
	assert.equal(note.hidden, false);
	assert.equal(note.textContent, "This scheduled export uses it and will run without it: Pay pack.");
});
