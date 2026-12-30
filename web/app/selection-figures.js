// The selection's figures as the status bar shows them. #selectionSummary holds
// the whole text, which a screen reader is told; this draws the figures that
// fit beside the sheet tabs, on up to two lines, and offers the rest in a list
// opened by the More button. The tabs never give up room to them.
import { elements } from "./elements.js";

export const figureParts = (text) => String(text || "").split("  ·  ").filter(Boolean);

// linesNeeded is how many lines of `room` pixels the widths take, in order and
// never broken.
function linesNeeded(widths, room, gap) {
	let lines = 1;
	let used = 0;
	for (const width of widths) {
		if (used && used + gap + width > room) {
			lines += 1;
			used = 0;
		}
		used += used ? gap + width : width;
	}
	return lines;
}

// What is looked for first is kept longest: which rows the figures are of,
// then the sum, then that typed values are not in it, which changes what the
// sum says. The count of a whole column mostly repeats its rows.
const keptFirst = ["", "Sum", "Snowflake", "Average", "Count", "Min", "Max"];
const rankOf = (part) => Math.max(0, keptFirst.indexOf(part.split(" ")[0]));

// shortFigure is a figure as the status bar words it: the note about typed
// values is long, and would push the figures out. It says the figures exclude
// them. The More list and a screen
// reader have it in full.
export const shortFigure = (part) => part.replace(/^Snowflake values: (.+) on this sheet not included$/, "Excludes $1");

// figuresThatFit picks the figures that fit on `lines` lines of `room` pixels,
// as their indexes in order: the first in rank at least, cut short if need be.
export function figuresThatFit(parts, widths, room, gap = 0, lines = 2) {
	const ranked = parts.map((part, index) => index).sort((a, b) => rankOf(parts[a]) - rankOf(parts[b]) || a - b);
	let kept = [];
	for (const index of ranked) {
		const next = [...kept, index].sort((a, b) => a - b);
		if (kept.length && (widths[index] > room || linesNeeded(next.map((at) => widths[at]), room, gap) > lines)) break;
		kept = next;
	}
	return kept;
}

let drawn = "";

function fit() {
	const { selectionFigures: figures, selectionMore: more } = elements;
	const spans = [...figures.children];
	for (const span of spans) span.hidden = false;
	const gap = parseFloat(getComputedStyle(figures).columnGap) || 0;
	more.hidden = true;
	// A figure alone wider than the line is cut by the style sheet, so its
	// own width is what its words need.
	const widths = spans.map((span) => Math.max(span.scrollWidth, span.getBoundingClientRect().width));
	const parts = [...elements.selectionListItems.children].map((item) => item.textContent);
	const fits = () => figuresThatFit(parts, widths, figures.clientWidth, gap);
	const short = fits().length < spans.length || widths.some((width) => width > figures.clientWidth + 1);
	more.hidden = !short;
	// More takes some of the room itself.
	const shown = new Set(short ? fits() : spans.keys());
	spans.forEach((span, index) => { span.hidden = !shown.has(index); });
	figures.title = short ? drawn : "";
	if (!short) closeList();
}

function draw() {
	const text = elements.selectionSummary.textContent;
	if (text !== drawn) {
		drawn = text;
		const parts = figureParts(text);
		const made = (tag, words) => parts.map((part) => {
			const item = document.createElement(tag);
			item.textContent = words(part);
			return item;
		});
		elements.selectionFigures.replaceChildren(...made("span", shortFigure));
		elements.selectionListItems.replaceChildren(...made("li", (part) => part));
	}
	fit();
}

const listOpen = () => elements.selectionMore.getAttribute("aria-expanded") === "true";

function closeList({ focus = false } = {}) {
	if (!listOpen()) return;
	const inside = elements.selectionList.contains(document.activeElement);
	elements.selectionList.hidePopover();
	elements.selectionMore.setAttribute("aria-expanded", "false");
	if (focus || inside) (elements.selectionMore.hidden ? elements.grid : elements.selectionMore).focus({ preventScroll: true });
}

function openList() {
	const { selectionList: list, selectionMore: more } = elements;
	list.showPopover();
	more.setAttribute("aria-expanded", "true");
	const at = more.getBoundingClientRect();
	list.style.left = `${Math.max(8, Math.min(at.right - list.offsetWidth, window.innerWidth - list.offsetWidth - 8))}px`;
	list.style.top = `${Math.max(8, at.top - list.offsetHeight - 6)}px`;
	list.focus({ preventScroll: true });
}

export function registerSelectionFigures() {
	const { selectionMore: more, selectionList: list } = elements;
	new MutationObserver(draw).observe(elements.selectionSummary, { childList: true, characterData: true, subtree: true });
	// The room changes with the window, a docked panel and the button beside it.
	new ResizeObserver(fit).observe(elements.selectionFigures);
	draw();
	more.addEventListener("click", () => (listOpen() ? closeList({ focus: true }) : openList()));
	// Escape closes the list alone, not the panel open beside the grid.
	for (const part of [more, list]) part.addEventListener("keydown", (event) => {
		if (event.key !== "Escape" || !listOpen()) return;
		event.preventDefault();
		event.stopPropagation();
		closeList({ focus: true });
	});
	document.addEventListener("pointerdown", (event) => {
		if (!list.contains(event.target) && !more.contains(event.target)) closeList();
	}, true);
}
