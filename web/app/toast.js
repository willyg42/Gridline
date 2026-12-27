// The transient message at the bottom of the screen.
import { elements } from "./elements.js";

const actionVisibleForMilliseconds = 9000;
let hideTimer;
let clearTimer;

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
	// Its words go once it has faded, so the status line a screen reader
	// finds later holds no old message.
	clearTimeout(clearTimer);
	clearTimer = setTimeout(() => {
		if (!elements.toast.classList.contains("show")) elements.toast.textContent = "";
	}, 400);
	clearTimer?.unref?.();
};
elements.toast?.addEventListener("pointerenter", () => { hovered = true; });
elements.toast?.addEventListener("pointerleave", () => {
	hovered = false;
	if (pendingHide) {
		pendingHide = false;
		hideTimer = setTimeout(hide, 1500);
	}
});

// dismissToast takes `message` away early once what it said is done, unless
// another message has replaced it.
export function dismissToast(message) {
	if (elements.toast?.textContent !== message || !elements.toast.classList.contains("show")) return;
	clearTimeout(hideTimer);
	hovered = false;
	hide();
}

// A toast may carry an action, { label, run }, or a list of them, each shown as
// a button; such a toast stays longer so the buttons can be reached. quiet shows
// it without its being read out, when what it says is about to be announced with
// its result.
export function showToast(message, action = null, { quiet = false } = {}) {
	clearTimeout(clearTimer);
	elements.toast.setAttribute?.("aria-live", quiet ? "off" : "polite");
	elements.toast.textContent = message;
	elements.toast.classList.remove("has-action");
	for (const each of action ? [action].flat() : []) {
		const button = document.createElement("button");
		button.type = "button";
		button.textContent = each.label;
		button.addEventListener("click", () => {
			elements.toast.classList.remove("show");
			each.run();
		});
		elements.toast.append(button);
		elements.toast.classList.add("has-action");
	}
	elements.toast.classList.add("show");
	clearTimeout(hideTimer);
	pendingHide = false;
	hideTimer = setTimeout(hide, action ? Math.max(actionVisibleForMilliseconds, toastMilliseconds(message)) : toastMilliseconds(message));
}
