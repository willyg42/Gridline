// Row height: "comfortable" is the roomy default look; "compact" fits roughly
// half again as many rows on screen, which is what a spreadsheet user expects.
// The JavaScript row height (used for virtual scrolling) and the CSS row height
// must always change together, so both are set here and nowhere else.
import { elements } from "./elements.js";
import { setVirtualRowHeight } from "./state.js";
import { actions } from "./actions.js";

export const rowDensityKey = "gridline:row-density";
export const rowHeights = { comfortable: 43, compact: 30 };

// readDensity: compact unless the person chose comfortable.
export function readDensity(storage) {
	try { return storage.getItem(rowDensityKey) === "comfortable" ? "comfortable" : "compact"; } catch { return "compact"; }
}

export function applyRowDensity(density, root = document.documentElement) {
	const height = rowHeights[density] ?? rowHeights.compact;
	setVirtualRowHeight(height);
	root.style.setProperty("--row-height", `${height}px`);
	elements.densityButton.setAttribute("aria-pressed", String(density === "compact"));
	elements.densityButton.title = density === "compact" ? "Compact rows (click for comfortable)" : "Comfortable rows (click for compact)";
}

export function registerRowDensityEvents(storage = localStorage) {
	let density = readDensity(storage);
	applyRowDensity(density);
	elements.densityButton.addEventListener("click", () => {
		density = density === "compact" ? "comfortable" : "compact";
		applyRowDensity(density);
		try { storage.setItem(rowDensityKey, density); } catch { /* the choice just will not persist */ }
		if (elements.dataGrid) actions.render();
	});
}
