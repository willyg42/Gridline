// The checkbox list of an "Is one of" filter: the column's values with how many
// rows each covers. Ticks are remembered while the search narrows the list.
import { elements } from "./elements.js";
import { setUnavailable } from "./availability.js";
import { number } from "./format.js";
import { maximumListValues, valueText } from "./filter-model.js";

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
	elements.filterPickAll.addEventListener("change", () => {
		shown.forEach((value) => tick(value, elements.filterPickAll.checked));
		[...elements.filterPickList.querySelectorAll("input")].forEach((box, index) => { box.checked = picked.has(shown[index]); });
		syncSelectAll();
	});
}
