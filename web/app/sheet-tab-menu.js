// The right-click menu on a worksheet tab. It reuses the look of the grid's
// context menu; what it offers is decided in worksheet-names.js.
import { worksheetMenuItems } from "./worksheet-names.js";
import { setUnavailable } from "./availability.js";
import { addTypeAhead } from "./menu-type-ahead.js";

let menu = null;

export function closeSheetTabMenu() {
	menu?.remove();
	menu = null;
}

// openSheetTabMenu shows the menu at x, y for the sheet at index of count
// (protected or not), and calls run(id) for the chosen entry.
export function openSheetTabMenu(x, y, index, count, isProtected, run) {
	closeSheetTabMenu();
	const list = document.createElement("div");
	list.className = "file-menu-list context-menu";
	list.setAttribute("role", "menu");
	list.setAttribute("aria-label", "Worksheet actions");
	for (const entry of worksheetMenuItems(index, count, isProtected)) {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "menu-item";
		button.setAttribute("role", "menuitem");
		button.textContent = entry.label;
		setUnavailable(button, entry.disabled ? entry.reason || "Not available for this worksheet" : "");
		button.addEventListener("click", () => {
			closeSheetTabMenu();
			run(entry.id);
		});
		list.append(button);
	}
	const menuItems = () => [...list.querySelectorAll(".menu-item:not(:disabled)")];
	addTypeAhead(list, menuItems);
	list.addEventListener("keydown", (event) => {
		const items = menuItems();
		const current = items.indexOf(document.activeElement);
		if (event.key === "Escape" || event.key === "Tab") closeSheetTabMenu();
		else if (event.key === "ArrowDown") items[(current + 1) % items.length]?.focus();
		else if (event.key === "ArrowUp") items[(current < 0 ? items.length - 1 : current - 1 + items.length) % items.length]?.focus();
		else return;
		event.preventDefault();
	});
	list.addEventListener("contextmenu", (event) => event.preventDefault());
	menu = list;
	document.body.append(list);
	list.style.left = `${Math.max(4, Math.min(x, window.innerWidth - list.offsetWidth - 4))}px`;
	// The tabs sit at the bottom of the window, so the menu opens upward.
	list.style.top = `${Math.max(4, y - list.offsetHeight)}px`;
	list.querySelector(".menu-item:not(:disabled)")?.focus({ preventScroll: true });
	setTimeout(() => document.addEventListener("pointerdown", (event) => { if (!list.contains(event.target)) closeSheetTabMenu(); }, { once: true }), 0);
}
