import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules, fakeActions } from "./test-env.js";
import { changeHooks } from "./change-log.js";

const [scheduled, { state }, { elements }] = await loadBrowserModules(["./scheduled-exports.js", "./state.js", "./elements.js"]);

// A server with scheduled exports on, or off (a hosted run answers 404).
function scheduleServer(enabled = true) {
	const server = { schedules: [], calls: [] };
	globalThis.fetch = async (path, options = {}) => {
		server.calls.push({ path, method: options.method || "GET", body: options.body });
		if (!enabled) return { ok: false, status: 404, json: async () => ({ error: "scheduled exports run only when Gridline runs on your computer" }) };
		let body = { schedules: server.schedules, folder: "C:/Gridline/Scheduled exports" };
		let status = 200;
		if (options.method === "POST" && path === "/api/v1/export-schedules") {
			const sent = JSON.parse(options.body);
			body = { id: "s1", ...sent, request: sent.export };
			server.schedules = [body];
			status = 201;
		}
		return { ok: status < 300, status, json: async () => body };
	};
	return server;
}

function listen(element) {
	const listeners = {};
	element.addEventListener = (name, listener) => { listeners[name] = listener; };
	return listeners;
}

test("scheduled exports: shown only where this computer writes the files", async () => {
	fakeActions();
	scheduleServer(false);
	await scheduled.registerScheduledExportEvents();
	assert.equal(elements.scheduledExportsButton.hidden, true, "a hosted run has no scheduled exports");
	scheduleServer(true);
	await scheduled.registerScheduledExportEvents();
	assert.equal(elements.scheduledExportsButton.hidden, false);
});

test("scheduled exports: the form schedules the view that is showing", async (t) => {
	fakeActions({ createQuerySnapshot: () => ({ source: "DB.S.ORDERS", search: "", filters: [{ column: "region", operator: "equals", value: "West" }], pageSize: 100 }) });
	const server = scheduleServer(true);
	const button = listen(elements.scheduledExportsButton);
	const form = listen(elements.scheduleForm);
	elements.scheduledExportsDialog.showModal = () => { elements.scheduledExportsDialog.open = true; };
	Object.assign(state, { page: { rows: [] }, source: "DB.S.ORDERS", worksheetName: "Orders", search: "", filters: [{ column: "region" }], pivotResult: null });
	let listed = [];
	elements.scheduleWhat.replaceChildren = (...items) => { listed = items.map((item) => item.textContent); };
	await scheduled.registerScheduledExportEvents();
	await button.click();
	assert.equal(elements.scheduledExportsDialog.open, true);
	assert.equal(elements.scheduleAdd.disabled, false);
	assert.match(listed[1], /^Every row of this view, with its filters/);
	assert.equal(elements.scheduleHeading.textContent, "Schedule this view");
	Object.assign(elements.scheduleName, { value: "West orders" });
	Object.assign(elements.scheduleEvery, { value: "week" });
	Object.assign(elements.scheduleWeekday, { value: "1" });
	Object.assign(elements.scheduleAt, { value: "07:30" });
	Object.assign(elements.scheduleFormat, { value: "xlsx" });
	const logged = [];
	changeHooks.onChange = (change) => logged.push(change);
	t.after(() => { changeHooks.onChange = null; });
	await form.submit({ preventDefault() {} });
	assert.deepEqual(logged.map(({ action, text, source }) => [action, text.replace(/:.*/, ""), source]), [["schedule", "Created the schedule West orders", "DB.S.ORDERS"]], "the change log says so");
	const sent = JSON.parse(server.calls.find((call) => call.method === "POST").body);
	assert.deepEqual({ name: sent.name, every: sent.every, weekday: sent.weekday, at: sent.at }, { name: "West orders", every: "week", weekday: 1, at: "07:30" });
	assert.equal(sent.export.source, "DB.S.ORDERS");
	assert.equal(sent.export.format, "xlsx");
	assert.deepEqual(sent.export.filters, [{ column: "region", operator: "equals", value: "West" }], "the view's own filters");
	assert.equal(sent.export.pageSize, undefined, "no paging travels with an export");
	// first-time (round 25): the form starting afresh looked as if nothing was saved.
	assert.equal(elements.scheduledExportsStatus.textContent, "Scheduled: West orders. Files go to the Scheduled exports folder.");
	// first-time (round 26): a ready-made "Orders - Weekly (2)" invited the same
	// schedule twice. The form starts afresh with no name, saying it is for another.
	assert.equal(elements.scheduleName.value, "", "the next one's name is left to give");
	assert.equal(elements.scheduleHeading.textContent, "Schedule another view");

	// A blank form is caught before anything is sent.
	const posts = server.calls.filter((call) => call.method === "POST").length;
	Object.assign(elements.scheduleName, { value: " " });
	await form.submit({ preventDefault() {} });
	assert.equal(server.calls.filter((call) => call.method === "POST").length, posts);
	assert.equal(elements.scheduledExportsStatus.textContent, "Name the scheduled export.");
});

