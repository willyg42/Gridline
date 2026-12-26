// File › Daily credit alert…: the figure at which Gridline says that today's
// estimated warehouse use has reached it. It only tells; it never stops a query.
import { elements } from "./elements.js";
import { actions } from "./actions.js";
import { currentCap, formatCredits, renderFreshness, setServerCap, usingServerLedger } from "./freshness.js";
import { sendCap, sendLimit } from "./spend-sync.js";
import { dayKey, parseLimit, readLimit, writeLimit } from "./spend-ledger.js";

export function capText(cap) {
	return cap
		? `Queries that reach the warehouse stop for the day once the estimate reaches ${formatCredits(cap)}; the catalog, this dialog and the connection stay available. It is an estimate of query time, so a query already running can take it a little over. Remove the figure to run queries again.`
		: "No cap. Set a number of credits to stop queries for the rest of the day once the estimate reaches it. The estimate is kept by Gridline for you, so it counts every browser and window on this computer.";
}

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
	const shared = usingServerLedger();
	elements.dailyAlertCapRow.hidden = !shared;
	elements.dailyAlertCapText.hidden = !shared;
	if (shared) {
		elements.dailyAlertCapText.textContent = capText(currentCap());
		elements.dailyAlertCapInput.value = currentCap() ? String(currentCap()) : "";
	}
	elements.dailyAlertError.hidden = true;
	if (elements.fileMenu) elements.fileMenu.open = false;
	dialog.showModal();
	elements.dailyAlertInput.focus();
}

// typedFigure is the figure typed so far, for the help under it to describe
// as it is typed; the saved one while what is typed is not yet a number.
function typedFigure(input, saved, what) {
	const typed = parseLimit(input?.value ?? "", what);
	return typed.error ? saved : typed.limit;
}

export function registerDailyAlertEvents(storage = globalThis.localStorage) {
	if (!elements.dailyAlertButton || !storage) return;
	elements.dailyAlertButton.addEventListener("click", () => open(storage));
	// The help follows what is typed, as a format's preview does, not the
	// figure last saved.
	elements.dailyAlertInput.addEventListener("input", () => {
		elements.dailyAlertText.textContent = dailyAlertText(typedFigure(elements.dailyAlertInput, readLimit(storage)), usingServerLedger());
	});
	elements.dailyAlertCapInput?.addEventListener("input", () => {
		elements.dailyAlertCapText.textContent = capText(typedFigure(elements.dailyAlertCapInput, currentCap(), "the cap"));
	});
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
		let cap = { limit: currentCap() };
		if (usingServerLedger()) {
			cap = parseLimit(elements.dailyAlertCapInput.value, "the cap");
			if (cap.error) {
				event.preventDefault();
				elements.dailyAlertError.textContent = cap.error;
				elements.dailyAlertError.hidden = false;
				return;
			}
		}
		writeLimit(storage, result.limit);
		if (usingServerLedger()) {
			sendLimit(dayKey(), result.limit);
			if (cap.limit !== currentCap()) sendCap(dayKey(), cap.limit).then((figures) => { if (figures) setServerCap(figures.cap); });
		}
		renderFreshness();
		actions.showToast(result.limit ? `You will be alerted at ${formatCredits(result.limit)} a day` : "The daily credit alert is off");
	});
}
