// Unavailable controls say why. A button stays focusable and keeps its place
// in the Tab order (aria-disabled), shows its reason as a tooltip, and says it
// again when clicked; a form field is disabled and shows its reason as a
// tooltip. An empty reason makes the control available again, restoring the
// tooltip it had before.

export function setUnavailable(control, reason = "") {
	if (!control) return;
	reason = reason || "";
	const memory = control.dataset || (control.dataset = {});
	const title = control.title || "";
	// Remember the control's own tooltip, unless what is showing is our reason.
	if (!("unavailableReason" in memory) || title !== memory.unavailableReason) memory.availableTitle = title;
	if (control.tagName === "BUTTON") {
		control.disabled = false;
		control.ariaDisabled = reason ? "true" : null;
	} else control.disabled = Boolean(reason);
	control.title = reason || memory.availableTitle || "";
	if (reason) memory.unavailableReason = reason;
	else delete memory.unavailableReason;
}

export const isUnavailable = (control) => Boolean(control && (control.disabled || control.ariaDisabled === "true"));

export const unavailableReason = (control) => (isUnavailable(control) ? control.dataset?.unavailableReason || "" : "");

// guardUnavailable stops a click on an unavailable button (by mouse, keyboard
// or script) before its own handlers run, and reports the reason instead.
export function guardUnavailable(event, report) {
	const control = event.target?.closest?.('[aria-disabled="true"]');
	if (!control) return false;
	event.preventDefault();
	event.stopImmediatePropagation();
	const reason = control.dataset?.unavailableReason;
	if (reason) report(reason);
	return true;
}

export function registerAvailabilityEvents(report) {
	document.addEventListener("click", (event) => guardUnavailable(event, report), true);
}
