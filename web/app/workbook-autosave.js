// Desktop file integration beyond save and open: autosave to the workbook file
// the window is bound to, the recent-files list, and "Show in folder". All of it
// needs the native bridge (window.go.desktop.DesktopFiles); in a browser the
// controls stay hidden and the workbook is kept in browser storage as before.
import { workbookToFileText, WORKBOOK_VERSION } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";

export const autosaveDelayMilliseconds = 2000;

const nativeFiles = () => window.go?.desktop?.DesktopFiles || null;

export function workbookFileText() {
	return workbookToFileText({ version: WORKBOOK_VERSION, activeWorksheetId: state.activeWorksheetId, worksheets: state.worksheets });
}

let timer = null;
let failedMessage = "";
let boundName = "";

// describeSaved is the label beside the title: where the workbook is kept.
// In the desktop window, once a file is chosen the autosave status says it instead.
export function describeSaved({ desktop, fileName, storeFailed }) {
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

export function describeAutosave({ name, failed }) {
	if (!name) return "";
	if (failed) return `Could not save ${name}`;
	return `Autosaving to ${name}`;
}

function renderStatus() {
	const status = elements.autosaveState;
	if (!status) return;
	const text = describeAutosave({ name: boundName, failed: Boolean(failedMessage) });
	status.textContent = text;
	status.title = failedMessage || "";
	status.hidden = !text;
	status.classList.toggle("failed", Boolean(failedMessage));
	if (elements.showInFolder) elements.showInFolder.hidden = !boundName;
	renderSaved();
}

function renderSaved() {
	const label = elements.savedState;
	if (!label) return;
	const saved = describeSaved({ desktop: Boolean(nativeFiles()), fileName: boundName, storeFailed });
	label.hidden = !saved.text;
	label.title = saved.title;
	label.classList.toggle("unsaved", saved.tone === "unsaved");
	label.classList.toggle("failed", saved.tone === "failed");
	if (elements.savedStateText) elements.savedStateText.textContent = saved.text;
}

async function writeNow() {
	timer = null;
	const native = nativeFiles();
	if (!native || !boundName) return;
	try {
		await native.AutosaveWorkbook(workbookFileText());
		failedMessage = "";
	} catch (error) {
		failedMessage = String(error?.message || error || "The file could not be saved");
	}
	renderStatus();
}

// scheduleAutosave is called after every workbook change. It is a no-op until
// the window is bound to a file, and it coalesces bursts of edits into one write.
export function scheduleAutosave() {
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
		window.alert(String(error?.message || error || "The file could not be opened"));
	}
}

// finishBeforeClose writes any pending change, waits for the browser copy too
// (stored), and then lets the window close. Whatever fails, the window closes.
export async function finishBeforeClose(stored, native = nativeFiles()) {
	try {
		await flushAutosave();
		await stored?.();
	} finally {
		await native?.ReadyToClose?.();
	}
}

// openRequestedWorkbook opens a workbook file the system handed to the window
// (a double-clicked file), if there is one. The person is asked first only when
// the current workbook could be lost: it is not saved to a file and not empty.
export async function openRequestedWorkbook(native = nativeFiles(), { blank = () => false } = {}) {
	if (!native?.TakeRequestedWorkbook || !adoptOpened) return false;
	try {
		const opened = await native.TakeRequestedWorkbook();
		if (!opened?.content) return false;
		return await adoptOpened(opened.name, opened.content, { ask: !boundName && !blank() });
	} catch (error) {
		window.alert(String(error?.message || error || "The file could not be opened"));
		return false;
	}
}

// registerAutosave wires the controls. adopt(name, text, { ask }) must resolve
// to true once the workbook was replaced (asking first unless ask is false);
// stored() resolves once the browser copy of the workbook is written; blank()
// says whether the workbook has nothing in it worth keeping.
export async function registerAutosave(adopt, stored, blank = () => false) {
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
	elements.showInFolder?.addEventListener("click", () => native.ShowWorkbookInFolder().catch((error) => window.alert(String(error?.message || error))));
	window.addEventListener("beforeunload", () => { flushAutosave(); });
	// The desktop window holds its first close request and sends this event, so
	// the last edits reach the file before it closes.
	window.runtime?.EventsOn?.("gridline:before-close", () => finishBeforeClose(stored, native));
	// A double-clicked workbook arrives at launch, or later from a second launch.
	window.runtime?.EventsOn?.("gridline:open-requested", () => openRequestedWorkbook(native, { blank }));
	await openRequestedWorkbook(native, { blank });
}
