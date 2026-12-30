// Workbooks saved on the server, in a hosted deployment that keeps them: File ›
// Open from server, Save to server and Share, autosave to the workbook the
// window is bound to, and the bar shown on a workbook shared with this person
// (view only) or when someone saved it since this window opened it. The API
// calls and decisions are in server-workbook-client.js; autosave itself is in
// workbook-autosave.js.
import { titleWorkbook } from "./page-title.js";
import { workbookFromFileText } from "./globals.js";
import { setUnavailable } from "./availability.js";
import { elements } from "./elements.js";
import { state, workbookStorageKey } from "./state.js";
import { actions } from "./actions.js";
import { hosted, noteWorkbook, someoneElse } from "./hosted.js";
import { plainColumnName } from "./pivot-restricted.js";
import { confirmReplace, replaceWorkbook } from "./workbook-files.js";
import { flushAutosave, matchesLastSave, noteServerTarget, noteWrittenToFile, scheduleAutosave, workbookFileText, workbookFingerprint } from "./workbook-autosave.js";
import {
	WorkbookConflict, WorkbookGone, copyName, createWorkbookClient, describeConflict, describeRestrictions, describeShares, describeTrashed, describeUnknown, describeVersion, describeViewOnly, parsePeople,
	readServerBinding, serverBindingKey, startupAction, writeServerBinding,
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
	titleWorkbook(binding?.name);
	noteWorkbook(binding?.id);
	noteServerTarget(binding ? { name: binding.name, conflict: Boolean(conflict), readOnly: viewing(), write } : null);
	elements.shareServerWorkbook.hidden = !binding || viewing();
	elements.serverHistoryButton.hidden = !binding;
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
		: `${name} is no longer among your workbooks on the server. This copy is kept in this browser.`;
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
			else if (error instanceof WorkbookGone) {
				// Not theirs to save: the workbook is still there for its owner.
				const other = await someoneElse();
				if (other) throw new Error(`${other} is signed in now. Reload this page to go on.`);
				unbind(goneMessage(binding.name, binding.role));
			}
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

function formatWhen(iso) {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "";
	return date.toLocaleString([], { month: "short", day: "numeric", year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric", hour: "numeric", minute: "2-digit" });
}

function showOpenDialog() {
	elements.fileMenu.open = false;
	elements.serverOpenDialog.showModal();
	return renderWorkbooks();
}

// The open dialog shows either the person's workbooks or their trash.
let showingTrash = false;

function toggleTrash() {
	return showingTrash ? renderWorkbooks() : renderTrash();
}

async function renderWorkbooks() {
	showingTrash = false;
	elements.serverOpenTitle.textContent = "Open from server";
	elements.serverTrashToggle.textContent = "Trash";
	const list = elements.serverWorkbookList;
	list.setAttribute("aria-label", "Your workbooks");
	list.replaceChildren();
	setStatus(elements.serverOpenStatus, "Loading your workbooks…");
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
	if (summary.role !== "viewer") {
		item.classList.add("with-action");
		item.append(rowAction("Delete", `Move ${summary.name} to the trash`, () => deleteWorkbook(summary)));
	}
	return item;
}

function rowAction(label, title, run) {
	const action = document.createElement("button");
	action.type = "button";
	action.className = "row-action";
	action.textContent = label;
	action.title = title;
	action.addEventListener("click", async () => {
		setUnavailable(action, "Working…");
		try {
			await run();
		} finally {
			setUnavailable(action, "");
		}
	});
	return action;
}

// deleteWorkbook moves a workbook to the trash, from where it can be restored
// for 30 days, so it does not ask first.
async function deleteWorkbook(summary) {
	try {
		await client.remove(summary.id);
	} catch (error) {
		if (!(error instanceof WorkbookGone)) {
			setStatus(elements.serverOpenStatus, error.message, true);
			return;
		}
	}
	if (summary.id === binding?.id) unbind(`Moved ${summary.name} to the trash. This copy is kept in this browser.`);
	else actions.showToast(`Moved ${summary.name} to the trash`);
	await renderWorkbooks();
}

async function renderTrash() {
	showingTrash = true;
	elements.serverOpenTitle.textContent = "Trash";
	elements.serverTrashToggle.textContent = "Back to workbooks";
	const list = elements.serverWorkbookList;
	list.setAttribute("aria-label", "Deleted workbooks");
	list.replaceChildren();
	setStatus(elements.serverOpenStatus, "Loading the trash…");
	let trashed;
	try {
		trashed = await client.trash();
	} catch (error) {
		setStatus(elements.serverOpenStatus, error.message, true);
		return;
	}
	setStatus(elements.serverOpenStatus, trashed.length
		? "Deleted workbooks are removed for good 30 days after they were deleted."
		: "The trash is empty.");
	for (const workbook of trashed) {
		const item = document.createElement("li");
		item.className = "with-action";
		const label = document.createElement("button");
		label.type = "button";
		setUnavailable(label, "Restore this workbook to open it");
		const text = document.createElement("span");
		text.className = "stacked";
		const name = document.createElement("span");
		name.textContent = workbook.name;
		const detail = document.createElement("span");
		detail.className = "detail";
		detail.textContent = describeTrashed(workbook);
		text.append(name, detail);
		label.append(text);
		item.append(label, rowAction("Restore", `Restore ${workbook.name}`, async () => {
			try {
				await client.untrash(workbook.id);
				actions.showToast(`Restored ${workbook.name}`);
			} catch (error) {
				setStatus(elements.serverOpenStatus, error instanceof WorkbookGone ? `${workbook.name} is no longer in the trash` : error.message, true);
				return;
			}
			await renderTrash();
		}));
		list.append(item);
	}
	(list.querySelector(".row-action") || elements.serverTrashToggle).focus();
}

// The version history dialog lists the bound workbook's versions. Picking one
// enables Restore (for the owner) and Save as a copy.
let selectedVersion = null;

async function showHistoryDialog() {
	elements.fileMenu.open = false;
	if (!binding) return;
	const list = elements.serverVersionList;
	list.replaceChildren();
	selectVersion(null);
	elements.serverVersionRestore.hidden = viewing();
	setStatus(elements.serverHistoryStatus, "Loading versions…");
	elements.serverHistoryDialog.showModal();
	let versions;
	try {
		versions = await client.versions(binding.id);
	} catch (error) {
		if (error instanceof WorkbookGone) {
			elements.serverHistoryDialog.close();
			unbind(goneMessage(binding.name, binding.role));
			return;
		}
		setStatus(elements.serverHistoryStatus, error.message, true);
		return;
	}
	setStatus(elements.serverHistoryStatus, viewing()
		? "Pick a version to save a copy of it as your own workbook."
		: "Pick a version to restore it. Restoring keeps what you have now in this list, so it can be undone.");
	for (const version of versions) {
		const item = document.createElement("li");
		const button = document.createElement("button");
		button.type = "button";
		button.setAttribute("aria-pressed", "false");
		const text = document.createElement("span");
		text.className = "stacked";
		const when = document.createElement("span");
		when.textContent = formatWhen(version.savedAt);
		const detail = document.createElement("span");
		detail.className = "detail";
		detail.textContent = describeVersion(version, version.revision === binding.revision);
		text.append(when, detail);
		button.append(text);
		button.addEventListener("click", () => selectVersion(version, button));
		item.append(button);
		list.append(item);
	}
	list.querySelector("button")?.focus();
}

function selectVersion(version, button = null) {
	selectedVersion = version;
	for (const other of elements.serverVersionList.querySelectorAll("button[aria-pressed]")) other.setAttribute("aria-pressed", other === button ? "true" : "false");
	setUnavailable(elements.serverVersionRestore, version ? "" : "Choose a version first");
	setUnavailable(elements.serverVersionCopy, version ? "" : "Choose a version first");
}

// restoreSelected makes the picked version the current workbook. Pending
// changes are saved first, so the server keeps them in the history.
async function restoreSelected() {
	const version = selectedVersion;
	if (!binding || viewing() || !version) return;
	setUnavailable(elements.serverVersionRestore, "Restoring…");
	setStatus(elements.serverHistoryStatus, "Restoring…");
	try {
		await flushAutosave();
		await queue;
		if (conflict) throw new WorkbookConflict(conflict);
		const restored = await client.restoreVersion(binding, version.id);
		binding = { ...binding, revision: restored.revision };
		writeServerBinding(localStorage, bindingKey, binding);
		const workbook = workbookFromFileText(JSON.stringify(restored.content));
		elements.serverHistoryDialog.close();
		await replaceWorkbook(workbook, null, { fromFile: true, server: bindingFrom(restored) });
	} catch (error) {
		if (error instanceof WorkbookConflict) {
			elements.serverHistoryDialog.close();
			showConflict(error.latest);
			return;
		}
		if (error instanceof WorkbookGone) {
			elements.serverHistoryDialog.close();
			unbind(goneMessage(binding.name, binding.role));
			return;
		}
		setStatus(elements.serverHistoryStatus, error.message, true);
		setUnavailable(elements.serverVersionRestore, "");
	}
}

// copySelected saves the picked version as a new workbook of the person's own
// and opens it.
async function copySelected() {
	const version = selectedVersion;
	if (!binding || !version) return;
	setUnavailable(elements.serverVersionCopy, "Saving a copy…");
	setStatus(elements.serverHistoryStatus, "Saving a copy…");
	try {
		const opened = await client.version(binding.id, version.id);
		const workbook = workbookFromFileText(JSON.stringify(opened.content));
		const name = copyName(`${binding.name}, ${formatWhen(version.savedAt)}`);
		const summary = await client.create(name, JSON.stringify(opened.content));
		await flushAutosave();
		await queue;
		elements.serverHistoryDialog.close();
		await replaceWorkbook(workbook, null, { fromFile: true, server: bindingFrom(summary) });
	} catch (error) {
		setStatus(elements.serverHistoryStatus, error instanceof WorkbookGone ? "That version is no longer kept" : error.message, true);
		setUnavailable(elements.serverVersionCopy, "");
	}
}

// showSaveDialog asks for a name and saves the workbook as a new server
// workbook, which the window is then bound to.
function showSaveDialog(suggested) {
	elements.fileMenu.open = false;
	elements.serverSaveName.value = suggested || String(state.worksheets[0]?.name || "").trim() || "Workbook";
	setStatus(elements.serverSaveStatus, "");
	setUnavailable(elements.serverSaveConfirm, "");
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
	setUnavailable(elements.serverSaveConfirm, "Saving…");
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
		setUnavailable(elements.serverSaveConfirm, "");
	}
}

// restrictedLabels names the columns restricted on any sheet of the workbook.
function restrictedLabels() {
	const labels = new Set();
	for (const sheet of state.worksheets || []) {
		for (const table of sheet.objects || []) {
			for (const key of table.columnLayout?.restricted || []) {
				const column = [...(table.source === state.source ? state.availableColumns : []), ...(table.calculatedColumns || [])].find((each) => each.key === key);
				labels.add(column?.label || column?.name || plainColumnName(key));
			}
		}
	}
	return [...labels];
}

// askingShare is the list of names the person was asked about: the same list
// saved again is shared, and any other is looked at afresh.
let askingShare = "";
function askShare(names) {
	askingShare = names;
	elements.serverShareConfirm.textContent = names ? "Share anyway" : "Save";
}

// showShareDialog lists who the bound workbook is shared with, for the owner
// to change.
async function showShareDialog() {
	elements.fileMenu.open = false;
	if (!binding || viewing()) return;
	elements.serverShareNames.value = "";
	askShare("");
	elements.serverShareRestricted.textContent = describeRestrictions(restrictedLabels(), { logged: hosted().audit });
	setUnavailable(elements.serverShareConfirm, "Saving the sharing…");
	setStatus(elements.serverShareStatus, "Loading…");
	elements.serverShareDialog.showModal();
	try {
		const people = await client.shares(binding.id);
		elements.serverShareNames.value = people.join("\n");
		setStatus(elements.serverShareStatus, describeShares(people));
		setUnavailable(elements.serverShareConfirm, "");
		elements.serverShareNames.focus();
	} catch (error) {
		setStatus(elements.serverShareStatus, error.message, true);
	}
}

async function saveShares(event) {
	event.preventDefault();
	if (!binding) return;
	setUnavailable(elements.serverShareConfirm, "Saving the sharing…");
	setStatus(elements.serverShareStatus, "Saving…");
	try {
		const names = parsePeople(elements.serverShareNames.value);
		const { people, unknown } = await client.setShares(binding.id, names, { ask: askingShare !== names.join("\n") });
		setUnavailable(elements.serverShareConfirm, "");
		if (unknown) {
			askShare(names.join("\n"));
			setStatus(elements.serverShareStatus, describeUnknown(unknown), true);
			elements.serverShareNames.focus();
			return;
		}
		elements.serverShareDialog.close();
		actions.showToast(describeShares(people));
	} catch (error) {
		setStatus(elements.serverShareStatus, error.message, true);
		setUnavailable(elements.serverShareConfirm, "");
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
	elements.serverShareNames.addEventListener("input", () => {
		if (!askingShare) return;
		askShare("");
		setStatus(elements.serverShareStatus, "");
	});
	elements.serverTrashToggle.addEventListener("click", toggleTrash);
	elements.serverHistoryButton.addEventListener("click", showHistoryDialog);
	elements.serverHistoryCancel.addEventListener("click", () => elements.serverHistoryDialog.close());
	elements.serverVersionRestore.addEventListener("click", restoreSelected);
	elements.serverVersionCopy.addEventListener("click", copySelected);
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
