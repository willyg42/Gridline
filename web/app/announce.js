// A polite live region for what a screen reader cannot see happen: rows that
// finish loading, a filter or sort that took effect, a jump, a pivot or a
// recalculated cell. It is cleared before each message, so the same words
// said twice are still read twice.
import { elements } from "./elements.js";

let timer = 0;

export function announce(text) {
	const region = elements.gridAnnouncer;
	if (!region || !text) return;
	region.textContent = "";
	clearTimeout(timer);
	timer = setTimeout(() => { region.textContent = text; }, 60);
	timer?.unref?.();
}
