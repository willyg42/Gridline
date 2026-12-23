// The question before an action that reads a very large table. Agreeing covers
// that kind of read of that table for the session; "Don't ask again" covers every
// kind. Callers ask only when there is a question, so the common case (a table
// that is not large) stays synchronous.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { scanApprovalKey, scanApprovedFor, scanConfirmation } from "./scan-rules.js";
import { actions } from "./actions.js";

// largeScanQuestion is the question to put to the person, or null.
export function largeScanQuestion(what) {
	state.scanApproved ||= new Set();
	const rows = state.exactCount ?? state.page?.approximateRows;
	const dialog = elements.scanDialog;
	if (!dialog?.showModal) return null;
	const info = state.sourceInfo?.source === state.source ? state.sourceInfo.info : null;
	const warehouse = (state.pivotResult?.leaf || state.page)?.warehouse || "";
	return scanConfirmation({ rows, what, approved: scanApprovedFor(state.scanApproved, state.source, what), warehouse, info });
}

// askLargeScan shows the question and resolves true when the action may go ahead.
export async function askLargeScan(question) {
	const dialog = elements.scanDialog;
	elements.scanDialogTitle.textContent = question.title;
	elements.scanDialogText.textContent = question.text;
	elements.scanDialogConfirm.textContent = question.confirm;
	if (elements.scanDialogAll) elements.scanDialogAll.checked = false;
	const answer = await new Promise((resolve) => {
		const onClose = () => { dialog.removeEventListener("close", onClose); resolve(dialog.returnValue === "confirm"); };
		dialog.returnValue = "";
		dialog.addEventListener("close", onClose);
		dialog.showModal();
		elements.scanDialogConfirm.focus();
	});
	if (answer) {
		state.scanApproved.add(scanApprovalKey(state.source, question.what, Boolean(elements.scanDialogAll?.checked)));
		// Colors that rank the whole table, and whole-column formulas, can now ask for it.
		state.formulaValueCache?.clear();
		actions.renderVirtualRows?.(true);
	}
	return answer;
}
