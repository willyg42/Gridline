// The transient message at the bottom of the screen.
import { elements } from "./elements.js";

const visibleForMilliseconds = 2400;
let hideTimer;

export function showToast(message) {
	elements.toast.textContent = message;
	elements.toast.classList.add("show");
	clearTimeout(hideTimer);
	hideTimer = setTimeout(() => elements.toast.classList.remove("show"), visibleForMilliseconds);
}
