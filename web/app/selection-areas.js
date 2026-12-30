// The geometry of a selection made of several separate areas, as Ctrl+click
// makes one. An area is { from, to, startColumn, endColumn }: rows of the whole
// result counted from 1, and column indexes, ends included. Whole columns run
// to Infinity, however many rows there are, so a selection stays a short list
// of areas and never a list of cells. Pure functions over plain data.

// How many separate areas one selection may hold: more than anybody clicks,
// few enough to work through on every redraw.
export const maximumAreas = 500;

export const isWholeColumns = (area) => area.to === Infinity;

const overlaps = (one, other) => one.from <= other.to && other.from <= one.to && one.startColumn <= other.endColumn && other.startColumn <= one.endColumn;

const holds = (area, target) => area.from <= target.from && area.to >= target.to && area.startColumn <= target.startColumn && area.endColumn >= target.endColumn;

// areasHold says whether one of the areas covers all of the target.
export const areasHold = (areas, target) => areas.some((area) => holds(area, target));

// without is what is left of an area when a hole is cut out of it: up to four
// areas, the rows above and below it in full and the columns beside it.
function without(area, hole) {
	if (!overlaps(area, hole)) return [area];
	// A row with a column cut out of it is no longer a whole row.
	const { wholeRows: _, ...part } = area;
	const from = Math.max(area.from, hole.from);
	const to = Math.min(area.to, hole.to);
	const pieces = [];
	if (area.from < from) pieces.push({ ...area, to: from - 1 });
	if (area.startColumn < hole.startColumn) pieces.push({ ...part, from, to, endColumn: hole.startColumn - 1 });
	if (area.endColumn > hole.endColumn) pieces.push({ ...part, from, to, startColumn: hole.endColumn + 1 });
	if (area.to > to) pieces.push({ ...area, from: to + 1 });
	return pieces;
}

// takeOut is the areas with the target no longer among them. It is null when
// the target is only part of whole columns, which cannot have a hole.
export function takeOut(areas, target) {
	if (!isWholeColumns(target) && areas.some((area) => isWholeColumns(area) && overlaps(area, target))) return null;
	return areas.flatMap((area) => without(area, target));
}

// separated is the same cells as areas that do not overlap, so each cell is
// counted, totalled and changed once.
export function separated(areas) {
	const kept = [];
	for (const area of areas) {
		let pieces = [area];
		for (const other of kept) {
			if (overlaps(other, area)) pieces = pieces.flatMap((piece) => without(piece, other));
			if (!pieces.length) break;
		}
		kept.push(...pieces);
	}
	return kept;
}

const areaCells = (area) => (area.to - area.from + 1) * (area.endColumn - area.startColumn + 1);

// cellsIn counts the cells of the areas, each once.
export const cellsIn = (areas) => separated(areas).reduce((total, area) => total + areaCells(area), 0);

// joinedStretches puts stretches that touch or overlap together, in order.
function joinedStretches(stretches) {
	const joined = [];
	for (const { from, to } of [...stretches].sort((one, other) => one.from - other.from)) {
		const last = joined.at(-1);
		if (last && from <= last.to + 1) last.to = Math.max(last.to, to);
		else joined.push({ from, to });
	}
	return joined;
}

// lineUp reads the areas as one block with gaps left out, { columns, rows }:
// every column index in it and every stretch of rows. null when they do not
// line up: every one of the rows must be selected in every one of the columns,
// so areas over the same rows, or over the same columns, do.
export function lineUp(areas) {
	if (!areas.length) return null;
	const whole = areas.filter(isWholeColumns).length;
	if (whole && whole < areas.length) return null;
	const across = joinedStretches(areas.map((area) => ({ from: area.startColumn, to: area.endColumn })));
	const columns = across.flatMap(({ from, to }) => Array.from({ length: to - from + 1 }, (_, index) => from + index));
	if (whole) return { columns, rows: [{ from: 1, to: Infinity }] };
	const rows = joinedStretches(areas);
	const height = rows.reduce((total, { from, to }) => total + to - from + 1, 0);
	return cellsIn(areas) === height * columns.length ? { columns, rows } : null;
}

// areasOfCells puts separate cells, { row, column }, into as few areas as runs
// down each column make.
export function areasOfCells(cells) {
	const areas = [];
	for (const { row, column } of [...cells].sort((one, other) => one.column - other.column || one.row - other.row)) {
		const last = areas.at(-1);
		if (last?.startColumn === column && last.to === row - 1) last.to = row;
		else areas.push({ from: row, to: row, startColumn: column, endColumn: column });
	}
	return areas;
}

// columnRuns splits sorted column indexes where one is left out.
export const columnRuns = (columns) => joinedStretches(columns.map((column) => ({ from: column, to: column })));

// areaReference names an area as a spreadsheet does: C:C, 5:5 or B2:D9.
export function areaReference(area, letters) {
	const [first, last] = [letters(area.startColumn), letters(area.endColumn)];
	if (isWholeColumns(area)) return `${first}:${last}`;
	if (area.wholeRows) return `${area.from}:${area.to}`;
	return area.from === area.to && first === last ? `${first}${area.from}` : `${first}${area.from}:${last}${area.to}`;
}

// areasText names the first few areas, and how many more there are.
export function areasText(areas, letters, shown = 4) {
	const names = areas.slice(0, shown).map((area) => areaReference(area, letters));
	return areas.length > shown ? `${names.join(", ")} and ${areas.length - shown} more` : names.join(", ");
}

// On a Mac Command adds to the selection, and Ctrl+click is the right click.
const onMac = (platform) => /mac|iphone|ipad/i.test(String(platform ?? globalThis.navigator?.platform ?? ""));
export const addsToSelection = (event, platform) => Boolean(onMac(platform) ? event.metaKey : event.ctrlKey || event.metaKey);
export const opensMenu = (event, platform) => Boolean(event.ctrlKey && onMac(platform));
