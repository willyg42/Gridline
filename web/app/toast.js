// The transient message at the bottom of the screen.
import { elements } from "./elements.js";

const actionVisibleForMilliseconds = 9000;
let hideTimer;

// toastMilliseconds is how long a message stays: long enough to read, about
// 60 ms a character on top of four seconds, at most ten.
export const toastMilliseconds = (message) => Math.min(10000, 4000 + 60 * String(message || "").length);

let hovered = false;
let pendingHide = false;
const hide = () => {
	// A message the pointer rests on stays until it moves away.
	if (hovered) {
		pendingHide = true;
		return;
	}
	elements.toast.classList.remove("show");
};
elements.toast?.addEventListener("pointerenter", () => { hovered = true; });
elements.toast?.addEventListener("pointerleave", () => {
	hovered = false;
	if (pendingHide) {
		pendingHide = false;
		hideTimer = setTimeout(hide, 1500);
	}
});

// A toast may carry one action, { label, run }, shown as a button; such a
// toast stays longer so the button can be reached.
export function showToast(message, action = null) {
	elements.toast.textContent = message;
	elements.toast.classList.remove("has-action");
	if (action) {
		const button = document.createElement("button");
		button.type = "button";
		button.textContent = action.label;
		button.addEventListener("click", () => {
			elements.toast.classList.remove("show");
			action.run();
		});
		elements.toast.append(button);
		elements.toast.classList.add("has-action");
	}
	elements.toast.classList.add("show");
	clearTimeout(hideTimer);
	pendingHide = false;
	hideTimer = setTimeout(hide, action ? Math.max(actionVisibleForMilliseconds, toastMilliseconds(message)) : toastMilliseconds(message));
}
