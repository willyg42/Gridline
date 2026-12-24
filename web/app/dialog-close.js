// A dialog's close event arrives a moment after the dialog closes. When the
// same dialog is opened again within that moment (a quick second question, a
// note right after another), the late event must not be taken as the new
// opening closing: it would drop what the new one is editing, or answer its
// question before it is asked.

// onClosed runs handler each time dialog closes, skipping a late close event
// that arrives after it was opened again.
export function onClosed(dialog, handler) {
	dialog.addEventListener("close", (event) => {
		if (dialog.open) return;
		handler(event);
	});
}

// nextClose resolves when dialog next closes after this call, skipping late
// close events from an earlier opening. Call it before showModal.
export function nextClose(dialog) {
	return new Promise((resolve) => {
		const listener = (event) => {
			if (dialog.open) return;
			dialog.removeEventListener("close", listener);
			resolve(event);
		};
		dialog.addEventListener("close", listener);
	});
}
