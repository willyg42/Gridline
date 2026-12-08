// Workbooks saved on the server, in a hosted deployment that keeps them: File ›
// Open from server and Save to server, autosave to the workbook the window is
// bound to, and the bar shown when someone saved it since this window opened
// it. The API calls and decisions are in server-workbook-client.js; autosave
// itself is in workbook-autosave.js.
import { workbookFromFileText } from "./globals.js";
import { elements } from "./elements.js";
import { state, workbookStorageKey } from "./state.js";
import { actions } from "./actions.js";
import { confirmReplace, replaceWorkbook } from "./workbook-files.js";
import { flushAutosave, matchesLastSave, noteServerTarget, noteWrittenToFile, scheduleAutosave, workbookFileText, workbookFingerprint } from "./workbook-autosave.js";
import {
	WorkbookConflict, WorkbookGone, copyName, createWorkbookClient, describeConflict, readServerBinding, serverBindingKey, startupAction, writeServerBinding,
} from "./server-workbook-client.js";

const client = createWorkbookClient();
const bindingKey = serverBindingKey(workbookStorageKey);

let binding = null;
let conflict = null;
// Saves run one at a time, so each starts from the revision the last one made.
let queue = Promise.resolve();

function remember() {
	writeServerBinding(localStorage, bindingKey, binding);
	document.title = binding ? `${binding.name} - Gridline` : "Gridline";
	noteServerTarget(binding ? { name: binding.name, conflict: Boolean(conflict), write } : null);
}

function bind(summary) {
	binding = { id: summary.id, name: summary.name, revision: summary.revision };
	conflict = null;
	elements.serverConflictBar.hidden = true;
	remember();
}

function unbind(message) {
	binding = null;
	conflict = null;
	elements.serverConflictBar.hidden = true;
	remember();
	if (message) actions.showToast(message);
}

function showConflict(latest) {
	conflict = latest || {};
	elements.serverConflictText.textContent = describeConflict(latest);
	elements.serverConflictBar.hidden = false;
	remember();
}

// write saves text to the bound workbook; it is the autosave target's write.
function write(text, kind) {
	const run = queue.then(async () => {
		if (!binding) throw new Error("This workbook is not saved on the server");
		if (conflict) throw new WorkbookConflict();
		try {
			const saved = await client.save(binding, text, kind);
			binding = { ...binding, revision: saved.revision, name: saved.name || binding.name };
			writeServerBinding(localStorage, bindingKey, binding);
		} catch (error) {
			if (error instanceof WorkbookConflict) showConflict(error.latest);
			else if (error instanceof WorkbookGone) unbind(`${binding.name} is no longer on the server. This copy is kept in this browser.`);
			throw error;
		}
	});
	queue = run.catch(() => {});
	return run;
}

function setStatus(element, message, isError = false) {
	element.textContent = message;
	element.dataset.error = isError ? "true" : "false";
}

// openServerWorkbook replaces the open workbook with a server workbook, asking
// first if work would be lost. The page reloads bound to it.
async function openServerWorkbook(summary, { ask = true } = {}) {
	if (ask && !(await confirmReplace(`opening ${summary.name}`))) return false;
	let opened;
	try {
		opened = await client.open(summary.id);
	} catch (error) {
		actions.showToast(error instanceof WorkbookGone ? `${summary.name} is no longer on the server` : error.message);
		return false;
	}
	let workbook;
	try {
		workbook = workbookFromFileText(JSON.stringify(opened.content));
	} catch (error) {
		actions.showToast(error.message);
		return false;
	}
	return replaceWorkbook(workbook, null, { fromFile: true, server: { id: opened.id, name: opened.name, revision: opened.revision } });
}

function formatUpdated(iso) {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "";
	const sameDay = date.toDateString() === new Date().toDateString();
	return sameDay ? date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : date.toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" });
}

