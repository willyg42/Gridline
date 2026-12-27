// A pivot's headings in two lines: with several values under each column
// field item (a week, a region), the item stands once above its values and
// each value is headed by its own name, as an exported Excel file lays them
// out, so more columns fit. The lower line is still the pivot's one heading
// row: each of its headings holds its whole name ("Week of Aug 17, 2026 · Sum
// of Net sales"), the part said above it drawn out of sight, so copying,
// exporting, cell addresses, going to a column by name and screen readers all
// read it as they did. The band above is for the eye alone.
import { elements } from "./elements.js";

export const bandClass = "pivot-band";

// headingRows are the grid's heading rows, without the band.
export function headingRows() {
	return [...(elements.head?.querySelectorAll?.("tr") || [])].filter((row) => !row.classList?.contains(bandClass));
}

// setHeading writes a heading in full, with what the band says over it
// ("Week of Aug 17, 2026 · ") out of sight.
export function setHeading(cell, above, name) {
	if (!above) {
		cell.textContent = name;
		return;
	}
	const over = document.createElement("span");
	over.className = "visually-hidden";
	over.textContent = `${above} · `;
	cell.replaceChildren(over, document.createTextNode(name));
}

// headingBand is the line above: a blank over the row numbers and each row
// field, then each group's name across its values. groups are { label, span,
// total, title }; it returns the row and each group's cell.
export function headingBand(labelCount, groups) {
	const row = document.createElement("tr");
	row.className = bandClass;
	const corner = document.createElement("th");
	corner.className = "row-number";
	row.append(corner);
	for (let index = 0; index < labelCount; index += 1) {
		const blank = document.createElement("th");
		blank.className = "pivot-band-label";
		row.append(blank);
	}
	const cells = groups.map(({ label, span, total = false }) => {
		const cell = document.createElement("th");
		cell.className = `pivot-band-cell${total ? " pivot-total-cell" : ""}`;
		cell.colSpan = span;
		const text = document.createElement("span");
		text.className = "pivot-band-text";
		text.textContent = label;
		cell.append(text);
		cell.title = label;
		row.append(cell);
		return cell;
	});
	return { row, cells };
}
