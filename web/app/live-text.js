// setLiveText writes a live region's text only when it changes: writing the
// same words again (the status bar's "Count 1" on each arrow key) makes a
// screen reader read them again.
export function setLiveText(element, text) {
	if (!element) return;
	const next = String(text ?? "");
	if (element.textContent !== next) element.textContent = next;
}
