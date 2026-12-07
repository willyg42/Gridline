// Save and open workbook files. In the desktop window the dialogs are native
// (window.go.desktop.DesktopFiles); in a browser, saving downloads a file and
// opening uses a file picker. Opening replaces the workbook in this window: the
// new workbook is stored where the app loads it from and the page reloads, which
// is also what clears every cache and in-flight request from the old one.
import { workbookFromFileText, normalizeWorkbook, serializeWorkbook, workbookStore } from "./globals.js";
import { registerFileMenu } from "./file-menu.js";
import { workbookWritten } from "./workbook-persistence.js";
import { elements } from "./elements.js";
import { state, workbookStorageKey } from "./state.js";
import { actions } from "./actions.js";
import { activeConnectedTable } from "./workbook-access.js";
import { workbookFileName } from "./file-names.js";
import { flushAutosave, noteBoundFile, registerAutosave, workbookFileText } from "./workbook-autosave.js";

const maximumFileBytes = 20 * 1024 * 1024;

const nativeFiles = () => window.go?.desktop?.DesktopFiles || null;

// saveWorkbookFile saves to the file this desktop window is bound to without
// asking again; otherwise (or with chooseFile) it asks where to save, and the
// window then autosaves to that file.
export async function saveWorkbookFile({ chooseFile = false } = {}) {
	actions.persistWorkbook();
	const text = workbookFileText();
	const name = workbookFileName(state.worksheets[0]?.name);
	const native = nativeFiles();
	try {
		if (native) {
			if (!chooseFile) {
				const written = await native.AutosaveWorkbook(text);
				if (written) {
					actions.showToast(`Saved ${written.split(/[\\/]/).pop()}`);
					return;
				}
			}
			const path = await native.SaveWorkbook(name, text);
			if (path) {
				const savedName = path.split(/[\\/]/).pop();
				noteBoundFile(savedName);
				actions.showToast(`Saved ${savedName}`);
			}
			return;
		}
		const link = document.createElement("a");
		link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
		link.download = name;
		link.click();
		URL.revokeObjectURL(link.href);
		actions.showToast(`Saved ${name}`);
	} catch (error) {
		actions.showToast(String(error?.message || error || "The workbook could not be saved"));
	}
}

// replaceWorkbook stores workbook as this window's workbook and reloads. The old
// workbook is kept under a second storage key in case it is needed. rebind, if
// given, moves the desktop window to its new file (or to none).
async function replaceWorkbook(workbook, rebind) {
	try {
		await workbookWritten();
		const previous = await workbookStore.getItem(workbookStorageKey);
		if (previous) await workbookStore.setItem(`${workbookStorageKey}:before-open`, previous);
		await workbookStore.setItem(workbookStorageKey, JSON.stringify(serializeWorkbook(workbook)));
	} catch {
		actions.showToast("This workbook could not be stored in the browser");
		return false;
	}
	// Pending edits belong to the old file, so write them before the window moves on.
	await flushAutosave();
	if (rebind) {
		try {
			await rebind();
		} catch (error) {
			actions.showToast(String(error?.message || error || "The file could not be opened"));
			return false;
		}
	}
	location.reload();
	return true;
}

// adoptWorkbookText replaces the open workbook with a file's, after the person
// agrees. A file opened in the desktop window becomes the one it autosaves to.
export async function adoptWorkbookText(name, text, { bindOpened = false, ask = true } = {}) {
	let workbook;
	try {
		workbook = workbookFromFileText(text);
	} catch (error) {
		actions.showToast(error.message);
		return false;
	}
	if (ask && !window.confirm(`Open ${name || "this workbook"}? It replaces the workbook in this window, so save the current one first if you need it.`)) return false;
	return replaceWorkbook(workbook, bindOpened ? () => nativeFiles().BindOpenedWorkbook() : null);
}

// newWorkbook replaces the open workbook with an empty one, after the person
// agrees. The desktop window stops autosaving until the new one is saved.
export async function newWorkbook() {
	if (!window.confirm("Start a new workbook? It replaces the workbook in this window, so save the current one first if you need it.")) return false;
	const native = nativeFiles();
	return replaceWorkbook(normalizeWorkbook(null), native ? async () => {
		await native.StartNewWorkbook();
		noteBoundFile("");
	} : null);
}

export async function openWorkbookFile() {
	const native = nativeFiles();
	if (!native) {
		elements.openWorkbookInput.click();
		return;
	}
	try {
		const opened = await native.OpenWorkbook();
		if (opened?.content) await adoptWorkbookText(opened.name, opened.content, { bindOpened: true });
	} catch (error) {
		actions.showToast(String(error?.message || error || "The file could not be opened"));
	}
}

async function adoptFile(file) {
	if (!file) return;
	if (file.size > maximumFileBytes) {
		actions.showToast("That file is too large to be a workbook");
		return;
	}
	adoptWorkbookText(file.name, await file.text());
}

// workbookIsBlank: one worksheet and no table chosen, so nothing is lost by
// replacing it.
export function workbookIsBlank() {
	return state.worksheets.length <= 1 && !activeConnectedTable()?.source;
}

export function registerWorkbookFileEvents() {
	const saveAs = () => saveWorkbookFile({ chooseFile: true });
	registerAutosave((name, text, { ask = true } = {}) => adoptWorkbookText(name, text, { bindOpened: true, ask }), workbookWritten, workbookIsBlank);
	registerFileMenu({ open: openWorkbookFile, save: () => saveWorkbookFile(), saveAs });
	elements.newWorkbook.addEventListener("click", newWorkbook);
	elements.saveWorkbook.addEventListener("click", () => saveWorkbookFile());
	elements.saveAsWorkbook.addEventListener("click", saveAs);
	elements.openWorkbook.addEventListener("click", openWorkbookFile);
	elements.openWorkbookInput.addEventListener("change", async () => {
		const [file] = elements.openWorkbookInput.files;
		elements.openWorkbookInput.value = "";
		await adoptFile(file);
	});
	// Dropping a workbook file anywhere on the window opens it.
	document.addEventListener("dragover", (event) => {
		if ([...(event.dataTransfer?.types || [])].includes("Files")) event.preventDefault();
	});
	document.addEventListener("drop", async (event) => {
		const file = [...(event.dataTransfer?.files || [])].find((candidate) => /\.(gridline|json)$/i.test(candidate.name));
		if (!file) return;
		event.preventDefault();
		await adoptFile(file);
	});
}
