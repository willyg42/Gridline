// The focus keeper puts keyboard focus back where a person can carry on when
// the control they used is drawn again or closed: a pivot field's button
// redrawn after a change, a panel closed by Apply, a list re-rendered after
// a save. Without it the browser leaves focus on the page itself, and the
// next Tab starts from the top (WCAG 2.4.3, focus order).
//
// It acts only when focus was lost (it is on the page, not on a control) and
// the control that had it is gone, hidden or disabled. It looks for, in
// order: the control's replacement (same id), the control with the same
// name in the same panel or dialog, and the grid. A click on an empty part
// of the page, which leaves the control where it was, is left alone.
import { pickReplacement } from "./focus-keeper-model.js";

const regionSelector = "dialog, aside, section, form, details, [role='dialog'], [role='region'], [role='toolbar'], [role='menu']";

let last = null;
let scheduled = false;

const visible = (element) => Boolean(element?.isConnected && element.getClientRects().length && !element.closest("[hidden], [inert]"));
const usable = (element) => visible(element) && !element.disabled && element.tabIndex >= 0;
const nameOf = (element) => String(element?.getAttribute?.("aria-label") || element?.textContent || element?.value || "").replace(/\s+/g, " ").trim().slice(0, 80);
const focusLost = () => !document.activeElement || document.activeElement === document.body || document.activeElement === document.documentElement;

function describe(element) {
	const region = element.closest(regionSelector);
	return { element, id: element.id || "", tag: element.tagName, name: nameOf(element), regionId: region?.id || "" };
}

function candidatesIn(root, tag) {
	return [...root.querySelectorAll(tag)].filter(usable).map((element) => ({ element, name: nameOf(element) }));
}

// firstControlShown is where to carry on when the grid is not on screen (the
// table picker is): the first control of the open dialog or panel on top.
function firstControlShown() {
	const open = [...document.querySelectorAll("dialog[open], [role='dialog']:not([hidden]), .source-setup:not([hidden])")].filter(visible).at(-1);
	// Never one that acts at once (a schedule's Run now), where a key pressed
	// once too often would send something.
	return open ? [...open.querySelectorAll("button, select, input, textarea, [tabindex='0']")].find((control) => usable(control) && control.dataset.does !== "Run now") || null : null;
}

function restore() {
	scheduled = false;
	if (!last || !focusLost()) return;
	// Still there: focus left it by choice (a click on nothing).
	if (usable(last.element)) return;
	const byId = last.id ? document.getElementById(last.id) : null;
	const region = last.regionId ? document.getElementById(last.regionId) : null;
	const target = pickReplacement({
		byId: usable(byId) ? byId : null,
		sameName: visible(region) ? candidatesIn(region, last.tag) : [],
		name: last.name,
		shown: firstControlShown(),
		grid: usable(document.getElementById("gridWrap")) ? document.getElementById("gridWrap") : null,
	});
	target?.focus({ preventScroll: true });
}

function schedule() {
	if (scheduled || !last) return;
	scheduled = true;
	requestAnimationFrame(() => requestAnimationFrame(restore));
}

export function registerFocusKeeper() {
	document.addEventListener("focusin", (event) => {
		if (event.target instanceof HTMLElement && event.target !== document.body) last = describe(event.target);
	}, true);
	document.addEventListener("focusout", (event) => {
		if (!event.relatedTarget) schedule();
	}, true);
	// A focused control removed from the page fires no event: watch for it.
	new MutationObserver(() => {
		if (last && focusLost() && !last.element.isConnected) schedule();
	}).observe(document.body, { childList: true, subtree: true });
}
