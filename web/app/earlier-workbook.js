// Before browser copies were kept apart by person (browser-scope.js), a hosted
// server's browser kept one workbook for everybody who used it. Gridline cannot
// tell whose that one is, so it is never opened by itself: the person signed in
// is asked, without being shown anything of it, and it stays where it is for
// somebody else to claim unless they say it is theirs.
import { browserScope, normalizeWorkbook, sharedWorkbookStore } from "./globals.js";
import { elements } from "./elements.js";
import { nextClose } from "./dialog-close.js";
import { workbookStorageKey } from "./state.js";
import { confirmReplace, replaceWorkbook } from "./workbook-files.js";
import { readServerBinding, serverBindingKey } from "./server-workbook-client.js";

const answerKey = "gridline:earlier-workbook";

// holdsWork says a kept workbook has a table or a typed cell, so a blank one
// is not asked about.
export function holdsWork(kept) {
	return (kept?.worksheets || []).some((sheet) => Object.keys(sheet?.cells || {}).length > 0
		|| (sheet?.objects || []).some((object) => object?.source || Object.keys(object?.cells || {}).length > 0));
}

async function forget() {
	await sharedWorkbookStore.removeItem(workbookStorageKey);
	browserScope.shared?.removeItem(serverBindingKey(workbookStorageKey));
}

function ask() {
	const dialog = elements.earlierWorkbookDialog;
	return new Promise((resolve) => {
		let answer = "";
		const mine = () => { answer = "mine"; dialog.close(); };
		const not = () => { answer = "not"; dialog.close(); };
		elements.earlierWorkbookOpen.addEventListener("click", mine);
		elements.earlierWorkbookLeave.addEventListener("click", not);
		nextClose(dialog).then(() => {
			elements.earlierWorkbookOpen.removeEventListener("click", mine);
			elements.earlierWorkbookLeave.removeEventListener("click", not);
			resolve(answer);
		});
		dialog.showModal();
	});
}

// offerEarlierWorkbook runs as the page starts. Escape decides nothing, so it
// asks again on the next visit.
export async function offerEarlierWorkbook(storage = globalThis.localStorage) {
	if (!sharedWorkbookStore) return;
	const answered = storage.getItem(answerKey);
	if (answered === "not") return;
	// Opened on the last visit, and stored as this person's since.
	if (answered === "mine") {
		await forget();
		storage.removeItem(answerKey);
		return;
	}
	let kept = null;
	try { kept = JSON.parse((await sharedWorkbookStore.getItem(workbookStorageKey)) || "null"); } catch { return; }
	if (!holdsWork(kept)) return;
	const answer = await ask();
	if (answer === "not") storage.setItem(answerKey, "not");
	if (answer !== "mine" || !(await confirmReplace("opening the earlier workbook"))) return;
	const server = readServerBinding(browserScope.shared, serverBindingKey(workbookStorageKey));
	// Said before the page reloads into it: the next visit removes the old copy.
	storage.setItem(answerKey, "mine");
	if (!(await replaceWorkbook(normalizeWorkbook(kept), null, { server }))) storage.removeItem(answerKey);
}
