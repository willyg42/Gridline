// Color theme: follow the system ("auto"), or stay light or dark. The colors
// themselves are in styles.css; this only sets data-theme on the page. With
// "auto" the attribute is absent and the system's setting applies, with no
// flash on load.
import { announce } from "./announce.js";
import { elements } from "./elements.js";

export const themeKey = "gridline:theme";
export const themes = ["auto", "light", "dark"];
const labels = { auto: "Theme: follow the system", light: "Theme: light", dark: "Theme: dark" };
const symbols = { auto: "◐", light: "☀", dark: "☾" };

export function readTheme(storage) {
	try {
		const value = storage.getItem(themeKey);
		return themes.includes(value) ? value : "auto";
	} catch {
		return "auto";
	}
}

export const nextTheme = (theme) => themes[(themes.indexOf(theme) + 1) % themes.length];

export function applyTheme(theme, root = document.documentElement, button = elements.themeButton) {
	if (theme === "auto") root.removeAttribute("data-theme");
	else root.setAttribute("data-theme", theme);
	if (!button) return;
	button.textContent = symbols[theme];
	button.title = `${labels[theme]} (click to change)`;
	button.setAttribute("aria-label", labels[theme]);
}

export function registerThemeEvents(storage = localStorage) {
	let theme = readTheme(storage);
	applyTheme(theme);
	elements.themeButton?.addEventListener("click", () => {
		theme = nextTheme(theme);
		applyTheme(theme);
		announce(labels[theme]);
		try { storage.setItem(themeKey, theme); } catch { /* the choice just will not persist */ }
	});
}
