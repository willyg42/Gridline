// File › Daily credit alert…: the figure at which Gridline says that today's
// estimated warehouse use has reached it. It only tells; it never stops a query.
import { elements } from "./elements.js";
import { actions } from "./actions.js";
import { formatCredits, renderFreshness, usingServerLedger } from "./freshness.js";
import { sendLimit } from "./spend-sync.js";
import { dayKey, parseLimit, readLimit, writeLimit } from "./spend-ledger.js";

// shared is true when Gridline keeps the estimate for the person, so every
// browser and window on this computer adds to one figure.
export function dailyAlertText(limit, shared = false) {
	const where = shared ? "kept by Gridline for you across browsers" : "counted in this browser";
	return limit
		? `You are alerted once a day when the estimate reaches ${formatCredits(limit)}. The estimate is query time times the warehouse's hourly rate, ${where}; it is not a bill and does not stop anything.`
		: `Off. Set a number of credits to be told once a day when ${shared ? "your" : "this browser's"} estimated warehouse use reaches it. The estimate is query time times the warehouse's hourly rate, ${where}; it is not a bill and does not stop anything.`;
}

function open(storage = localStorage) {
	const dialog = elements.dailyAlertDialog;
	if (!dialog?.showModal) return;
	const limit = readLimit(storage);
	elements.dailyAlertText.textContent = dailyAlertText(limit, usingServerLedger());
	elements.dailyAlertInput.value = limit ? String(limit) : "";
	elements.dailyAlertError.hidden = true;
	if (elements.fileMenu) elements.fileMenu.open = false;
	dialog.showModal();
	elements.dailyAlertInput.focus();
}

export function registerDailyAlertEvents(storage = globalThis.localStorage) {
	if (!elements.dailyAlertButton || !storage) return;
	elements.dailyAlertButton.addEventListener("click", () => open(storage));
	elements.dailyAlertForm.addEventListener("submit", (event) => {
		// Cancel (and Escape) close without saving; only Save needs the number checked.
		if (event.submitter?.value === "cancel") return;
		const result = parseLimit(elements.dailyAlertInput.value);
		if (result.error) {
			event.preventDefault();
			elements.dailyAlertError.textContent = result.error;
			elements.dailyAlertError.hidden = false;
			return;
		}
		writeLimit(storage, result.limit);
		if (usingServerLedger()) sendLimit(dayKey(), result.limit);
		renderFreshness();
		actions.showToast(result.limit ? `You will be alerted at ${formatCredits(result.limit)} a day` : "The daily credit alert is off");
	});
}
