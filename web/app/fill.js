// Filling a range down or right: series detection, formula translation, the
// drag preview and applying the fill as one undoable edit.
import { columnIndexToLetters, inferSeries, projectSeries, translateFormula } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { cellsText, number } from "./format.js";
import { showToast } from "./toast.js";
import { sourceCoordinateForFill } from "./selection.js";
import { formulaCellKey, getCellValue, overlayForCell } from "./cell-values.js";
import { commitEditAction, overlayFromInput } from "./cell-edits.js";
import { refuseSeparateCells, renderSelection, renderSelectionSummary, selectionBounds } from "./grid-selection.js";
import { refuseEdit } from "./protection.js";
import { loadSelectionFirst } from "./selection-rows.js";
import { setLiveText } from "./live-text.js";

function seriesForFill(sourceBounds, direction, row, column, cache) {
	const cacheKey = direction === "up" || direction === "down" ? `column:${column}` : `row:${row}`;
	let descriptor = cache.get(cacheKey);
	if (descriptor === undefined) {
		const coordinates = [];
		if (direction === "up" || direction === "down") {
			for (let sourceRow = sourceBounds.startRow; sourceRow <= sourceBounds.endRow; sourceRow += 1) coordinates.push({ row: sourceRow, column });
		} else {
			for (let sourceColumn = sourceBounds.startColumn; sourceColumn <= sourceBounds.endColumn; sourceColumn += 1) coordinates.push({ row, column: sourceColumn });
		}
		descriptor = coordinates.some((coordinate) => overlayForCell(coordinate.row, coordinate.column)?.kind === "formula")
			? null
			: inferSeries(coordinates.map((coordinate) => getCellValue(coordinate.row, coordinate.column)));
		cache.set(cacheKey, descriptor || false);
	}
	const targetIndex = direction === "up" || direction === "down" ? row - sourceBounds.startRow : column - sourceBounds.startColumn;
	return projectSeries(descriptor || null, targetIndex);
}

export function prepareFillChanges(plan) {
	const { sourceBounds, fillBounds, direction } = plan;
	const cellCount = (fillBounds.endRow - fillBounds.startRow + 1) * (fillBounds.endColumn - fillBounds.startColumn + 1);
	if (cellCount > 10000) throw new Error("Range edits are limited to 10,000 cells at a time");
	const changes = [];
	const seriesCache = new Map();
	for (let row = fillBounds.startRow; row <= fillBounds.endRow; row += 1) {
		for (let column = fillBounds.startColumn; column <= fillBounds.endColumn; column += 1) {
			const source = sourceCoordinateForFill(sourceBounds, direction, row, column);
			const sourceOverlay = overlayForCell(source.row, source.column);
			let next;
			if (sourceOverlay?.kind === "formula") {
				const expression = translateFormula(
					sourceOverlay.value.expression,
					actions.globalRowNumber(row) - actions.globalRowNumber(source.row),
					column - source.column,
				);
				next = overlayFromInput(expression, state.page.columns[column], true, { from: sourceOverlay.value, copied: true });
			} else {
				const series = seriesForFill(sourceBounds, direction, row, column, seriesCache);
				const value = series === null ? getCellValue(source.row, source.column) : series;
				next = overlayFromInput(value, state.page.columns[column], true);
			}
			changes.push({ key: formulaCellKey(row, column), previous: overlayForCell(row, column), next });
		}
	}
	return changes;
}

export function applyFillPlan(plan, label = "Fill range") {
	if (refuseEdit("content")) {
		renderSelection(false);
		return false;
	}
	let changes;
	try {
		changes = prepareFillChanges(plan);
	} catch (error) {
		showToast(error.message || "The selected range cannot be filled");
		renderSelection(false);
		return false;
	}
	if (!commitEditAction(label, changes)) {
		showToast("Fill made no changes");
		renderSelection(false);
		return false;
	}
	const bounds = plan.selectionBounds;
	state.selection = { mode: "cells", anchorRow: bounds.startRow, anchorColumn: bounds.startColumn, focusRow: bounds.endRow, focusColumn: bounds.endColumn };
	actions.persistWorkbook();
	actions.render();
	showToast(`${cellsText(changes.length)} filled`);
	return true;
}

export function fillSelection(direction) {
	const command = direction === "down" ? "Fill down" : "Fill right";
	if (refuseSeparateCells(command) || loadSelectionFirst(command, () => fillSelection(direction))) return;
	const bounds = selectionBounds();
	let sourceBounds;
	let fillBounds;
	if (direction === "down" && bounds.endRow > bounds.startRow) {
		sourceBounds = { ...bounds, endRow: bounds.startRow };
		fillBounds = { ...bounds, startRow: bounds.startRow + 1 };
	} else if (direction === "right" && bounds.endColumn > bounds.startColumn) {
		sourceBounds = { ...bounds, endColumn: bounds.startColumn };
		fillBounds = { ...bounds, startColumn: bounds.startColumn + 1 };
	} else {
		showToast(direction === "down" ? "Select at least two rows to fill down" : "Select at least two columns to fill right");
		return;
	}
	applyFillPlan({ direction, sourceBounds, fillBounds, selectionBounds: bounds }, command);
}

export function renderFillPreview(plan) {
	document.querySelectorAll("#dataGrid .fill-preview").forEach((element) => element.classList.remove("fill-preview"));
	if (!plan) {
		renderSelectionSummary();
		return;
	}
	elements.body.querySelectorAll("td[data-row][data-column]").forEach((cell) => {
		const row = Number(cell.dataset.row);
		const column = Number(cell.dataset.column);
		if (row >= plan.fillBounds.startRow && row <= plan.fillBounds.endRow && column >= plan.fillBounds.startColumn && column <= plan.fillBounds.endColumn) cell.classList.add("fill-preview");
	});
	const cells = (plan.fillBounds.endRow - plan.fillBounds.startRow + 1) * (plan.fillBounds.endColumn - plan.fillBounds.startColumn + 1);
	setLiveText(elements.selectionSummary, `Fill ${currentRangeReference(plan.selectionBounds)}  ·  ${number.format(cells)} new cells`);
}

export function currentRangeReference(bounds) {
	const start = `${columnIndexToLetters(bounds.startColumn)}${actions.globalRowNumber(bounds.startRow)}`;
	const end = `${columnIndexToLetters(bounds.endColumn)}${actions.globalRowNumber(bounds.endRow)}`;
	return start === end ? start : `${start}:${end}`;
}
