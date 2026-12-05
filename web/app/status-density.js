// The status tiles (rows, query time, compute, freshness, active view) can be
// shown as roomy cards or as one thin line. The thin line is the default so the
// grid, which is the product, gets the screen; the cards are one click away.
import { elements } from "./elements.js";

export const statusDensityKey = "gridline:status-compact";

// readCompact: anything but an explicit "0" means compact.
export function readCompact(storage) {
	try { return storage.getItem(statusDensityKey) !== "0"; } catch { return true; }
}

export function applyDensity(compact) {
	elements.datasetMetrics.classList.toggle("compact", compact);
	elements.metricsToggle.setAttribute("aria-expanded", String(!compact));
	elements.metricsToggle.title = compact ? "Show status details" : "Hide status details";
	elements.metricsToggle.textContent = compact ? "Details" : "Hide";
}

export function registerStatusDensityEvents(storage = localStorage) {
	let compact = readCompact(storage);
	applyDensity(compact);
	elements.metricsToggle.addEventListener("click", () => {
		compact = !compact;
		applyDensity(compact);
		try { storage.setItem(statusDensityKey, compact ? "1" : "0"); } catch { /* the choice just will not persist */ }
	});
}
