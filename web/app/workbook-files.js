// Save and open workbook files. In the desktop window the dialogs are native
// (window.go.main.DesktopFiles); in a browser, saving downloads a file and
// opening uses a file picker. Opening replaces the workbook in this window: the
// new workbook is stored where the app loads it from and the page reloads, which
// is also what clears every cache and in-flight request from the old one.
import { workbookFromFileText, serializeWorkbook, workbookStore } from "./globals.js";
import { workbookWritten } from "./workbook-persistence.js";
import { elements } from "./elements.js";
import { state, workbookStorageKey } from "./state.js";
import { actions } from "./actions.js";
import { workbookFileName } from "./file-names.js";
import { flushAutosave, noteBoundFile, registerAutosave, workbookFileText } from "./workbook-autosave.js";

const maximumFileBytes = 20 * 1024 * 1024;

const nativeFiles = () => window.go?.main?.DesktopFiles || null;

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

// adoptWorkbookText replaces the open workbook with a file's, after the person
// agrees. The old workbook is kept under a second storage key in case it is needed.
export async function adoptWorkbookText(name, text, { bindOpened = false } = {}) {
	let workbook;
	try {
		workbook = workbookFromFileText(text);
	} catch (error) {
		actions.showToast(error.message);
		return false;
	}
	if (!window.confirm(`Open ${name || "this workbook"}? It replaces the workbook in this window, so save the current one first if you need it.`)) return false;
	try {
		await workbookWritten();
		const previous = await workbookStore.getItem(workbookStorageKey);
		if (previous) await workbookStore.setItem(`${workbookStorageKey}:before-open`, previous);
		await workbookStore.setItem(workbookStorageKey, JSON.stringify(serializeWorkbook(workbook)));
	} catch {
		actions.showToast("This workbook could not be stored in the browser");
		return false;
	}
	// A file opened in the desktop window becomes the one the window autosaves to.
	if (bindOpened) {
		try {
			await nativeFiles().BindOpenedWorkbook();
		} catch (error) {
			actions.showToast(String(error?.message || error || "The file could not be opened"));
			return false;
		}
	}
	await flushAutosave();
	location.reload();
	return true;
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

export function registerWorkbookFileEvents() {
	registerAutosave((name, text) => adoptWorkbookText(name, text, { bindOpened: true }), () => saveWorkbookFile({ chooseFile: true }), workbookWritten);
	elements.saveWorkbook.addEventListener("click", () => saveWorkbookFile());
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
