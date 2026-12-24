import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules, fakeActions } from "./test-env.js";

const [largeExports, { state }, { elements }] = await loadBrowserModules(["./large-exports.js", "./state.js", "./elements.js"]);

// A server with large exports on, whose jobs the test changes.
function exportServer(jobs) {
	const server = { jobs, calls: [] };
	globalThis.fetch = async (path, options = {}) => {
		server.calls.push({ path, method: options.method || "GET", body: options.body });
		let body = {};
		let status = 200;
		if (path === "/api/v1/connection") body = { largeExports: true, exportRowLimit: 1000, largeExportRowLimit: 5000 };
		else if (path === "/api/v1/export-jobs") body = { exports: server.jobs };
		else if (path === "/api/v1/exports") {
			status = 202;
			body = { id: "new", fileName: "Orders.csv", status: "preparing" };
			server.jobs = [body, ...server.jobs];
		}
		return { ok: status < 300, status, json: async () => body };
	};
	return server;
}

// A dialog stand-in that answers with the button the test presses.
function fakeDialog() {
	const dialog = { open: false, listeners: [] };
	dialog.showModal = () => { dialog.open = true; };
	dialog.close = () => { dialog.open = false; for (const listener of [...dialog.listeners]) listener(); };
	dialog.addEventListener = (_name, listener) => dialog.listeners.push(listener);
	dialog.removeEventListener = (_name, listener) => { dialog.listeners = dialog.listeners.filter((item) => item !== listener); };
	return dialog;
}

function fakeButton() {
	const button = { listeners: [], focus() {} };
	button.addEventListener = (_name, listener) => button.listeners.push(listener);
	button.removeEventListener = (_name, listener) => { button.listeners = button.listeners.filter((each) => each !== listener); };
	button.click = () => button.listeners.forEach((listener) => listener());
	return button;
}

test("large exports: the choice, preparing, and a toast when the file is ready", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const calls = fakeActions();
	const server = exportServer([]);
	elements.largeExportsButton.hidden = true;
	await largeExports.registerLargeExportEvents();
	assert.equal(elements.largeExportsButton.hidden, false, "the Exports item shows when large exports are on");

	// No known count: download directly, without asking.
	Object.assign(state, { search: "", filters: [], exactCount: null });
	assert.equal(await largeExports.chooseExport("csv", false), "direct");
	// Within the direct limit: no question either.
	state.exactCount = 900;
	assert.equal(await largeExports.chooseExport("csv", false), "direct");

	// More rows than a direct download holds: ask.
	state.exactCount = 3000;
	elements.largeExportChoiceDialog = fakeDialog();
	for (const name of ["largeExportChoiceCancel", "largeExportChoiceDirect", "largeExportChoicePrepare"]) elements[name] = fakeButton();
	const asked = largeExports.chooseExport("csv", false);
	assert.equal(elements.largeExportChoiceDialog.open, true);
	assert.match(elements.largeExportChoiceText.textContent, /3,000 rows match/);
	assert.equal(elements.largeExportChoiceDirect.textContent, "Download the first 1,000");
	elements.largeExportChoicePrepare.click();
	assert.equal(await asked, "prepare");
	// Closing the dialog any other way cancels, and the buttons forget the last question.
	const closed = largeExports.chooseExport("csv", false);
	elements.largeExportChoiceDialog.close();
	assert.equal(await closed, "cancel");
	assert.equal(elements.largeExportChoicePrepare.listeners.length, 0);
	// Excel files and pivots are never prepared.
	assert.equal(await largeExports.chooseExport("xlsx", false), "direct");
	assert.equal(await largeExports.chooseExport("csv", true), "direct");

	await largeExports.prepareExport({ source: "S", format: "csv", fileName: "Orders" });
	const start = server.calls.find((call) => call.path === "/api/v1/exports");
	assert.equal(JSON.parse(start.body).staged, true);
	assert.match(calls.at(-1)[1], /Preparing Orders\.csv in Snowflake/);

	// The job is polled while it prepares, and announced once it is ready.
	server.jobs = [{ id: "new", fileName: "Orders.csv", status: "ready", size: 10, rows: 3000, files: [{ name: "Orders.csv", size: 10 }] }];
	t.mock.timers.tick(10000);
	await new Promise((resolve) => setImmediate(resolve));
	assert.match(calls.at(-1)[1], /Orders\.csv is ready/);
	const lists = server.calls.filter((call) => call.path === "/api/v1/export-jobs").length;
	t.mock.timers.tick(60000);
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(server.calls.filter((call) => call.path === "/api/v1/export-jobs").length, lists, "polling stops when nothing is preparing");
});