async function showOpenDialog() {
	elements.fileMenu.open = false;
	const list = elements.serverWorkbookList;
	list.replaceChildren();
	setStatus(elements.serverOpenStatus, "Loading your workbooks…");
	elements.serverOpenDialog.showModal();
	let workbooks;
	try {
		workbooks = await client.list();
	} catch (error) {
		setStatus(elements.serverOpenStatus, error.message, true);
		return;
	}
	setStatus(elements.serverOpenStatus, workbooks.length ? "" : "You have no workbooks on the server yet. Use File › Save to server to add one.");
	for (const summary of workbooks) {
		const item = document.createElement("li");
		const button = document.createElement("button");
		button.type = "button";
		const name = document.createElement("span");
		name.textContent = summary.name;
		if (summary.id === binding?.id) {
			name.classList.add("current");
			button.title = "Open in this window now";
		}
		const updated = document.createElement("time");
		updated.dateTime = summary.updatedAt;
		updated.textContent = formatUpdated(summary.updatedAt);
		button.append(name, updated);
		button.addEventListener("click", async () => {
			elements.serverOpenDialog.close();
			await openServerWorkbook(summary);
		});
		item.append(button);
		list.append(item);
	}
	list.querySelector("button")?.focus();
}

// showSaveDialog asks for a name and saves the workbook as a new server
// workbook, which the window is then bound to.
function showSaveDialog(suggested) {
	elements.fileMenu.open = false;
	elements.serverSaveName.value = suggested || String(state.worksheets[0]?.name || "").trim() || "Workbook";
	setStatus(elements.serverSaveStatus, "");
	elements.serverSaveConfirm.disabled = false;
	elements.serverSaveDialog.showModal();
	elements.serverSaveName.select();
}

async function saveNew(event) {
	event.preventDefault();
	const name = elements.serverSaveName.value.trim();
	if (!name) {
		setStatus(elements.serverSaveStatus, "Give the workbook a name", true);
		return;
	}
	elements.serverSaveConfirm.disabled = true;
	setStatus(elements.serverSaveStatus, "Saving…");
	try {
		actions.persistWorkbook();
		const fingerprint = workbookFingerprint();
		const summary = await client.create(name, workbookFileText());
		noteWrittenToFile(fingerprint);
		bind(summary);
		elements.serverSaveDialog.close();
		actions.showToast(`Saved ${summary.name} to the server`);
	} catch (error) {
		setStatus(elements.serverSaveStatus, error.message, true);
		elements.serverSaveConfirm.disabled = false;
	}
}

// reloadLatest discards this window's changes and opens the server's copy.
async function reloadLatest() {
	if (!binding) return;
	await openServerWorkbook({ id: binding.id, name: binding.name }, { ask: false });
}

// resume picks up the server workbook this window was bound to before the page
// loaded, catching up with saves made elsewhere in the meantime.
async function resume(saved) {
	let latest = null;
	try {
		latest = await client.open(saved.id);
	} catch (error) {
		if (!(error instanceof WorkbookGone)) {
			// The server could not be reached: stay bound; the next save tells.
			binding = saved;
			remember();
			return;
		}
	}
	const action = startupAction({ binding: saved, latest, savedHere: matchesLastSave() });
	if (action === "unbind") {
		unbind(`${saved.name} is no longer on the server. This copy is kept in this browser.`);
		return;
	}
	if (action === "adopt") {
		await openServerWorkbook(latest, { ask: false });
		return;
	}
	binding = { ...saved, name: latest.name };
	if (action === "conflict") {
		showConflict(latest);
		return;
	}
	remember();
	if (action === "save") scheduleAutosave();
}

export async function registerServerWorkbookEvents() {
	elements.openServerWorkbook.addEventListener("click", showOpenDialog);
	elements.saveServerWorkbook.addEventListener("click", () => showSaveDialog(binding ? copyName(binding.name) : ""));
	elements.serverOpenCancel.addEventListener("click", () => elements.serverOpenDialog.close());
	elements.serverSaveCancel.addEventListener("click", () => elements.serverSaveDialog.close());
	elements.serverSaveForm.addEventListener("submit", saveNew);
	elements.serverConflictCopy.addEventListener("click", () => showSaveDialog(copyName(binding?.name)));
	elements.serverConflictReload.addEventListener("click", reloadLatest);
	const saved = readServerBinding(localStorage, bindingKey);
	// The desktop window keeps workbooks in files; only a hosted server keeps them.
	if (window.go?.desktop || !(await client.available())) {
		if (saved) unbind("");
		return;
	}
	elements.openServerWorkbook.hidden = false;
	elements.saveServerWorkbook.hidden = false;
	window.addEventListener("beforeunload", () => { if (binding && !conflict) flushAutosave(); });
	if (saved) await resume(saved);
}