test("an open list is read again, so a run that happened by itself shows", async (t) => {
	fakeActions();
	const server = scheduleServer(true);
	const button = listen(elements.scheduledExportsButton);
	elements.scheduledExportsDialog.showModal = () => { elements.scheduledExportsDialog.open = true; };
	t.after(() => { elements.scheduledExportsDialog.open = false; });
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const schedule = { id: "s1", name: "Pay", every: "day", at: "19:00", request: { source: "S", format: "xlsx" }, nextRun: "2026-12-29T19:00:00Z" };
	server.schedules = [schedule];
	const drawn = [];
	elements.scheduledExportsList.replaceChildren = (...rows) => drawn.push(rows.length);
	await scheduled.registerScheduledExportEvents();
	await button.click();
	const settled = async () => { for (let turn = 0; turn < 20; turn += 1) await new Promise((done) => setImmediate(done)); };
	await settled();
	const before = drawn.length;
	t.mock.timers.tick(10_000);
	await settled();
	assert.equal(drawn.length, before, "an unchanged list is not drawn again");
	server.schedules = [{ ...schedule, lastRun: "2026-12-29T19:00:05Z", nextRun: "2026-12-30T19:00:00Z" }];
	t.mock.timers.tick(10_000);
	await settled();
	assert.ok(drawn.length > before, "the run is shown without closing the window");
});

test("a suggested schedule name is one no schedule has", () => {
	assert.equal(scheduled.freeName("Pivot", []), "Pivot");
	assert.equal(scheduled.freeName("Pivot", ["Weekly"]), "Pivot");
	assert.equal(scheduled.freeName("Pivot", ["pivot"]), "Pivot (2)", "names match whatever their case");
	assert.equal(scheduled.freeName("Pivot", ["Pivot", "Pivot (2)"]), "Pivot (3)");
});

test("the schedule time names this computer's time zone", () => {
	const winter = new Date(Date.UTC(2026, 0, 15, 12));
	assert.match(scheduled.zoneText(winter, "en-US"), /^\(.+\)$/);
});

