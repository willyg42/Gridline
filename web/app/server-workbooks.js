// Workbooks saved on the server, in a hosted deployment that keeps them: File ›
// Open from server, Save to server and Share, autosave to the workbook the
// window is bound to, and the bar shown on a workbook shared with this person
// (view only) or when someone saved it since this window opened it. The API
// calls and decisions are in server-workbook-client.js; autosave itself is in
// workbook-autosave.js.
import { workbookFromFileText } from "./globals.js";
import { elements } from "./elements.js";
import { state, workbookStorageKey } from "./state.js";
import { actions } from "./actions.js";
import { confirmReplace, replaceWorkbook } from "./workbook-files.js";
import { flushAutosave, matchesLastSave, noteServerTarget, noteWrittenToFile, scheduleAutosave, workbookFileText, workbookFingerprint } from "./workbook-autosave.js";
import {
	WorkbookConflict, WorkbookGone, copyName, createWorkbookClient, describeConflict, describeShares, describeViewOnly, parsePeople, readServerBinding,
	serverBindingKey, startupAction, writeServerBinding,
} from "./server-workbook-client.js";

const client = createWorkbookClient();
const bindingKey = serverBindingKey(workbookStorageKey);

let binding = null;
let conflict = null;
// Saves run one at a time, so each starts from the revision the last one made.
let queue = Promise.resolve();

const viewing = () => binding?.role === "viewer";

function remember() {
	writeServerBinding(localStorage, bindingKey, binding);
	document.title = binding ? `${binding.name} - Gridline` : "Gridline";
	noteServerTarget(binding ? { name: binding.name, conflict: Boolean(conflict), readOnly: viewing(), write } : null);
	elements.shareServerWorkbook.hidden = !binding || viewing();
	renderBar();
}

// renderBar shows the bar under the toolbar: a conflict, or that a shared
// workbook is view only.
function renderBar() {
	const bar = elements.serverConflictBar;
	if (conflict) {
		elements.serverConflictText.textContent = describeConflict(conflict);
		elements.serverConflictReload.hidden = false;
		bar.hidden = false;
	} else if (viewing()) {
		elements.serverConflictText.textContent = describeViewOnly(binding.owner);
		elements.serverConflictReload.hidden = true;
		bar.hidden = false;
	} else {
		bar.hidden = true;
	}
}

// bindingFrom keeps what the window needs to know about a server workbook.
function bindingFrom(summary) {
	return { id: summary.id, name: summary.name, revision: summary.revision, role: summary.role === "viewer" ? "viewer" : "owner", owner: summary.owner || "" };
}

function bind(summary) {
	binding = bindingFrom(summary);
	conflict = null;
	remember();
}

function goneMessage(name, role) {
	return role === "viewer"
		? `${name} is no longer shared with you. This copy is kept in this browser.`
		: `${name} is no longer on the server. This copy is kept in this browser.`;
}

function unbind(message) {
	binding = null;
	conflict = null;
	remember();
	if (message) actions.showToast(message);
}

function showConflict(latest) {
	conflict = latest || {};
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
			else if (error instanceof WorkbookGone) unbind(goneMessage(binding.name, binding.role));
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
	return replaceWorkbook(workbook, null, { fromFile: true, server: bindingFrom(opened) });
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
	const own = workbooks.filter((summary) => summary.role !== "viewer");
	const shared = workbooks.filter((summary) => summary.role === "viewer");
	for (const [heading, group] of [["Yours", own], ["Shared with you", shared]]) {
		if (!group.length) continue;
		// Headings only help when both groups are there.
		if (own.length && shared.length) {
			const label = document.createElement("li");
			label.className = "list-heading";
			label.setAttribute("role", "presentation");
			label.textContent = heading;
			list.append(label);
		}
		for (const summary of group) list.append(workbookItem(summary));
	}
	list.querySelector("button")?.focus();
}

// workbookItem is one row of the open dialog: the name (and owner, for a
// workbook shared with you) and when it was last saved.
function workbookItem(summary) {
	const item = document.createElement("li");
	const button = document.createElement("button");
	button.type = "button";
	const name = document.createElement("span");
	name.textContent = summary.name;
	if (summary.role === "viewer") {
		const owner = document.createElement("span");
		owner.className = "owner";
		owner.textContent = ` · ${summary.owner}`;
		name.append(owner);
	}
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
	return item;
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

// showShareDialog lists who the bound workbook is shared with, for the owner
// to change.
async function showShareDialog() {
	elements.fileMenu.open = false;
	if (!binding || viewing()) return;
	elements.serverShareNames.value = "";
	elements.serverShareConfirm.disabled = true;
	setStatus(elements.serverShareStatus, "Loading…");
	elements.serverShareDialog.showModal();
	try {
		const people = await client.shares(binding.id);
		elements.serverShareNames.value = people.join("\n");
		setStatus(elements.serverShareStatus, describeShares(people));
		elements.serverShareConfirm.disabled = false;
		elements.serverShareNames.focus();
	} catch (error) {
		setStatus(elements.serverShareStatus, error.message, true);
	}
}

async function saveShares(event) {
	event.preventDefault();
	if (!binding) return;
	elements.serverShareConfirm.disabled = true;
	setStatus(elements.serverShareStatus, "Saving…");
	try {
		const people = await client.setShares(binding.id, parsePeople(elements.serverShareNames.value));
		elements.serverShareDialog.close();
		actions.showToast(describeShares(people));
	} catch (error) {
		setStatus(elements.serverShareStatus, error.message, true);
		elements.serverShareConfirm.disabled = false;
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
		unbind(goneMessage(saved.name, saved.role));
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
	elements.shareServerWorkbook.addEventListener("click", showShareDialog);
	elements.serverShareCancel.addEventListener("click", () => elements.serverShareDialog.close());
	elements.serverShareForm.addEventListener("submit", saveShares);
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
