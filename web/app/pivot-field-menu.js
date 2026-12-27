// The menu on a pivot field, opened from its ⋯ button or by right-clicking it.
// What it offers is decided in pivot-field-menu-model.js.
import { setUnavailable } from "./availability.js";
import { addTypeAhead } from "./menu-type-ahead.js";

let menu = null;
let opener = null;

export function closePivotFieldMenu(refocus = false) {
	if (!menu) return;
	menu.remove();
	menu = null;
	if (refocus) opener?.focus();
	opener = null;
}

// openPivotFieldMenu shows entries beside the button, and calls run(id) for the
// chosen one. Escape closes only the menu and returns to the button. The menu
// is named "Move <label>" unless menuName says otherwise.
export function openPivotFieldMenu(button, label, entries, run, menuName = `Move ${label}`) {
	closePivotFieldMenu();
	const list = document.createElement("div");
	list.className = "file-menu-list context-menu";
	list.setAttribute("role", "menu");
	list.setAttribute("aria-label", menuName);
	for (const entry of entries) {
		const item = document.createElement("button");
		item.type = "button";
		item.className = "menu-item";
		item.setAttribute("role", "menuitem");
		item.textContent = entry.label;
		if (entry.keys) item.setAttribute("aria-keyshortcuts", entry.keys);
		setUnavailable(item, entry.disabled ? entry.reason : "");
		if (entry.explained) {
			const why = document.createElement("small");
			why.textContent = entry.reason;
			item.classList.add("explained");
			item.append(why);
		}
		item.addEventListener("click", () => {
			closePivotFieldMenu();
			run(entry.id);
		});
		list.append(item);
	}
	const menuItems = () => [...list.querySelectorAll(".menu-item")];
	addTypeAhead(list, menuItems);
	list.addEventListener("keydown", (event) => {
		const items = menuItems();
		const current = items.indexOf(document.activeElement);
		const to = { ArrowDown: current + 1, ArrowUp: current - 1 + items.length, Home: 0, End: items.length - 1 }[event.key];
		if (event.key === "Escape" || event.key === "Tab") closePivotFieldMenu(true);
		else if (to !== undefined) items[to % items.length].focus();
		else return;
		event.preventDefault();
		event.stopPropagation();
	});
	list.addEventListener("contextmenu", (event) => event.preventDefault());
	menu = list;
	opener = button;
	document.body.append(list);
	const at = button.getBoundingClientRect();
	list.style.left = `${Math.max(4, Math.min(at.left, window.innerWidth - list.offsetWidth - 4))}px`;
	list.style.top = `${Math.max(4, Math.min(at.bottom + 2, window.innerHeight - list.offsetHeight - 4))}px`;
	list.querySelector(".menu-item")?.focus({ preventScroll: true });
	const outside = (event) => {
		if (list.contains(event.target)) return;
		document.removeEventListener("pointerdown", outside);
		if (menu === list) closePivotFieldMenu();
	};
	setTimeout(() => document.addEventListener("pointerdown", outside), 0);
}
