// The "Save changes?" question asked before the workbook in this window is
// replaced while it holds work that is not in any file. It resolves to "save",
// "discard" or "cancel"; Escape and closing the dialog count as cancel.
import { elements } from "./elements.js";
import { nextClose } from "./dialog-close.js";

export function askToSaveChanges(action) {
	const dialog = elements.saveChangesDialog;
	elements.saveChangesMessage.textContent = `Your changes are not saved to a file. If you don't save them, ${action} replaces them.`;
	return new Promise((resolve) => {
		let answer = "cancel";
		const choose = (value) => () => { answer = value; dialog.close(); };
		const buttons = [[elements.saveChangesSave, choose("save")], [elements.saveChangesDiscard, choose("discard")], [elements.saveChangesCancel, choose("cancel")]];
		for (const [button, handler] of buttons) button.addEventListener("click", handler);
		nextClose(dialog).then(() => {
			for (const [button, handler] of buttons) button.removeEventListener("click", handler);
			resolve(answer);
		});
		dialog.showModal();
		elements.saveChangesSave.focus();
	});
}
