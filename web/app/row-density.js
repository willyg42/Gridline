// Row density: three steps, as other spreadsheets offer. Each step sets the row
// height, the header height and the grid's text size together. The JavaScript
// heights (used for virtual scrolling) and the CSS heights must always change
// together, so all of them are set here and nowhere else.
import { elements } from "./elements.js";
import { setVirtualHeaderHeight, setVirtualRowHeight } from "./state.js";
import { actions } from "./actions.js";

export const rowDensityKey = "gridline:row-density";
export const densities = ["compact", "standard", "comfortable"];
export const densityLabels = { compact: "Compact", standard: "Standard", comfortable: "Comfortable" };
export const rowHeights = { compact: 24, standard: 28, comfortable: 34 };
export const headerHeights = { compact: 32, standard: 36, comfortable: 40 };
export const gridTextSizes = { compact: 12, standard: 12, comfortable: 13 };
export const defaultDensity = "standard";

// readDensity: the stored step, or the default.
export function readDensity(storage) {
	try {
		const stored = storage.getItem(rowDensityKey);
		return densities.includes(stored) ? stored : defaultDensity;
	} catch {
		return defaultDensity;
	}
}

// nextDensity cycles compact → standard → comfortable → compact.
export const nextDensity = (density) => densities[(densities.indexOf(density) + 1) % densities.length];

export function applyRowDensity(density, root = document.documentElement) {
	if (!densities.includes(density)) density = defaultDensity;
	setVirtualRowHeight(rowHeights[density]);
	setVirtualHeaderHeight(headerHeights[density]);
	root.style.setProperty("--row-height", `${rowHeights[density]}px`);
	root.style.setProperty("--header-height", `${headerHeights[density]}px`);
	root.style.setProperty("--grid-text", `${gridTextSizes[density]}px`);
	root.dataset.density = density;
	elements.densityButton.dataset.density = density;
	elements.densityButton.title = `Row density: ${densityLabels[density]} (click for ${densityLabels[nextDensity(density)]})`;
	elements.densityButton.setAttribute("aria-label", `Row density: ${densityLabels[density]}`);
}

export function registerRowDensityEvents(storage = localStorage) {
	let density = readDensity(storage);
	applyRowDensity(density);
	elements.densityButton.addEventListener("click", () => {
		density = nextDensity(density);
		applyRowDensity(density);
		try { storage.setItem(rowDensityKey, density); } catch { /* the choice just will not persist */ }
		if (elements.dataGrid) actions.render();
	});
}
