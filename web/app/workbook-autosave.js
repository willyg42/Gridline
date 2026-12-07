// Desktop file integration beyond save and open: autosave to the workbook file
// the window is bound to, the recent-files list, and "Show in folder". All of it
// needs the native bridge (window.go.main.DesktopFiles); in a browser the
// controls stay hidden and the workbook is kept in browser storage as before.
import { workbookToFileText, WORKBOOK_VERSION } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";

export const autosaveDelayMilliseconds = 2000;

const nativeFiles = () => window.go?.main?.DesktopFiles || null;

export function workbookFileText() {
	return workbookToFileText({ version: WORKBOOK_VERSION, activeWorksheetId: state.activeWorksheetId, worksheets: state.worksheets });
}

let timer = null;
let failedMessage = "";
let boundName = "";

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
	const saveCopy = document.createElement("button");
	saveCopy.type = "button";
	saveCopy.className = "recent-item recent-save-as";
	saveCopy.textContent = "Save as…";
	saveCopy.addEventListener("click", () => {
		if (elements.recentMenu) elements.recentMenu.open = false;
		saveAs?.();
	});
	for (const entry of entries) {
		const item = document.createElement("button");
		item.type = "button";
		item.className = "recent-item";
		item.title = entry.path;
		item.textContent = entry.name;
		item.addEventListener("click", () => {
			if (elements.recentMenu) elements.recentMenu.open = false;
			openRecentWorkbook(entry.path);
		});
		elements.recentList.append(item);
	}
	elements.recentList.append(saveCopy);
}

let adoptOpened = null;
let saveAs = null;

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

// registerAutosave wires the controls. adopt(name, text) must resolve to true
// once the person agreed to replace the workbook; stored() resolves once the
// browser copy of the workbook is written.
export async function registerAutosave(adopt, chooseFile, stored) {
	const native = nativeFiles();
	if (!native) return;
	adoptOpened = adopt;
	saveAs = chooseFile;
	if (elements.fileTools) elements.fileTools.hidden = false;
	try {
		noteBoundFile((await native.CurrentWorkbook())?.name);
	} catch {
		noteBoundFile("");
	}
	elements.recentMenu?.addEventListener("toggle", () => { if (elements.recentMenu.open) refreshRecent(); });
	document.addEventListener("click", (event) => {
		if (elements.recentMenu?.open && !elements.recentMenu.contains(event.target)) elements.recentMenu.open = false;
	});
	elements.showInFolder?.addEventListener("click", () => native.ShowWorkbookInFolder().catch((error) => window.alert(String(error?.message || error))));
	window.addEventListener("beforeunload", () => { flushAutosave(); });
	// The desktop window holds its first close request and sends this event, so
	// the last edits reach the file before it closes.
	window.runtime?.EventsOn?.("gridline:before-close", () => finishBeforeClose(stored, native));
}
