// The File menu in the top bar: New, Open, Recent, Save, Save as, Show in folder
// and the exports. This module only opens, closes and navigates the menu and maps
// the usual keyboard shortcuts; each item's action is wired by its own module.
import { elements } from "./elements.js";
import { addTypeAhead } from "./menu-type-ahead.js";

// fileShortcut maps a key press to a File menu command, or "" for any other key.
export function fileShortcut(event) {
	if (!(event.ctrlKey || event.metaKey) || event.altKey) return "";
	const key = String(event.key || "").toLowerCase();
	if (key === "o" && !event.shiftKey) return "open";
	if (key === "s") return event.shiftKey ? "saveAs" : "save";
	if (key === "p" && !event.shiftKey) return "print";
	return "";
}

// shortcutLabel is the text shown beside a menu item: Command on Apple
// platforms, Ctrl elsewhere.
export function shortcutLabel(platform, keys) {
	const apple = /mac|iphone|ipad/i.test(String(platform || ""));
	const parts = String(keys || "").split(" ").filter(Boolean);
	if (apple) return ["⌘", ...parts.map((part) => (part === "Shift" ? "⇧" : part))].join("");
	return ["Ctrl", ...parts].join("+");
}

// menuItems are the items a person can reach now: shown and enabled.
function menuItems() {
	return [...(elements.fileMenuList?.querySelectorAll(".menu-item") || [])].filter((item) => !item.disabled && item.offsetParent !== null);
}

export function closeFileMenu({ focusButton = false } = {}) {
	if (!elements.fileMenu?.open) return;
	elements.fileMenu.open = false;
	if (focusButton) elements.fileMenuButton?.focus();
}

function onMenuKeydown(event) {
	if (event.key === "Escape") {
		event.preventDefault();
		closeFileMenu({ focusButton: true });
		return;
	}
	if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
	const items = menuItems();
	if (!items.length) return;
	event.preventDefault();
	const index = items.indexOf(document.activeElement);
	let next = 0;
	if (event.key === "ArrowDown") next = index < 0 ? 0 : (index + 1) % items.length;
	if (event.key === "ArrowUp") next = index < 0 ? items.length - 1 : (index - 1 + items.length) % items.length;
	if (event.key === "End") next = items.length - 1;
	items[next].focus();
}

// registerFileMenu wires the menu. commands maps "open", "save" and "saveAs" to
// the functions the keyboard shortcuts run.
export function registerFileMenu(commands) {
	const menu = elements.fileMenu;
	if (!menu) return;
	const platform = navigator.userAgentData?.platform || navigator.platform;
	for (const hint of menu.querySelectorAll("kbd[data-shortcut]")) hint.textContent = shortcutLabel(platform, hint.dataset.shortcut);
	// Choosing any item closes the menu, as menus do.
	elements.fileMenuList.addEventListener("click", (event) => {
		if (event.target.closest(".menu-item, .recent-item")) closeFileMenu();
	});
	elements.fileMenuList.addEventListener("keydown", onMenuKeydown);
	addTypeAhead(elements.fileMenuList, menuItems);
	// Down, Enter and Space open the menu on its first item, as the Views
	// menu does; Enter or Space on an open menu closes it.
	elements.fileMenuButton.addEventListener("keydown", (event) => {
		if (!["ArrowDown", "Enter", " "].includes(event.key)) return;
		event.preventDefault();
		if (event.key !== "ArrowDown" && menu.open) {
			closeFileMenu({ focusButton: true });
			return;
		}
		menu.open = true;
		menuItems()[0]?.focus();
	});
	document.addEventListener("click", (event) => {
		if (menu.open && !menu.contains(event.target)) closeFileMenu();
	});
	document.addEventListener("keydown", (event) => {
		const command = fileShortcut(event);
		if (!command || !commands[command]) return;
		event.preventDefault();
		closeFileMenu();
		commands[command]();
	});
}
