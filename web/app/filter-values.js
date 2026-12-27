// The checkbox list of an "Is one of" filter: the column's values with how many
// rows each covers. Ticks are remembered while the search narrows the list.
import { elements } from "./elements.js";
import { setUnavailable } from "./availability.js";
import { number } from "./format.js";
import { maximumListValues, valueText } from "./filter-model.js";
import { matchFrom, plain, typeAheadMs } from "./menu-type-ahead.js";

let picked = new Set();
let shown = []; // the values in the list now, as strings; "" is blank
let shownFor = ""; // the search those values match

export const pickedValues = () => [...picked];

export function resetPickedValues(values = []) {
	picked = new Set(values);
	shown = [];
	shownFor = "";
	elements.filterPickList.replaceChildren();
	syncSelectAll();
}

function syncSelectAll() {
	const ticked = shown.filter((value) => picked.has(value)).length;
	elements.filterPickAll.checked = shown.length > 0 && ticked === shown.length;
	elements.filterPickAll.indeterminate = ticked > 0 && ticked < shown.length;
	setUnavailable(elements.filterPickAll, shown.length === 0 ? "No values are listed" : "");
}

function tick(value, on) {
	if (!on) picked.delete(value);
	else if (picked.size < maximumListValues) picked.add(value);
}

// The list is one Tab stop, Select all with it: arrows, Home, End and typing a
// value's first letters move through it, and Space ticks.
const boxes = () => [elements.filterPickAll, ...elements.filterPickList.querySelectorAll("input")];

// rove makes one box the list's Tab stop.
function rove(current) {
	for (const box of boxes()) box.tabIndex = box === current ? 0 : -1;
}

// enterValueList puts the keyboard on the list's Tab stop, and says whether
// there was a list to go to.
export function enterValueList() {
	if (!shown.length || elements.filterPick.hidden) return false;
	const all = boxes();
	(all.find((box) => box.tabIndex === 0) || all[0]).focus();
	return true;
}

// Typing goes to the next value it starts. Space ticks, unless it goes on with
// a name being typed ("new y").
let typed = "";
let typedAt = 0;
let heldSpace = false;

function typeAhead(event, all, at) {
	const names = all.map((box, index) => (index ? box.closest("label").querySelector("span").textContent : "Select all shown"));
	const going = Boolean(typed) && event.timeStamp - typedAt < typeAheadMs;
	const text = `${going ? typed : ""}${event.key.toLowerCase()}`;
	if (event.key === " " && !(going && names.some((name) => plain(name).startsWith(text)))) {
		typed = "";
		return;
	}
	typed = text;
	typedAt = event.timeStamp;
	heldSpace = event.key === " ";
	event.preventDefault();
	const to = matchFrom(names, typed, at);
	if (to >= 0) all[to].focus();
}

function onListKeydown(event) {
	const all = boxes();
	const at = all.indexOf(event.target);
	if (at < 0 || event.ctrlKey || event.metaKey || event.altKey) return;
	if (event.key?.length === 1) {
		typeAhead(event, all, at);
		return;
	}
	if (event.key !== "Shift") typed = "";
	const to = { ArrowDown: Math.min(at + 1, all.length - 1), ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
	if (to === undefined) return;
	event.preventDefault();
	// Up from the top goes back to the search box above the list.
	(all[to] || elements.filterValue).focus();
}

// renderValueList draws the values the server returned. search is the text
// typed so far: ticked values it does not match stay ticked but hidden.
export function renderValueList(items, columnType, search) {
	const counts = new Map(items.map((item) => [item.value === null || item.value === undefined ? "" : String(item.value), item.count]));
	// Without a search, ticked values outside the most common ones come first,
	// so they can be unticked.
	const extra = search ? [] : [...picked].filter((value) => !counts.has(value));
	shown = [...extra, ...counts.keys()];
	shownFor = search || "";
	elements.filterPickList.replaceChildren();
	for (const value of shown) {
		const row = document.createElement("label");
		const box = document.createElement("input");
		box.type = "checkbox";
		box.tabIndex = -1;
		box.checked = picked.has(value);
		box.addEventListener("change", () => {
			tick(value, box.checked);
			box.checked = picked.has(value);
			syncSelectAll();
		});
		const text = document.createElement("span");
		text.textContent = valueText(value, columnType);
		text.title = text.textContent;
		const count = document.createElement("small");
		count.textContent = counts.has(value) ? number.format(counts.get(value)) : "";
		row.append(box, text, count);
		elements.filterPickList.append(row);
	}
	rove(elements.filterPickAll);
	syncSelectAll();
}

// pickSearchMatches ticks every value the search lists when none is ticked
// yet, so typing "Southeast" and pressing Enter keeps Southeast, as a
// spreadsheet's filter list does. It waits for the list of the search typed
// (`search`), and says whether it ticked anything.
export function pickSearchMatches(search) {
	const typed = String(search || "").trim();
	if (!typed || picked.size || shownFor.trim() !== typed || !shown.length) return false;
	shown.forEach((value) => tick(value, true));
	return picked.size > 0;
}

export function registerValueListEvents() {
	elements.filterPick.addEventListener("keydown", onListKeydown);
	// Some browsers tick as Space is let go, whatever its press did.
	elements.filterPick.addEventListener("keyup", (event) => {
		if (event.key !== " " || !heldSpace) return;
		heldSpace = false;
		event.preventDefault();
	});
	elements.filterPick.addEventListener("focusin", (event) => { if (boxes().includes(event.target)) rove(event.target); });
	elements.filterPickAll.addEventListener("change", () => {
		shown.forEach((value) => tick(value, elements.filterPickAll.checked));
		[...elements.filterPickList.querySelectorAll("input")].forEach((box, index) => { box.checked = picked.has(shown[index]); });
		syncSelectAll();
	});
}
