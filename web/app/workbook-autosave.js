// Autosave to where the window is bound: a workbook file in the desktop window,
// or a workbook on the server (server-workbooks.js sets that target). Also the
// desktop recent-files list and "Show in folder", which need the native bridge
// (window.go.desktop.DesktopFiles). Unbound, the workbook is kept in browser
// storage only.
import { serializeWorkbook, workbookToFileText, WORKBOOK_VERSION } from "./globals.js";
import { elements } from "./elements.js";
import { showToast } from "./toast.js";
import { state, workbookStorageKey } from "./state.js";

export const autosaveDelayMilliseconds = 2000;

const nativeFiles = () => window.go?.desktop?.DesktopFiles || null;

export function workbookFileText() {
	return workbookToFileText({ version: WORKBOOK_VERSION, activeWorksheetId: state.activeWorksheetId, worksheets: state.worksheets });
}

// The largest workbook a file (opened again later) and the server take.
export const maximumFileBytes = 20 * 1024 * 1024;
const maximumServerBytes = 8 * 1024 * 1024;

// workbookRoom is how large the workbook is where it is saved, and how large
// it may be there.
export function workbookRoom() {
	const text = workbookFileText();
	// The server keeps it without the file's line breaks and indents.
	const kept = serverTarget ? JSON.stringify(JSON.parse(text)) : text;
	return { bytes: new Blob([kept]).size, limit: serverTarget ? maximumServerBytes : maximumFileBytes, server: Boolean(serverTarget) };
}

let timer = null;
let failedMessage = "";
let boundName = "";
// serverTarget is the server workbook this window autosaves to, or null:
// { name, conflict, readOnly, write(text, kind) }. write resolves once saved
// and throws when the save failed; on a conflict the target is replaced by one
// with conflict set, and autosave stops until the person chooses what to do.
// A read-only target (a workbook shared with this person) is never saved.
let serverTarget = null;

// The fingerprint of the workbook as last written to a file is kept beside the
// browser copy, so after a restart the window still knows whether the stored
// workbook holds work that is in no file. Left out: the active worksheet
// (switching tabs is not a change worth saving) and what the last refresh
// recorded, which changes every time a table loads.
const inFileKey = `${workbookStorageKey}:in-file`;
const refreshRecords = new Set(["lastRefreshedAt", "lastQueryId", "lastElapsedMS"]);

export function workbookFingerprint(worksheets = state.worksheets) {
	const serialized = serializeWorkbook({ version: WORKBOOK_VERSION, activeWorksheetId: "", worksheets }).worksheets;
	const text = JSON.stringify(serialized, (key, value) => (refreshRecords.has(key) ? undefined : value));
	let hash = 0x811c9dc5;
	for (let index = 0; index < text.length; index += 1) {
		hash ^= text.charCodeAt(index);
		hash = Math.imul(hash, 0x01000193);
	}
	return `${text.length}:${(hash >>> 0).toString(16)}`;
}

// noteWrittenToFile records that a workbook with this fingerprint is in a file.
export function noteWrittenToFile(fingerprint = workbookFingerprint()) {
	try {
		localStorage.setItem(inFileKey, fingerprint);
	} catch {
		// Without storage the next replacement simply asks.
	}
}

// hasUnsavedWork reports whether replacing the workbook could lose work: it is
// not autosaving to a file, has something in it (blank() is false), and differs
// from what was last written to a file.
export function hasUnsavedWork(blank = () => false) {
	if (boundName && nativeFiles()) return false;
	// Pending changes reach the server before the workbook is replaced, and a
	// view-only workbook's changes are never kept.
	if (serverTarget && (!serverTarget.conflict || serverTarget.readOnly)) return false;
	if (blank()) return false;
	return !matchesLastSave();
}

// matchesLastSave reports whether the workbook is exactly what was last written
// to a file or the server.
export function matchesLastSave() {
	try {
		return localStorage.getItem(inFileKey) === workbookFingerprint();
	} catch {
		return false;
	}
}

