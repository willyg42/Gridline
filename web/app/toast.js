// The transient message at the bottom of the screen.
import { elements } from "./elements.js";

const visibleForMilliseconds = 2400;
const actionVisibleForMilliseconds = 9000;
let hideTimer;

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
	hideTimer = setTimeout(() => elements.toast.classList.remove("show"), action ? actionVisibleForMilliseconds : visibleForMilliseconds);
}