// supply (round 27): a schedule's day, time and name could only be changed by
// deleting it and making it again.
test("scheduled exports: Edit changes a schedule's name and times in the form, nothing else", async () => {
	fakeActions({ createQuerySnapshot: () => ({ source: "DB.S.ORDERS", search: "", filters: [], pageSize: 100 }) });
	const server = scheduleServer(true);
	server.schedules = [{ id: "s1", name: "Pack", every: "week", weekday: 1, at: "07:00", request: { format: "xlsx", source: "DB.S.ORDERS" } }, { id: "s2", name: "Other", every: "day", at: "08:00", request: { format: "csv", source: "DB.S.ORDERS" } }];
	const button = listen(elements.scheduledExportsButton);
	const form = listen(elements.scheduleForm);
	elements.scheduledExportsDialog.showModal = () => { elements.scheduledExportsDialog.open = true; };
	Object.assign(state, { page: { rows: [] }, source: "DB.S.ORDERS", worksheetName: "Orders", search: "", filters: [], pivotResult: null });
	await scheduled.registerScheduledExportEvents();
	await button.click();
	scheduled.startEdit(server.schedules[0]);
	assert.equal(elements.scheduleHeading.textContent, "Edit Pack");
	assert.deepEqual([elements.scheduleName.value, elements.scheduleEvery.value, elements.scheduleWeekday.value, elements.scheduleAt.value], ["Pack", "week", "1", "07:00"]);
	assert.equal(elements.scheduleAdd.textContent, "Save changes");
	elements.scheduleName.value = "other";
	await form.submit({ preventDefault() {} });
	assert.match(elements.scheduledExportsStatus.textContent, /^A schedule named Other already exists/);
	Object.assign(elements.scheduleName, { value: "Tuesday pack" });
	Object.assign(elements.scheduleWeekday, { value: "2" });
	await form.submit({ preventDefault() {} });
	const sent = server.calls.find((call) => call.method === "PUT");
	assert.equal(sent.path, "/api/v1/export-schedules/s1/timing");
	assert.deepEqual(JSON.parse(sent.body), { name: "Tuesday pack", every: "week", weekday: 2, at: "07:00" });
	assert.equal(server.calls.some((call) => call.method === "POST"), false);
	assert.equal(elements.scheduleHeading.textContent, "Schedule this view", "the form is for a new schedule again");
});

test("scheduled exports: editing how often a schedule runs renames it while its name is the suggested one", async () => {
	fakeActions({ createQuerySnapshot: () => ({ source: "DB.S.ORDERS", search: "", filters: [], pageSize: 100 }) });
	const server = scheduleServer(true);
	const request = { format: "xlsx", source: "DB.S.ORDERS" };
	server.schedules = [{ id: "s1", name: "Regions - Monthly", every: "month", day: 1, at: "07:00", request }, { id: "s2", name: "Exceptions", every: "month", day: 1, at: "07:00", request }];
	const button = listen(elements.scheduledExportsButton);
	const every = listen(elements.scheduleEvery);
	listen(elements.scheduleForm);
	elements.scheduledExportsDialog.showModal = () => { elements.scheduledExportsDialog.open = true; };
	Object.assign(state, { page: { rows: [] }, source: "DB.S.ORDERS", worksheetName: "Orders", search: "", filters: [], pivotResult: null });
	await scheduled.registerScheduledExportEvents();
	await button.click();
	const rename = async (schedule, value) => {
		scheduled.startEdit(schedule);
		elements.scheduleEvery.value = value;
		await every.change();
		return elements.scheduleName.value;
	};
	assert.equal(await rename(server.schedules[0], "week"), "Regions - Weekly");
	assert.equal(await rename(server.schedules[1], "week"), "Exceptions", "a name a person gave stays");
	scheduled.startEdit(server.schedules[0]);
	elements.scheduleName.value = "Mine";
	elements.scheduleEvery.value = "day";
	await every.change();
	assert.equal(elements.scheduleName.value, "Mine", "typed over in the form");
});

// firstrun (round 31): what an email needs came to light only once the form was filled in.
test("before an email is scheduled, the form says what to ask IT for until the mail server is set up", async () => {
	const open = async (mail) => {
		scheduleServer(true);
		const answer = globalThis.fetch;
		globalThis.fetch = async (path, options) => (/mail/.test(path) ? { ok: Boolean(mail), status: mail ? 200 : 404, json: async () => mail || {} } : answer(path, options));
		const button = listen(elements.scheduledExportsButton);
		await scheduled.registerScheduledExportEvents();
		await button.click();
		return elements.scheduleEmailHint.hidden || !/ask IT for its name and port/.test(elements.scheduleEmailHint.textContent);
	};
	assert.equal(await open({ configured: false }), false);
	assert.equal(await open({ configured: true }), true);
	assert.equal(await open(null), true, "nor where email is not offered");
});