// describeSaved is the label beside the title: where the workbook is kept.
// In the desktop window, once a file is chosen the autosave status says it instead.
export function describeSaved({ desktop, fileName, storeFailed, server = false }) {
	if (server) return { text: "", tone: "", title: "" };
	if (storeFailed) return { text: "Not saved", tone: "failed", title: "This workbook could not be stored. Use File › Save to keep a copy as a file." };
	if (desktop && fileName) return { text: "", tone: "", title: "" };
	if (desktop) return { text: "Not saved to a file", tone: "unsaved", title: "Kept in this window until you use File › Save to choose a file." };
	return { text: "Saved in this browser", tone: "", title: "Kept in this browser on this computer. Use File › Save to keep a copy as a file." };
}

let storeFailed = false;

// noteBrowserStore records whether the last write to browser storage worked.
export function noteBrowserStore(ok) {
	storeFailed = !ok;
	renderStatus();
}

export function describeAutosave({ name, failed, conflict = false, readOnly = false }) {
	if (!name) return "";
	if (readOnly) return `View only: ${name}`;
	if (conflict) return `Not saved: ${name} changed elsewhere`;
	if (failed) return `Could not save ${name}`;
	return `Autosaving to ${name}`;
}

function renderStatus() {
	const status = elements.autosaveState;
	if (!status) return;
	const name = serverTarget?.name || boundName;
	const text = describeAutosave({ name, failed: Boolean(failedMessage), conflict: Boolean(serverTarget?.conflict), readOnly: Boolean(serverTarget?.readOnly) });
	status.textContent = text;
	status.title = failedMessage || (serverTarget?.readOnly ? "Shared with you. Your changes here are not saved." : serverTarget ? "Kept on the server. Changes are saved as you work." : "");
	status.hidden = !text;
	status.classList.toggle("failed", Boolean(failedMessage));
	if (elements.showInFolder) elements.showInFolder.hidden = !boundName;
	renderSaved();
}

function renderSaved() {
	const label = elements.savedState;
	if (!label) return;
	const saved = describeSaved({ desktop: Boolean(nativeFiles()), fileName: boundName, storeFailed, server: Boolean(serverTarget) });
	label.hidden = !saved.text;
	label.title = saved.title;
	label.classList.toggle("unsaved", saved.tone === "unsaved");
	label.classList.toggle("failed", saved.tone === "failed");
	if (elements.savedStateText) elements.savedStateText.textContent = saved.text;
}

async function writeNow(kind = "autosave") {
	timer = null;
	if (serverTarget) return writeToServer(kind);
	const native = nativeFiles();
	if (!native || !boundName) return;
	try {
		const fingerprint = workbookFingerprint();
		await native.AutosaveWorkbook(workbookFileText());
		noteWrittenToFile(fingerprint);
		failedMessage = "";
	} catch (error) {
		failedMessage = String(error?.message || error || "The file could not be saved");
	}
	renderStatus();
}

async function writeToServer(kind) {
	if (serverTarget.conflict || serverTarget.readOnly) return false;
	// Loading a table records when it was refreshed, which is not a change worth
	// a new revision: another window would see it as a conflicting save.
	if (kind === "autosave" && matchesLastSave()) return true;
	try {
		const fingerprint = workbookFingerprint();
		await serverTarget.write(workbookFileText(), kind);
		noteWrittenToFile(fingerprint);
		failedMessage = "";
	} catch (error) {
		failedMessage = String(error?.message || error || "The workbook could not be saved");
	}
	renderStatus();
	return !failedMessage;
}

// saveToServerNow saves the bound server workbook at once and records a
// version in its history (File › Save). It resolves to true once saved.
export function saveToServerNow() {
	if (!serverTarget) return Promise.resolve(false);
	clearTimeout(timer);
	return writeNow("save");
}

// autosaveProblem is why the last save failed, or "".
export function autosaveProblem() {
	return failedMessage;
}

// noteServerTarget binds the window to a server workbook (see serverTarget), or
// unbinds it with null.
export function noteServerTarget(target) {
	serverTarget = target || null;
	if (!serverTarget || serverTarget.conflict || serverTarget.readOnly) {
		clearTimeout(timer);
		timer = null;
	}
	failedMessage = "";
	renderStatus();
}

export function serverBound() {
	return Boolean(serverTarget);
}

// serverReadOnly reports whether the window shows a workbook shared with this
// person, which they cannot save.
export function serverReadOnly() {
	return Boolean(serverTarget?.readOnly);
}

