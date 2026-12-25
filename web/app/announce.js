// A polite live region for what a screen reader cannot see happen: rows that
// finish loading, a filter or sort that took effect, a jump, a pivot or a
// recalculated cell. It is cleared before each message, so the same words
// said twice are still read twice.
import { elements } from "./elements.js";

let timer = 0;
// lead is said before the next message, if it comes soon: a sheet's name
// before the rows it loads, which would otherwise replace it.
let lead = "";
let leadUntil = 0;
const leadMilliseconds = 3000;

export function announce(text) {
	const region = elements.gridAnnouncer;
	if (!region || !text) return;
	if (lead && text !== lead) {
		if (Date.now() < leadUntil) text = `${lead}. ${text}`;
		lead = "";
	}
	region.textContent = "";
	clearTimeout(timer);
	timer = setTimeout(() => { region.textContent = text; }, 60);
	timer?.unref?.();
}

// announceFirst says text now and before the next message said within a
// few seconds, so it is heard even when that message comes at once.
export function announceFirst(text) {
	if (!text) return;
	lead = text;
	leadUntil = Date.now() + leadMilliseconds;
	announce(text);
}
