// Settings that dock beside the grid instead of covering it, so the data they
// change stays in view. The grid gives up the room while a panel is docked.
// A small choice can open as a popover under its button instead. The panels
// are <dialog> elements shown without blocking the page, so this file adds what
// a blocking dialog gives for free: Escape, and putting focus back.
import { elements } from "./elements.js";
import { closeOtherPanels, escapeClosesList, registerPanel } from "./panels.js";

const docked = new Set();
const prepared = new WeakSet();
const fallbacks = new WeakMap();
const followed = new WeakSet();
let watcher = null;

// place lines the docked panels up with the grid's frame, which has just given
// up the width they need.
function place() {
	const frame = elements.connectedTableFrame?.getBoundingClientRect?.();
	const style = document.documentElement?.style;
	if (!frame || !style?.setProperty) return;
	// In a short window the workspace scrolls: the panel keeps to what is in view.
	const view = elements.connectedTableFrame.closest?.(".workspace")?.getBoundingClientRect?.() || frame;
	const top = Math.max(frame.top, view.top);
	const height = Math.max(0, Math.min(frame.bottom, view.bottom) - top);
	style.setProperty("--dock-top", `${Math.round(top)}px`);
	style.setProperty("--dock-left", `${Math.round(frame.right + 10)}px`);
	style.setProperty("--dock-height", `${Math.round(height)}px`);
}

// The frame can be mostly scrolled out of view in a short window, and the
// panel beside it with it: it is brought back as the panel opens or the
// keyboard goes into it.
function bringIntoView() {
	const frame = elements.connectedTableFrame;
	const box = frame?.getBoundingClientRect?.();
	const view = frame?.closest?.(".workspace")?.getBoundingClientRect?.();
	if (!box || !view || (box.top >= view.top - 1 && box.bottom <= view.bottom + 1)) return;
	frame.scrollIntoView?.({ block: "start" });
	place();
}

function arrange() {
	document.body?.classList?.toggle("panel-docked", docked.size > 0);
	place();
	// Charts and the visible rows are drawn to fit, so they redraw as for a window resize.
	if (typeof window !== "undefined" && window.dispatchEvent && typeof Event === "function") window.dispatchEvent(new Event("resize"));
	if (!watcher && typeof ResizeObserver === "function" && elements.connectedTableFrame) {
		watcher = new ResizeObserver(() => { if (docked.size) place(); });
		watcher.observe(elements.connectedTableFrame);
		elements.connectedTableFrame.closest(".workspace")?.addEventListener("scroll", () => { if (docked.size) place(); }, { passive: true });
	}
}

// The buttons pinned to a panel's foot (Update, Save) stay in view as it
// scrolls. A control the keyboard moves to is scrolled clear of them, and in a
// panel too short to spare the room they scroll with the rest (WCAG 2.4.11).
const footers = ".pivot-panel-actions, .chart-dialog-actions, .calculated-column-actions, .value-dialog-actions";
const watchedFooters = new WeakMap();

// footerChanged measures a panel's foot at once, for one whose buttons just
// changed: the next control focused is then scrolled clear of the new height.
export const footerChanged = (panel) => watchedFooters.get(panel)?.();

// footerFits says whether a panel is tall enough to keep its foot pinned.
export const footerFits = (panelHeight, footerHeight) => panelHeight >= footerHeight * 2.5 + 120;

function clearOfFooter(panel) {
	if (watchedFooters.has(panel) || typeof ResizeObserver !== "function") return;
	const footer = panel.querySelector?.(footers);
	if (!footer) return;
	let height = 0;
	const measure = () => {
		if (!panel.clientHeight) return;
		const pinned = footerFits(panel.clientHeight, footer.offsetHeight);
		panel.classList.toggle("footer-flows", !pinned);
		panel.style.scrollPaddingBottom = pinned ? `${footer.offsetHeight + 8}px` : "";
		// A foot that grew (Discard changes appears) may cover the control in use.
		const focused = document.activeElement;
		if (pinned && height && footer.offsetHeight > height && panel.contains?.(focused) && !footer.contains(focused)) focused.scrollIntoView({ block: "nearest" });
		height = footer.offsetHeight;
	};
	watchedFooters.set(panel, measure);
	const sizes = new ResizeObserver(measure);
	sizes.observe(panel);
	sizes.observe(footer);
	measure();
}

// dockPanel and undockPanel are for a panel that shows and hides itself.
export function dockPanel(panel) {
	if (docked.has(panel)) return;
	docked.add(panel);
	arrange();
	bringIntoView();
	if (!followed.has(panel)) {
		followed.add(panel);
		panel.addEventListener?.("focusin", (event) => { if (event.target?.matches?.(":focus-visible")) bringIntoView(); });
	}
	clearOfFooter(panel);
}

export function undockPanel(panel) {
	if (docked.delete(panel)) arrange();
}

function prepare(dialog) {
	if (prepared.has(dialog) || !dialog.addEventListener) return;
	prepared.add(dialog);
	dialog.addEventListener("keydown", (event) => {
		// The formula suggestions use Escape first, to close themselves.
		if (event.key !== "Escape" || event.defaultPrevented) return;
		// Escape on an open dropdown closes the dropdown, not the panel.
		if (escapeClosesList(event)) return;
		event.preventDefault();
		event.stopPropagation();
		dialog.close();
	});
	dialog.addEventListener("close", () => {
		// The browser reports a close late: the panel may be open again by now.
		if (dialog.open) return;
		undockPanel(dialog);
		// The browser returns focus to the control that opened the panel. When a
		// redraw has replaced that control, go somewhere useful instead.
		// (A hidden field can still count as focused until the next frame.)
		const active = document.activeElement;
		if (active && active !== document.body && !dialog.contains(active)) return;
		(fallbacks.get(dialog)?.() || elements.grid)?.focus?.({ preventScroll: true });
	});
}

// openDocked shows a settings dialog beside the grid. name is its panel name:
// opening it closes the other panels, except the one named by keep.
// returnTo finds a control to focus afterwards if the opener is gone.
// onReplaced runs just before another panel (or another worksheet) closes it,
// so what was typed in it can be kept.
export function openDocked(dialog, name, { keep = "", returnTo = null, onReplaced = null } = {}) {
	prepare(dialog);
	registerPanel(name, () => {
		if (!dialog.open) return;
		onReplaced?.();
		dialog.close();
	});
	if (!keep) closeOtherPanels(name);
	if (returnTo) fallbacks.set(dialog, returnTo);
	else fallbacks.delete(dialog);
	dialog.classList?.add("docked-panel");
	if (!dialog.open) dialog.show();
	dockPanel(dialog);
}

// openPopover shows a small dialog under the button that opened it. A click
// anywhere else closes it.
export function openPopover(dialog, name, button) {
	prepare(dialog);
	registerPanel(name, () => { if (dialog.open) dialog.close(); });
	closeOtherPanels(name);
	fallbacks.set(dialog, () => button);
	dialog.classList.add("anchored-panel");
	if (!dialog.open) dialog.show();
	const at = button.getBoundingClientRect();
	dialog.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - dialog.offsetWidth - 8))}px`;
	dialog.style.top = `${Math.max(8, Math.min(at.bottom + 6, window.innerHeight - dialog.offsetHeight - 8))}px`;
	const outside = (event) => {
		if (dialog.open && (dialog.contains(event.target) || button.contains(event.target))) return;
		document.removeEventListener("pointerdown", outside);
		if (dialog.open) dialog.close();
	};
	setTimeout(() => document.addEventListener("pointerdown", outside), 0);
}