// scheduleAutosave is called after every workbook change. It is a no-op until
// the window is bound to a file or a server workbook, and it coalesces bursts
// of edits into one write.
export function scheduleAutosave() {
	if (serverTarget) {
		if (serverTarget.conflict || serverTarget.readOnly) return;
		clearTimeout(timer);
		timer = setTimeout(writeNow, autosaveDelayMilliseconds);
		return;
	}
	if (!boundName || !nativeFiles()) return;
	clearTimeout(timer);
	timer = setTimeout(writeNow, autosaveDelayMilliseconds);
}

// flushAutosave writes any pending change at once, for when the window is closing.
export function flushAutosave() {
	if (timer === null) return Promise.resolve();
	clearTimeout(timer);
	return writeNow();
}

export function noteBoundFile(name) {
	boundName = name || "";
	// Without a file, a pending write has nowhere to go.
	if (!boundName) {
		clearTimeout(timer);
		timer = null;
	}
	failedMessage = "";
	renderStatus();
}

async function refreshRecent() {
	const native = nativeFiles();
	if (!native || !elements.recentList) return;
	const entries = (await native.RecentWorkbooks()) || [];
	elements.recentList.replaceChildren();
	if (!entries.length) {
		const empty = document.createElement("div");
		empty.className = "recent-empty";
		empty.textContent = "No recent workbooks";
		elements.recentList.append(empty);
	}
	for (const entry of entries) {
		const item = document.createElement("button");
		item.type = "button";
		item.className = "menu-item recent-item";
		item.setAttribute("role", "menuitem");
		item.title = entry.path;
		item.textContent = entry.name;
		item.addEventListener("click", () => openRecentWorkbook(entry.path));
		elements.recentList.append(item);
	}
}

let adoptOpened = null;

async function openRecentWorkbook(path) {
	try {
		const opened = await nativeFiles().OpenRecentWorkbook(path);
		if (opened?.content) await adoptOpened(opened.name, opened.content);
	} catch (error) {
		showToast(String(error?.message || error || "The file could not be opened"));
	}
}

// finishBeforeClose writes any pending change, waits for the browser copy too
// (stored), and then lets the window close. Whatever fails, the window closes.
export async function finishBeforeClose(stored, native = nativeFiles()) {
	try {
		await flushAutosave();
		// A bound window's file now holds the workbook, edited or not.
		if (boundName && !failedMessage) noteWrittenToFile();
		await stored?.();
	} finally {
		await native?.ReadyToClose?.();
	}
}

// openRequestedWorkbook opens a workbook file the system handed to the window
// (a double-clicked file), if there is one. As with every replacement, the
// person is asked first only when work would be lost (see hasUnsavedWork).
export async function openRequestedWorkbook(native = nativeFiles()) {
	if (!native?.TakeRequestedWorkbook || !adoptOpened) return false;
	try {
		const opened = await native.TakeRequestedWorkbook();
		if (!opened?.content) return false;
		return await adoptOpened(opened.name, opened.content);
	} catch (error) {
		showToast(String(error?.message || error || "The file could not be opened"));
		return false;
	}
}

// registerAutosave wires the controls. adopt(name, text) must resolve to true
// once the workbook was replaced (asking first if work would be lost);
// stored() resolves once the browser copy of the workbook is written.
export async function registerAutosave(adopt, stored) {
	const native = nativeFiles();
	renderSaved();
	if (!native) return;
	adoptOpened = adopt;
	if (elements.recentSection) elements.recentSection.hidden = false;
	try {
		noteBoundFile((await native.CurrentWorkbook())?.name);
	} catch {
		noteBoundFile("");
	}
	elements.fileMenu?.addEventListener("toggle", () => { if (elements.fileMenu.open) refreshRecent(); });
	elements.showInFolder?.addEventListener("click", () => native.ShowWorkbookInFolder().catch((error) => showToast(String(error?.message || error))));
	window.addEventListener("beforeunload", () => { flushAutosave(); });
	// The desktop window holds its first close request and sends this event, so
	// the last edits reach the file before it closes.
	window.runtime?.EventsOn?.("gridline:before-close", () => finishBeforeClose(stored, native));
	// A double-clicked workbook arrives at launch, or later from a second launch.
	window.runtime?.EventsOn?.("gridline:open-requested", () => openRequestedWorkbook(native));
	await openRequestedWorkbook(native);
}
