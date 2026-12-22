// The question before an action that reads a very large table, once per table
// per session. Callers ask only when there is a question, so the common case
// (a table that is not large) stays synchronous.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { scanConfirmation } from "./scan-rules.js";
import { actions } from "./actions.js";

// largeScanQuestion is the question to put to the person, or null.
export function largeScanQuestion(what) {
	state.scanApproved ||= new Set();
	const rows = state.exactCount ?? state.page?.approximateRows;
	const dialog = elements.scanDialog;
	if (!dialog?.showModal) return null;
	return scanConfirmation({ rows, what, approved: state.scanApproved.has(state.source) });
}

// askLargeScan shows the question and resolves true when the action may go ahead.
export async function askLargeScan(question) {
	const dialog = elements.scanDialog;
	elements.scanDialogTitle.textContent = question.title;
	elements.scanDialogText.textContent = question.text;
	elements.scanDialogConfirm.textContent = question.confirm;
	const answer = await new Promise((resolve) => {
		const onClose = () => { dialog.removeEventListener("close", onClose); resolve(dialog.returnValue === "confirm"); };
		dialog.returnValue = "";
		dialog.addEventListener("close", onClose);
		dialog.showModal();
		elements.scanDialogConfirm.focus();
	});
	if (answer) {
		state.scanApproved.add(state.source);
		// Colors that rank the whole table, and whole-column formulas, can now ask for it.
		state.formulaValueCache?.clear();
		actions.renderVirtualRows?.(true);
	}
	return answer;
}
