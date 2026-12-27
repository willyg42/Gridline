// Save and open workbook files. In the desktop window the dialogs are native
// (window.go.desktop.DesktopFiles); in a browser, saving downloads a file and
// opening uses a file picker. Opening replaces the workbook in this window: the
// new workbook is stored where the app loads it from and the page reloads, which
// is also what clears every cache and in-flight request from the old one.
import { workbookFromFileText, normalizeWorkbook, serializeWorkbook, workbookStore } from "./globals.js";
import { printFromShortcut } from "./print.js";
import { registerFileMenu } from "./file-menu.js";
import { workbookReplaced, workbookWritten } from "./workbook-persistence.js";
import { elements } from "./elements.js";
import { state, workbookStorageKey } from "./state.js";
import { actions } from "./actions.js";
import { activeConnectedTable } from "./workbook-access.js";
import { workbookFileName } from "./file-names.js";
import { autosaveProblem, flushAutosave, hasUnsavedWork, noteBoundFile, noteWrittenToFile, registerAutosave, saveToServerNow, serverBound, serverReadOnly, workbookFileText, workbookFingerprint } from "./workbook-autosave.js";
import { serverBindingKey, writeServerBinding } from "./server-workbook-client.js";
import { askToSaveChanges } from "./save-changes.js";

const maximumFileBytes = 20 * 1024 * 1024;

const nativeFiles = () => window.go?.desktop?.DesktopFiles || null;

// workbookTitle is what a saved file is named after: the first worksheet's name
// once it has been renamed, otherwise the table it shows, otherwise "Workbook".
export function workbookTitle() {
	const sheetName = state.worksheets[0]?.name;
	if (sheetName && !/^Worksheet \d+( copy( \(\d+\))?)?$/.test(sheetName)) return sheetName;
	return activeConnectedTable()?.name || sheetName;
}

// saveWorkbookFile saves to the file this desktop window is bound to without
// asking again; otherwise (or with chooseFile) it asks where to save, and the
// window then autosaves to that file. It resolves to true once a file is written.
export async function saveWorkbookFile({ chooseFile = false } = {}) {
	actions.persistWorkbook();
	const text = workbookFileText();
	const fingerprint = workbookFingerprint();
	const name = workbookFileName(workbookTitle());
	const native = nativeFiles();
	if (!native && !chooseFile && serverReadOnly()) {
		actions.showToast("This workbook is view only. Use Save as a copy to keep your changes.");
		return false;
	}
	if (!native && !chooseFile && serverBound()) {
		// Bound to a server workbook: save there, and record a version.
		if (await saveToServerNow()) {
			actions.showToast("Saved");
			return true;
		}
		actions.showToast(autosaveProblem() || "The workbook could not be saved");
		return false;
	}
	try {
		if (native) {
			if (!chooseFile) {
				const written = await native.AutosaveWorkbook(text);
				if (written) {
					noteWrittenToFile(fingerprint);
					actions.showToast(`Saved ${written.split(/[\\/]/).pop()}`);
					return true;
				}
			}
			const path = await native.SaveWorkbook(name, text);
			if (!path) return false;
			const savedName = path.split(/[\\/]/).pop();
			noteBoundFile(savedName);
			noteWrittenToFile(fingerprint);
			actions.showToast(`Saved ${savedName}`);
			return true;
		}
		const link = document.createElement("a");
		link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
		link.download = name;
		link.click();
		URL.revokeObjectURL(link.href);
		noteWrittenToFile(fingerprint);
		actions.showToast(`Saved ${name}`);
		return true;
	} catch (error) {
		actions.showToast(String(error?.message || error || "The workbook could not be saved"));
		return false;
	}
}

// confirmReplace asks "Save changes?" before the workbook is replaced by action
// (described as the subject of "replaces them"), but only when work would be
// lost. It resolves to true when the replacement should go ahead.
export async function confirmReplace(action) {
	if (!hasUnsavedWork(workbookIsBlank)) return true;
	const answer = await askToSaveChanges(action);
	if (answer === "save") return saveWorkbookFile();
	return answer === "discard";
}

// replaceWorkbook stores workbook as this window's workbook and reloads. The old
// workbook is kept under a second storage key in case it is needed. rebind, if
// given, moves the desktop window to its new file (or to none). fromFile says
// the workbook was read from a file or the server, so it holds no work beyond
// that copy. server is the server workbook the window is bound to afterwards
// ({id, name, revision}); without it the window is no longer bound to one.
export async function replaceWorkbook(workbook, rebind, { fromFile = false, server = null } = {}) {
	let previous = null;
	try {
		await workbookWritten();
		previous = await workbookStore.getItem(workbookStorageKey);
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
			// The window stays on its workbook and file, so its stored copy must too.
			if (previous) await workbookStore.setItem(workbookStorageKey, previous).catch(() => {});
			actions.showToast(String(error?.message || error || "The file could not be opened"));
			return false;
		}
	}
	if (fromFile) noteWrittenToFile(workbookFingerprint(workbook.worksheets));
	writeServerBinding(localStorage, serverBindingKey(workbookStorageKey), server);
	workbookReplaced();
	location.reload();
	return true;
}

// adoptWorkbookText replaces the open workbook with a file's, asking first if
// work would be lost. A file opened in the desktop window becomes the one it
// autosaves to.
export async function adoptWorkbookText(name, text, { bindOpened = false } = {}) {
	let workbook;
	try {
		workbook = workbookFromFileText(text);
	} catch (error) {
		actions.showToast(error.message);
		return false;
	}
	if (!(await confirmReplace(`opening ${name || "this workbook"}`))) return false;
	return replaceWorkbook(workbook, bindOpened ? () => nativeFiles().BindOpenedWorkbook() : null, { fromFile: true });
}

// newWorkbook replaces the open workbook with an empty one, asking first if work
// would be lost. The desktop window stops autosaving until the new one is saved.
export async function newWorkbook() {
	if (!(await confirmReplace("the new workbook"))) return false;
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
	registerAutosave((name, text) => adoptWorkbookText(name, text, { bindOpened: true }), workbookWritten);
	registerFileMenu({ open: openWorkbookFile, save: () => saveWorkbookFile(), saveAs, print: printFromShortcut });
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
