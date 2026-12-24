// Printing, the rules without the page: the page setup a worksheet keeps, the
// width a page leaves for the table, how far to shrink a table to fit it, the
// @page rule and the line that says what was printed.
export const paperSizes = {
	letter: { label: "Letter", width: 8.5, height: 11 },
	a4: { label: "A4", width: 8.27, height: 11.69 },
	legal: { label: "Legal", width: 8.5, height: 14 },
};
export const printMargin = 0.5; // inches, on every side
const cssPixelsPerInch = 96;
// Shrinking further than this makes the text unreadable; the table then spills
// onto more pages across instead.
export const smallestFitScale = 0.3;

// printDefaults is the page setup of a worksheet that has none saved.
export const printDefaults = Object.freeze({ paper: "letter", orientation: "auto", fit: "width", headings: true, gridlines: true, rowNumbers: false, title: true, charts: true });

// validPrint keeps only settings the dialog offers; anything else is the default.
export function validPrint(source) {
	const settings = source && typeof source === "object" ? source : {};
	return {
		paper: Object.hasOwn(paperSizes, settings.paper) ? settings.paper : printDefaults.paper,
		orientation: ["auto", "portrait", "landscape"].includes(settings.orientation) ? settings.orientation : printDefaults.orientation,
		fit: ["width", "page", "actual"].includes(settings.fit) ? settings.fit : printDefaults.fit,
		headings: settings.headings !== false,
		gridlines: settings.gridlines !== false,
		rowNumbers: settings.rowNumbers === true,
		title: settings.title !== false,
		// A pivot's charts print below it.
		charts: settings.charts !== false,
	};
}

// savedPrint is what a worksheet stores: only the settings that differ from the
// defaults, or null when none do.
export function savedPrint(settings) {
	const valid = validPrint(settings);
	const changed = Object.fromEntries(Object.entries(valid).filter(([key, value]) => value !== printDefaults[key]));
	return Object.keys(changed).length ? changed : null;
}

// orientationFor resolves "auto": a table wider than a portrait page prints
// landscape.
export function orientationFor(settings, tableWidth) {
	const { orientation, paper } = validPrint(settings);
	if (orientation !== "auto") return orientation;
	return tableWidth > printableWidth(paper, "portrait") ? "landscape" : "portrait";
}

// printableWidth is the width, in CSS pixels, a page leaves inside its margins.
export function printableWidth(paper, orientation) {
	const size = paperSizes[paper] || paperSizes.letter;
	const across = orientation === "landscape" ? size.height : size.width;
	return Math.floor((across - printMargin * 2) * cssPixelsPerInch);
}

// fitScale is how much to shrink a table `tableWidth` pixels wide: 1 at actual
// size or when it fits already, otherwise enough to fit the page's width, but
// never below smallestFitScale.
export function fitScale(settings, tableWidth, orientation) {
	const { fit, paper } = validPrint(settings);
	if (fit !== "width" || !(tableWidth > 0)) return 1;
	const room = printableWidth(paper, orientation);
	if (tableWidth <= room) return 1;
	// A couple of pixels spare, for borders drawn at the edge.
	return Math.max(smallestFitScale, Math.floor((room - 2) / tableWidth * 1000) / 1000);
}

// printableHeight is the height, in CSS pixels, a page leaves inside its margins.
export function printableHeight(paper, orientation) {
	const size = paperSizes[paper] || paperSizes.letter;
	const down = orientation === "landscape" ? size.width : size.height;
	return Math.floor((down - printMargin * 2) * cssPixelsPerInch);
}

// Fit to one page shrinks as far as it must: the person asked for one page.
export const smallestPageScale = 0.1;

// pageFitScale is how much to shrink the whole printout (title, table and
// charts, `width` by `height` pixels) so it prints on one page: 1 when it
// fits already.
export function pageFitScale(settings, width, height, orientation) {
	const { paper } = validPrint(settings);
	if (!(width > 0) || !(height > 0)) return 1;
	// A couple of pixels spare, for borders drawn at the edge.
	const across = (printableWidth(paper, orientation) - 2) / width;
	const down = (printableHeight(paper, orientation) - 2) / height;
	const scale = Math.min(1, across, down);
	return scale >= 1 ? 1 : Math.max(smallestPageScale, Math.floor(scale * 1000) / 1000);
}

// pageRule is the CSS @page rule for the paper and orientation.
export function pageRule(paper, orientation) {
	const name = { letter: "letter", a4: "A4", legal: "legal" }[paper] || "letter";
	return `@page { size: ${name} ${orientation === "landscape" ? "landscape" : "portrait"}; margin: ${printMargin}in; }`;
}

// printScopeNote tells the dialog what will print. `selection` is the
// selected block within the loaded rows: its loaded rows and columns, how many
// rows the whole selection holds (it can run past the loaded page, or cover
// whole columns), and whether it is whole columns.
export function printScopeNote({ pivot = false, charts = 0, loadedRows = 0, first = 1, last = 0, total = null, selection = null, format = (value) => value.toLocaleString("en-US") }) {
	if (pivot) return charts > 0 ? `Prints this pivot as it is shown, with its totals, and ${charts === 1 ? "its chart" : `its ${format(charts)} charts`} below it.` : "Prints this pivot as it is shown, with its totals.";
	const plural = (count, word) => `${format(count)} ${word}${count === 1 ? "" : "s"}`;
	if (selection) {
		const columns = plural(selection.columns, "column");
		if (selection.wholeColumns) return `Prints the selected ${columns} for the ${plural(selection.rows, "row")} loaded on this page. To print other rows, go to their page or filter first.`;
		if (Number.isFinite(selection.selectedRows) && selection.selectedRows > selection.rows) return `Prints the ${plural(selection.rows, "row")} of the selection loaded on this page (of ${format(selection.selectedRows)} selected) and ${columns}. To print the rest, go to their pages.`;
		return `Prints the selected ${plural(selection.rows, "row")} and ${columns}.`;
	}
	return `Prints the ${plural(loadedRows, "row")} loaded on this page (rows ${format(first)}–${format(last)}${Number.isFinite(total) ? ` of ${format(total)}` : ""}). To print other rows, go to their page or filter first.`;
}

// printSubtitle says what the printout holds: which rows of how many, the
// search and filters in force, and when it was printed.
export function printSubtitle({ firstRow, lastRow, totalRows = null, search = "", filters = 0, pivot = false, printedAt = new Date(), format = (value) => value.toLocaleString("en-US") }) {
	const parts = [];
	if (pivot) parts.push("Pivot");
	else if (lastRow >= firstRow) parts.push(`Rows ${format(firstRow)}–${format(lastRow)}${Number.isFinite(totalRows) ? ` of ${format(totalRows)}` : ""}`);
	if (search) parts.push(`Search “${search}”`);
	if (filters > 0) parts.push(filters === 1 ? "1 filter" : `${filters} filters`);
	parts.push(`Printed ${printedAt.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}`);
	return parts.join(" · ");
}
