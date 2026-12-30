// Pivot charts as cards in a dock below the pivot: drawing the cards, resizing
// their width with the pointer, and the dialog to create, edit and delete one.
// Sizes and decisions are in chart-view.js and the drawing inside a card is in
// chart-render.js; this file reads and writes the live state and the DOM.
import { announce } from "./announce.js";
import { cardImage, chartImageFileName, pngBlob } from "./chart-image.js";
import { openPivotFieldMenu } from "./pivot-field-menu.js";
import { chartColor, otherBeside, maximumAlsoMeasures, measureKeysFor, measureIdentity, normalizeChartObject, renamedColors, rememberColors, resolveMeasures, sortRowNodes, connectedTableForWorksheet } from "./globals.js";
import { setUnavailable } from "./availability.js";
import { elements } from "./elements.js";
import { openDocked } from "./docked-panels.js";
import { editHistoryLimit, pushAction } from "./edit-history.js";
import { onUndoKeydown, undoAction } from "./cell-edits.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { activeConnectedTable, activeWorksheet } from "./workbook-access.js";
import { buildPivotNow, isPivotSheet, openPivotWith, pivotActive, pivotMeasureLabel } from "./pivot-panel.js";
import { renderChartBody } from "./chart-render.js";
import { openEnlargedChart, refreshEnlargedChart, registerChartEnlargeEvents } from "./chart-enlarge.js";
import { shownValueOrder } from "./pivot-grid.js";
import { suggestedChart } from "./chart-table.js";
import { emailOffered } from "./email-offer.js";
import { blankSheetActive } from "./blank-sheet.js";
import { cellTitle, chartDataOf, suggestedCellChart } from "./cell-chart-model.js";
import { cellsReference, matrixOfCells, selectedCellsLayout, tableSelection, typedCellsLayout } from "./chart-cells.js";
import { dimensionLabel } from "./field-keys.js";
import { activeCell } from "./grid-selection.js";
import {
	axisFields, builtPivotOf, isPivotOf, categoryLimitFor, chartPeriods, filteredPeriods, chartTitleText, closeBarsNote, clampedMeasureIndex, defaultChartSize, dialogOptions, dataLabelsNote, dockCardSize, dockHeightBounds, dockPadding, dockToggleLabel, grownDockHeight, horizontalBarsHeight, keyedDockHeight, labelsSuggested, maximumChartSeries, minimumDockHeight, needsPivotMessage, chooseColumnsMessage, startChartMessage, suggestedColumns, pivotForCellsMessage, rowsNotLoadedMessage, cutListMessage, resizedDockHeight, resizedWidth, secondaryAxisSuits, targetColoured,
} from "./chart-view.js";
import { contrastHint, paletteLabels, seriesColor, seriesColorLabels } from "./chart-palettes.js";
import { parseFilterNumber } from "./filter-model.js";
import { shownScope } from "./pivot-scope.js";
import { groupOtherShown, otherShown, withGroupOthersCharted, withOther } from "./pivot-other.js";
import { pivotMatrix } from "./pivot-matrix.js";
import { isPivotActive } from "./worksheet-state.js";

// The chart open in the settings panel, or null: { id, fresh, colors, step }.
// Its settings apply to it as they are made. `fresh` is a chart this panel
// made, whose data labels and secondary axis follow what it plots until they
// are chosen; `colors` are those it remembered as the panel opened; `step` is
// what Ctrl+Z takes back, which the panel's changes go into. `cells` is where a
// chart of cells reads; without it the chart draws the pivot.
let editing = null;

// The values the chart in the settings can plot: its cells' columns of numbers,
// or the pivot's values.
const formMatrix = () => (editing?.cells ? matrixOfCells(editing.cells) : chartMatrix());
const formMeasures = () => (editing?.cells ? formMatrix()?.measures || [] : state.pivot.measures);
const valueLabel = (measure) => (measure?.fromCells ? measure.name : pivotMeasureLabel(measure));

// A field's name as people read it, with its date grouping: "Business date (week)".
const columnLabel = (key) => dimensionLabel(state.availableColumns, key);

// chartDock is the open worksheet's dock settings, saved with the workbook.
function chartDock() {
	const sheet = activeWorksheet();
	if (!sheet) return { collapsed: false, height: 0 };
	sheet.chartDock ||= { collapsed: false, height: 0 };
	return sheet.chartDock;
}

// startDockResize follows a drag on the dock's top edge and saves the height on release.
function startDockResize(event) {
	if (event.button !== 0) return;
	event.preventDefault();
	const dock = chartDock();
	const startY = event.clientY;
	const startHeight = elements.chartDock.getBoundingClientRect().height;
	const available = elements.chartDock.parentElement?.getBoundingClientRect().height || window.innerHeight;
	const move = (moveEvent) => {
		dock.height = resizedDockHeight(startHeight, startY - moveEvent.clientY, available);
		elements.chartDock.style.height = `${dock.height}px`;
	};
	const finish = () => {
		window.removeEventListener("pointermove", move);
		window.removeEventListener("pointerup", finish);
		actions.persistWorkbook();
		renderCharts();
	};
	window.addEventListener("pointermove", move);
	window.addEventListener("pointerup", finish, { once: true });
}

// nudgeDockHeight resizes the dock from the keyboard, as a window splitter:
// ArrowUp and ArrowDown 24 px a step, Home and End to its smallest and largest.
function nudgeDockHeight(event) {
	if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
	event.preventDefault();
	const dock = chartDock();
	const current = elements.chartDock.getBoundingClientRect().height;
	const available = elements.chartDock.parentElement?.getBoundingClientRect().height || window.innerHeight;
	dock.height = keyedDockHeight(event.key, current, available);
	actions.persistWorkbook();
	renderCharts();
}

// describeDockHandle tells a screen reader the dock's height, as a separator's value.
function describeDockHandle() {
	const handle = elements.chartDockHandle;
	if (!handle || elements.chartDock.hidden || chartDock().collapsed) return;
	const height = Math.round(elements.chartDock.getBoundingClientRect().height);
	const available = elements.chartDock.parentElement?.getBoundingClientRect().height || window.innerHeight;
	const bounds = dockHeightBounds(available);
	handle.setAttribute("aria-valuemin", String(bounds.min));
	handle.setAttribute("aria-valuemax", String(bounds.max));
	handle.setAttribute("aria-valuenow", String(Math.min(bounds.max, Math.max(bounds.min, height))));
	handle.setAttribute("aria-valuetext", `Charts ${height} pixels tall`);
}

// activeCharts are the charts on the open worksheet that belong to its table:
// those of its cells, or of its pivot on a pivot's sheet.
// chartsCells says whether the open sheet's charts are of its cells: a blank
// sheet's, and those of a table's own rows. A pivot's sheet charts the pivot.
const chartsCells = () => blankSheetActive() || (!pivotActive() && !isPivotSheet());

function activeCharts() {
	const table = activeConnectedTable();
	return (activeWorksheet()?.objects || []).filter((object) => object.type === "chart" && object.sourceObjectId === table?.id && Boolean(object.config?.cells) === chartsCells());
}

// axisFieldLabels name the fields along a chart's axis, for its default
// title: the pivot's rows, or its columns once rows and columns are switched.
const axisFieldLabels = (config) => ((config?.switched ? state.pivot?.columns : state.pivot?.rows) || []).map(columnLabel);

// showAxisFields names the fields along the axis and what is drawn as series.
function showAxisFields() {
	const { config } = chartFromForm(editedChart(), "fields");
	if (editing?.cells) {
		const matrix = formMatrix();
		const plotted = [matrix?.categoryName || "Rows, in order", plottedLabels(matrix?.measures[config.measureIndex], config).join(", ")];
		[elements.chartCategories.textContent, elements.chartSeries.textContent] = config.switched ? plotted.reverse() : plotted;
		return;
	}
	const { categories, series } = axisFields(config, {
		rows: state.pivot.rows.map(columnLabel),
		columns: state.pivot.columns.map(columnLabel),
		values: plottedLabels(state.pivot.measures[config.measureIndex] || state.pivot.measures[0], config),
	});
	elements.chartCategories.textContent = categories;
	elements.chartSeries.textContent = series;
}

// exportedChart is the chart an Excel file of this worksheet's pivot draws
// beside it: the one selected, or else the first, by its type, title and the
// value it plots. null when the worksheet shows no chart.
export const exportedChart = () => exportedCharts()[0] || null;

// exportedCharts are every chart of the pivot so, that one first: which is
// selected is not kept with the workbook, so a schedule may have another.
export function exportedCharts() {
	// A chart of cells is only on its sheet: no file has it.
	if (chartsCells()) return [];
	const charts = activeCharts();
	const chosen = charts.find((item) => item.id === state.selectedChartId) || charts[0];
	return [chosen, ...charts.filter((item) => item !== chosen)].filter(Boolean).map(chartToExport);
}

function chartToExport(chart) {
	const config = resolveMeasures(chart.config, state.pivot?.measures);
	const type = config?.type || "bar";
	// Values also plotted as lines: over the bars (a combo chart), or beside
	// the first value's lines on a line chart.
	const lines = (type === "bar" && config?.alsoAs === "line") || type === "line" ? config?.alsoMeasures || [] : [];
	return {
		type,
		...(type === "line" && config?.area ? { area: true } : {}),
		...(config?.xTitle ? { xTitle: config.xTitle } : {}),
		...(config?.yTitle ? { yTitle: config.yTitle } : {}),
		...Object.fromEntries(["axisMin", "axisMax", "palette", "seriesColors", "trendline", ...(config?.secondaryAxis && lines.length ? ["rightTitle", "rightMin", "rightMax"] : [])].filter((key) => config?.[key] !== undefined).map((key) => [key, config[key]])),
		// The title the card shows: its own, or "<values> by <row fields>", which a
		// file ends with the periods it has then (a schedule's next month).
		...(chart.title ? {} : { titlePeriods: true }),
		title: chartTitleText({ ...chart, config }, plottedLabels(state.pivot?.measures?.[config?.measureIndex || 0], config), axisFieldLabels(config)) || "",
		measureIndex: config?.measureIndex || 0,
		...(lines.length ? { lineMeasures: lines } : {}),
		...(Number.isFinite(config?.target) ? { target: config.target } : {}),
		...(config?.sort === "value" ? { sorted: true } : {}),
		...(config?.switched ? { switched: true } : {}),
		...(config?.secondaryAxis && lines.length ? { secondaryAxis: true } : {}),
		...(config?.leaveOutOther ? { leaveOutOther: true } : {}),
		...(config?.showLabels ? { showLabels: true } : {}),
	};
}

// startChartResize follows a drag on a card's right edge, saving the new width
// when the pointer is released.
function startChartResize(event, chart, card) {
	if (event.button !== 0) return;
	event.preventDefault();
	state.selectedChartId = chart.id;
	card.classList.add("selected");
	const startX = event.clientX;
	const startWidth = card.getBoundingClientRect().width;
	const move = (moveEvent) => {
		chart.size = { ...chart.size, width: resizedWidth(startWidth, moveEvent.clientX - startX) };
		card.style.width = `${chart.size.width}px`;
	};
	const finish = () => {
		window.removeEventListener("pointermove", move);
		window.removeEventListener("pointerup", finish);
		actions.persistWorkbook();
		renderCharts();
	};
	window.addEventListener("pointermove", move);
	window.addEventListener("pointerup", finish, { once: true });
}

// renderCharts redraws the chart cards for the open worksheet. Charts belong to
// the pivot, so the dock is shown only while the pivot is showing; the charts are
// openPictureMenu offers the chart as a picture: copied for pasting into a
// slide or an email, or saved as a PNG or an SVG file.
function openPictureMenu(button, card) {
	const entries = [
		{ id: "copy", label: "Copy as picture" },
		{ id: "png", label: "Download PNG" },
		{ id: "svg", label: "Download SVG" },
	];
	if (emailOffered()) entries.push({ id: "email", label: "Email this chart and its pivot…" });
	openPivotFieldMenu(button, "", entries, (choice) => (choice === "email" ? emailChart(card) : savePicture(choice, card)).catch((error) => actions.showToast(error.message || "The chart could not be copied")), "Chart picture");
}

// emailChart opens the schedule form with this chart as the one that goes with
// the pivot.
async function emailChart(card) {
	state.selectedChartId = card.dataset.chartId;
	await actions.emailPivot();
}

async function savePicture(choice, card) {
	const image = cardImage(card);
	if (!image) throw new Error("This chart has no picture to copy");
	const title = card.querySelector(".chart-card-header strong")?.textContent || "";
	if (choice === "svg") return downloadBlob(new Blob([image.text], { type: "image/svg+xml" }), chartImageFileName(title, "svg"));
	if (choice === "png") return downloadBlob(await pngBlob(image), chartImageFileName(title, "png"));
	if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") throw new Error("This browser cannot copy pictures; use Download PNG instead");
	// The picture is made inside the write, so the copy keeps the click's permission.
	// The browser may wait on a permission or the window's focus; say so rather
	// than leave the click with no answer.
	actions.showToast("Copying the chart as a picture…");
	let waited;
	const slow = new Promise((resolve, reject) => {
		waited = setTimeout(() => reject(new Error("The browser has not finished copying the picture. Click the page and try again, or use Download PNG.")), pictureCopyWaitMs);
	});
	try {
		await Promise.race([navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob(image) })]), slow]);
	} catch (error) {
		// The browser may refuse pictures on the clipboard; the file still works.
		if (error?.name === "NotAllowedError" || /permission/i.test(error?.message || "")) throw new Error("This browser did not allow a picture on the clipboard. Use Download PNG instead.");
		throw error;
	} finally {
		clearTimeout(waited);
	}
	actions.showToast("Copied the chart as a picture");
}

// pictureCopyWaitMs is how long a picture copy may take before the person is told.
const pictureCopyWaitMs = 6000;

function downloadBlob(blob, fileName) {
	const link = document.createElement("a");
	link.href = URL.createObjectURL(blob);
	link.download = fileName;
	document.body.append(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(link.href), 0);
}

// chartMatrix is the pivot as charts draw it, or null with no pivot shown.
// The chart takes the pivot's rows in the order the pivot shows them (a
// pivot ranked by a shown value, such as attainment, is reordered here).
// Other, when the pivot shows it, is the chart's last slice or bar.
function chartMatrix() {
	const built = state.pivotResult && pivotActive() ? pivotMatrix(state.pivotResult, state.pivot) : null;
	if (!built) return null;
	const ordered = { ...built, rows: periodsInDateOrder(shownValueOrder(sortRowNodes(built.rows, state.pivot.labelSort), built, state.pivot.labelSort)) };
	if (groupOtherShown(state.pivot)) return withGroupOthersCharted(ordered, state.pivot, state.pivotResult);
	return withOther(ordered, state.pivot, built.cutShort || Boolean(state.pivotResult?.rowTotals?.truncated), state.pivotResult?.otherGroups);
}

// chartsSheet is the worksheet the dock was last drawn for.
let chartsSheet = "";

// kept in the workbook and come back when the pivot does.
export function renderCharts() {
	checkChartRequest();
	const allCharts = activeCharts();
	// Each chart of cells has a block of its own; the others share the pivot.
	const onCells = chartsCells() && Boolean(state.page);
	const matrix = onCells ? null : chartMatrix();
	const read = new Map(onCells ? allCharts.map((chart) => [chart.id, matrixOfCells(chart.config.cells)]) : []);
	const matrixOf = (chart) => (onCells ? read.get(chart.id) : matrix);
	drawnCells = onCells ? cellsSignature(allCharts, matrixOf) : "";
	if (pivotActive()) followRenamedValues(allCharts);
	const charts = matrix || onCells ? allCharts : [];
	const dock = chartDock();
	// Opening a sheet without charts takes away the dock the keyboard was on.
	const leaving = chartsSheet !== state.activeWorksheetId && charts.length === 0 && elements.chartDock.contains?.(document.activeElement);
	chartsSheet = state.activeWorksheetId;
	elements.chartDock.hidden = charts.length === 0;
	if (leaving) elements.grid.focus({ preventScroll: true });
	elements.chartDock.classList.toggle("collapsed", dock.collapsed);
	// A height saved before the minimum was raised is drawn at the minimum.
	elements.chartDock.style.height = dock.height && !dock.collapsed ? `${Math.max(minimumDockHeight, dock.height)}px` : "";
	elements.chartDockHandle.hidden = dock.collapsed;
	elements.chartDockToggle.textContent = dockToggleLabel(charts.length, dock.collapsed);
	// Read without its arrow, which aria-expanded says.
	elements.chartDockToggle.setAttribute("aria-label", `Charts (${charts.length})`);
	elements.chartDockToggle.setAttribute("aria-expanded", String(!dock.collapsed));
	elements.chartDockToggle.title = dock.collapsed ? "Show charts" : "Hide charts";
	if (charts.length && !dock.collapsed && !dock.height) growDock(charts, matrixOf);
	describeDockHandle();
	const fragment = document.createDocumentFragment();
	// The card area is measured once it is visible, so the cards fit it. A
	// collapsed dock draws nothing and redraws when it is expanded.
	const area = { width: elements.chartCards.clientWidth, height: elements.chartCards.clientHeight, alone: charts.length === 1 };
	// Not while it is being set up: the series of a layout tried and left would
	// keep the first colors of the palette.
	for (const chart of charts) if (chart.id !== editing?.id) rememberSeriesColors(chart, matrixOf(chart));
	for (const chart of dock.collapsed ? [] : charts) {
		const matrix = matrixOf(chart);
		const size = dockCardSize(chart, area);
		const card = document.createElement("article");
		card.className = `chart-card${state.selectedChartId === chart.id ? " selected" : ""}`;
		card.dataset.chartId = chart.id;
		card.style.width = `${size.width}px`;
		card.style.height = `${size.height}px`;
		const header = document.createElement("header");
		header.className = "chart-card-header";
		const title = document.createElement("strong");
		title.textContent = shownTitle(chart, matrix);
		const edit = document.createElement("button");
		edit.type = "button";
		edit.textContent = "✎";
		edit.title = "Edit chart";
		edit.setAttribute("aria-label", `Edit ${title.textContent}`);
		edit.addEventListener("click", () => openChartDialog(chart));
		const close = document.createElement("button");
		close.type = "button";
		close.className = "chart-delete-button";
		// In words: a cross reads as closing the chart, which would keep it.
		close.textContent = "Delete";
		close.title = "Delete chart";
		close.setAttribute("aria-label", `Delete ${title.textContent}`);
		close.addEventListener("click", () => removeChart(chart.id));
		const asTable = document.createElement("button");
		const showing = chart.config.showTable === true;
		asTable.type = "button";
		asTable.className = "chart-table-button";
		asTable.textContent = "▦";
		asTable.title = showing ? "View as chart" : "View as table";
		asTable.setAttribute("aria-label", `View ${title.textContent} as a table`);
		asTable.setAttribute("aria-pressed", String(showing));
		asTable.addEventListener("click", () => {
			chart.config = { ...chart.config, showTable: !showing };
			actions.persistWorkbook();
			renderCharts();
			elements.chartCards.querySelector(`[data-chart-id="${CSS.escape(chart.id)}"] .chart-table-button`)?.focus();
		});
		const picture = document.createElement("button");
		picture.type = "button";
		picture.className = "chart-image-button";
		picture.textContent = "⤓";
		picture.setAttribute("aria-label", emailOffered() ? `Copy, download or email ${title.textContent}` : `Copy or download ${title.textContent} as a picture`);
		picture.setAttribute("aria-haspopup", "menu");
		const enlarge = document.createElement("button");
		enlarge.type = "button";
		enlarge.className = "chart-enlarge-button";
		enlarge.textContent = "⤢";
		enlarge.title = "Enlarge";
		enlarge.setAttribute("aria-label", `Enlarge ${title.textContent}`);
		enlarge.setAttribute("aria-haspopup", "dialog");
		enlarge.addEventListener("click", () => openEnlargedChart(chart, matrix, title.textContent));
		header.append(title, edit, picture, asTable, enlarge, close);
		const body = document.createElement("div");
		body.className = "chart-card-body";
		renderChartBody(body, { ...chart, size }, matrix, title.textContent);
		if (chart.id === editing?.id) noteLabelsFit(chart.config, size, matrix);
		// A KPI and the table view have no plot to make a picture of.
		const drawable = Boolean(body.querySelector("svg"));
		setUnavailable(picture, drawable ? "" : showing ? "Switch back to the chart to copy it as a picture" : "A KPI card has no picture to copy");
		if (drawable) picture.title = emailOffered() ? "Copy or download as a picture, or email" : "Copy or download as a picture";
		picture.addEventListener("click", () => openPictureMenu(picture, card));
		const resize = document.createElement("div");
		resize.className = "chart-resize-handle";
		resize.setAttribute("aria-label", "Resize chart width");
		resize.addEventListener("pointerdown", (event) => startChartResize(event, chart, card));
		card.addEventListener("pointerdown", () => {
			state.selectedChartId = chart.id;
			for (const sibling of elements.chartCards.querySelectorAll(".chart-card")) sibling.classList.toggle("selected", sibling === card);
		});
		card.append(header, body, resize);
		fragment.append(card);
	}
	// A redraw replaces every control, so focus goes back to the same one.
	const focused = elements.chartCards.contains?.(document.activeElement) ? document.activeElement : null;
	const focusedChart = focused?.closest?.("[data-chart-id]")?.dataset.chartId;
	const focusedControl = focused?.classList?.[0];
	// Edit and Delete have no class of their own: their place in the heading finds them.
	const headerPlace = focused?.parentElement?.className === "chart-card-header" ? [...focused.parentElement.children].indexOf(focused) : -1;
	elements.chartCards.replaceChildren(fragment);
	if (focusedChart && focusedControl) {
		elements.chartCards.querySelector(`[data-chart-id="${CSS.escape(focusedChart)}"] .${CSS.escape(focusedControl)}`)?.focus({ preventScroll: true });
	} else if (focusedChart && headerPlace >= 0) {
		elements.chartCards.querySelector(`[data-chart-id="${CSS.escape(focusedChart)}"] .chart-card-header`)?.children[headerPlace]?.focus({ preventScroll: true });
	}
	refreshEnlargedChart(charts, matrixOf, (chart) => shownTitle(chart, matrixOf(chart)));
	elements.chartButton.classList.toggle("active", allCharts.length > 0 && Boolean(matrix || onCells));
	// Its highlight says the sheet has charts; its name says so too.
	elements.chartButton.setAttribute("aria-label", allCharts.length ? `Chart: ${allCharts.length} on this sheet` : "Chart");
	elements.chartButton.title = allCharts.length && !matrix && !onCells ? "Charts are shown while the pivot is open" : "";
}

// What the charts of cells were last drawn from, so typing elsewhere on the
// sheet does not draw them again.
let drawnCells = "";
const cellsSignature = (charts, matrixOf) => JSON.stringify([state.activeWorksheetId, charts.map((chart) => {
	const matrix = matrixOf(chart);
	return matrix && [chart.id, matrix.categoryName, matrix.measures, matrix.rows.map((row) => [row.key, row.label]), [...matrix.rowTotals.values()], matrix.left];
})]);

// redrawCellCharts draws the charts of a sheet's cells again once those
// cells changed: typed in, undone, formatted, or worked out by a formula.
export function redrawCellCharts() {
	if (!state.page || !chartsCells()) return;
	const charts = activeCharts();
	if (!charts.length || cellsSignature(charts, (chart) => matrixOfCells(chart.config.cells)) === drawnCells) return;
	renderCharts();
	if (editing?.cells) refreshCellSettings();
}

// The names a sheet's pivot values had when its charts were last drawn.
const valueNames = new Map();

// followRenamedValues moves the colours its charts remember to a value's new
// name, however it was renamed (in the panel, or by Undo).
function followRenamedValues(charts) {
	const seen = new Map();
	const now = new Map((state.pivot?.measures || []).map((measure) => {
		const identity = measureIdentity(measure);
		seen.set(identity, (seen.get(identity) || 0) + 1);
		return [`${seen.get(identity)} ${identity}`, pivotMeasureLabel(measure)];
	}));
	const before = valueNames.get(state.activeWorksheetId) || new Map();
	valueNames.set(state.activeWorksheetId, now);
	const renames = new Map([...now].filter(([key, name]) => before.has(key) && before.get(key) !== name).map(([key, name]) => [before.get(key), name]));
	if (!renames.size) return;
	for (const chart of charts) {
		// A pie's colours are its slices', which are not values.
		if (!chart.config?.seriesColors || ["pie", "donut"].includes(chart.config.type)) continue;
		chart.config = { ...chart.config, seriesColors: renamedColors(chart.config.seriesColors, renames) };
	}
}

// growDock makes room for the charts when nobody has sized the dock: they take
// the space a short pivot leaves blank under it, and a Top 10 of bars across
// is read with all its names and labels as it opens.
function growDock(charts, matrixOf) {
	if (!elements.chartDock.getBoundingClientRect) return;
	const cards = elements.chartCards.clientHeight;
	const wanted = Math.max(0, ...charts.map((chart) => (chart.config?.type === "horizontal_bar" ? horizontalBarsHeight(dockCardSize(chart, { width: elements.chartCards.clientWidth, height: cards, alone: charts.length === 1 }).width, drawnData(matrixOf(chart), chart.config)) : 0)));
	const table = pivotActive() ? elements.grid?.firstElementChild : null;
	const spare = table?.offsetHeight ? Math.max(0, elements.grid.clientHeight - table.offsetHeight - dockPadding) : 0;
	if (!cards || (!wanted && !spare)) return;
	const available = elements.chartDock.parentElement?.getBoundingClientRect().height || window.innerHeight;
	const height = grownDockHeight(elements.chartDock.getBoundingClientRect().height, cards, Math.max(wanted ? wanted + dockPadding : 0, cards + spare), available);
	if (height) elements.chartDock.style.height = `${height}px`;
}

// rememberSeriesColors keeps with a chart the colours its series are drawn in,
// by name, so filtering a region out later leaves the others as they were. A
// chart saved with colours by place has them named here, from what it draws
// now. It is saved with the workbook's next change.
function rememberSeriesColors(chart, matrix) {
	const data = ["kpi", "waterfall", "scatter"].includes(chart.config?.type) ? null : drawnData(matrix, chart.config);
	if (!data?.colors.length) return;
	const seriesColors = rememberColors(chart.config.seriesColors, data.colors);
	if (seriesColors === chart.config.seriesColors) return;
	const { seriesColors: _, ...rest } = chart.config;
	chart.config = { ...rest, ...(seriesColors?.length ? { seriesColors } : {}) };
}

// A chart asked for before there is a pivot to draw waits for it, as
// state.chartAfterPivot = { sheet, building, settings }: the worksheet the pivot is made
// on, and whether its build has begun. The Pivot panel says so meanwhile.
function requestChart() {
	const building = state.pivotStatus === "building";
	// Asked for while a pivot is being built, its settings open with it.
	state.chartAfterPivot = { sheet: state.activeWorksheetId, building, settings: building };
	showChartRequest();
}

function showChartRequest() {
	if (elements.pivotChartNote) elements.pivotChartNote.hidden = state.chartAfterPivot?.sheet !== state.activeWorksheetId;
}

// dropChartRequest forgets it: the person chose not to have the chart, or
// left the pivot it was for.
export function dropChartRequest() {
	if (!state.chartAfterPivot) return;
	state.chartAfterPivot = null;
	showChartRequest();
}

// The chart added while the Pivot panel is still open: its kind follows the
// fields as they are chosen, until the panel closes or the chart is changed.
let settling = null;

// checkChartRequest adds the chart asked for once the pivot has figures, and
// drops the request when its build was cancelled or another sheet is shown.
export function checkChartRequest() {
	const request = state.chartAfterPivot;
	if (settling && settling.sheet !== state.activeWorksheetId) settling = null;
	if (!request) {
		if (settling && state.pivotResult && settling.result !== state.pivotResult) settleChart();
		return;
	}
	if (state.pivotStatus === "building") request.building = true;
	if (request.sheet !== state.activeWorksheetId || (request.building && state.pivotStatus === "cancelled")) {
		dropChartRequest();
		return;
	}
	if (!state.pivotResult || state.pivotStale || !pivotActive()) return;
	dropChartRequest();
	// The sheet's own chart is back with its pivot: that is the one asked for.
	if (activeCharts().length) return;
	if (!chartMatrix()?.rows.length || !hasFigures(chartMatrix())) {
		actions.showToast("No chart was added: this pivot has no numbers to draw. Choose a value to add up, then choose Chart.");
		return;
	}
	// Asked for before any field was chosen, the chart is added beside the open
	// Pivot panel, so choosing fields goes on; otherwise its settings open, as
	// they do from the button.
	const { sheet, settings } = request;
	queueMicrotask(() => {
		if (state.activeWorksheetId !== sheet || !state.pivotResult || elements.chartDialog.open || activeCharts().length) return;
		if (settings || elements.pivotPanel.hidden) openChartDialog();
		else addChartBesidePanel();
	});
}

const hasFigures = (matrix) => matrix.measures.some((_, measureIndex) => {
	const data = drawnData(matrix, { type: "bar", measureIndex });
	return data?.series.some((series) => series.values.some((value) => value !== null));
});

function addChartBesidePanel() {
	editing = { id: "", fresh: true, touched: false, step: null };
	fillForm(null);
	const chart = addChart();
	const title = shownTitle(chart, chartMatrix());
	settling = { id: chart.id, sheet: state.activeWorksheetId, choices: choicesOf(chart), result: state.pivotResult };
	editing = null;
	state.editingChartId = "";
	chartDock().collapsed = false;
	renderCharts();
	announce(`Chart added: ${title}`);
}

// choicesOf is what a person may have set of a chart by hand. The values it
// plots are left out, as they follow the pivot by themselves.
function choicesOf(chart) {
	const { seriesColors, measureKeys, measureIndex, yMeasureIndex, alsoMeasures, ...rest } = chart.config;
	return JSON.stringify([chart.title, rest]);
}

// settleChart suggests the kind of that chart again for the pivot as it is now.
function settleChart() {
	const chart = activeCharts().find((item) => item.id === settling.id);
	if (!chart || editing || settling.choices !== choicesOf(chart)) {
		settling = null;
		return;
	}
	editing = { id: chart.id, fresh: true, touched: false, step: null };
	state.editingChartId = chart.id;
	fillForm(null);
	Object.assign(chart, lookOf(chartFromForm(chart, chart.id)));
	editing = null;
	state.editingChartId = "";
	settling = elements.pivotPanel.hidden ? null : { ...settling, choices: choicesOf(chart), result: state.pivotResult };
	actions.persistWorkbook();
}

// showSheetChart goes to the chart a pivot sheet already has.
function showSheetChart() {
	const chart = activeCharts().at(-1);
	if (!chart) return;
	state.selectedChartId = chart.id;
	chartDock().collapsed = false;
	renderCharts();
	elements.chartCards.querySelector(".chart-card.selected")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
	focusChart(chart.id);
}

// chartExistingPivot goes to the pivot already made from this worksheet, and
// shows its chart, or opens a new one there once it is read, rather than
// starting another pivot or adding a second chart like the first. A new pivot
// asked for instead is of the columns that were selected (`selection`), if any.
async function chartExistingPivot(sheet, selection) {
	const from = state.activeWorksheetId;
	const charted = (sheet.objects || []).some((object) => object.type === "chart");
	actions.switchWorksheet(sheet.id);
	const here = () => state.activeWorksheetId === sheet.id;
	actions.showToast(charted ? `This is the chart of ${sheet.name}, the pivot made from that worksheet. Choose Chart here to add another.` : `A chart draws a pivot: this is ${sheet.name}, the one made from that worksheet`, {
		label: "New pivot instead",
		run: () => {
			if (!here()) return;
			// The chart just made here was not what was asked for.
			const made = editing?.fresh ? editing : null;
			if (made && removeChart(made.id, { record: false })) state.editUndo = state.editUndo.filter((action) => action !== made.step);
			else if (elements.chartDialog.open) elements.chartDialog.close();
			actions.switchWorksheet(from);
			if (selection) chartColumns(selection);
			else elements.pivotButton.click();
		},
	});
	for (let waited = 0; here() && !state.pivotResult && state.pivotStatus !== "building" && waited < 15000; waited += 100) await new Promise((resolve) => setTimeout(resolve, 100));
	if (!here()) return;
	if (charted) {
		for (let waited = 0; here() && !state.pivotResult && state.pivotStatus === "building" && waited < 120000; waited += 100) await new Promise((resolve) => setTimeout(resolve, 100));
		if (here() && state.pivotResult && !elements.chartDialog.open) showSheetChart();
	} else if (state.pivotResult) openChartDialog();
	else if (state.pivotStatus === "building") requestChart();
}

// chartColumns makes a pivot of the columns selected on a table, over the rows
// its sheet shows, and charts it. A very large read is asked about first, and
// said no to, waits for Update. `existing` is a pivot already made from the
// sheet, of something else: the message offers to go there.
async function chartColumns({ keys, reason }, existing = null) {
	const opening = openPivotWith(keys, { everyRow: reason !== "partial" });
	requestChart();
	const sheet = state.activeWorksheetId;
	const placed = await opening;
	if (!placed) return;
	const building = !placed.waits || (placed.rows.length > 0 && await buildPivotNow());
	if (state.activeWorksheetId !== sheet) return;
	actions.showToast(pivotForCellsMessage(reason, placed, !building), ...(existing && existing.id !== sheet ? [{ label: `Go to ${existing.name}`, run: () => actions.switchWorksheet(existing.id) }] : []));
}

function openChartDialog(chart = null) {
	if (state.page && (blankSheetActive() || chart?.config?.cells)) {
		openCellChart(chart);
		return;
	}
	// While the pivot is being built, the chart waits for it rather than
	// sending the user back to the pivot settings.
	if (!chart && pivotActive() && !state.pivotResult && state.pivotStatus === "building") {
		requestChart();
		actions.showToast("The chart settings open once the pivot is ready");
		return;
	}
	if (!chart && (!state.pivotResult || !pivotActive())) {
		// A chart summarises a pivot, which Snowflake aggregates over the whole table, so
		// take the user there instead of stopping at a message.
		// Cells of a table whose rows are all loaded are charted as they are.
		const selection = state.page && chartsCells() ? tableSelection() : null;
		if (selection?.cells) {
			showSettings(null, selection.cells);
			return;
		}
		const made = (wanted = () => true) => (state.page && !activeConnectedTable()?.pivotSheet ? builtPivotOf(state.worksheets, state.activeWorksheetId, (sheet) => {
			const table = connectedTableForWorksheet(sheet);
			return { follows: table?.followsWorksheetId, built: isPivotActive(table?.view?.pivot) && wanted(table.view) };
		}) : null);
		const existing = made();
		const same = selection ? made((view) => isPivotOf(view, selection.keys, state)) : existing;
		// One cell chooses no columns, and that pivot has its chart: rather than
		// go to that one, start another and offer the way there.
		const charted = !selection && existing && (existing.objects || []).some((object) => object.type === "chart");
		if (same && !charted) {
			chartExistingPivot(same, selection);
			return;
		}
		if (selection) {
			chartColumns(selection, existing);
			return;
		}
		const buildOne = () => {
			if (state.page && elements.pivotPanel.hidden) elements.pivotButton.click();
			if (state.page) requestChart();
		};
		const goTo = () => (charted && existing.id !== state.activeWorksheetId ? [{ label: `Go to ${existing.name}`, run: () => actions.switchWorksheet(existing.id) }] : []);
		// Beside a table's rows nothing says which columns to chart, so no pivot
		// sheet is made until it is asked for: one left empty only gets in the way.
		if (state.page && !activeConnectedTable()?.pivotSheet && !pivotActive()) {
			const start = suggestedColumns(state.page.columns, state.page.columns[activeCell().column]?.key);
			const chartThem = start ? [{ label: `Chart ${start.measure.label} by ${start.category.label}`, run: () => chartColumns({ keys: [start.category.key, start.measure.key], reason: "suggested" }, existing) }] : [];
			actions.showToast(start ? startChartMessage : chooseColumnsMessage, [...chartThem, { label: "Build a pivot", run: () => { buildOne(); actions.showToast(needsPivotMessage, goTo()); } }, ...goTo()]);
			return;
		}
		buildOne();
		actions.showToast(needsPivotMessage, goTo());
		return;
	}
	// Chart pressed again on a new chart just as it was made: it is that one,
	// not a second like it.
	if (!chart && elements.chartDialog.open && editing?.fresh && !editing.touched && editedChart()) {
		elements.chartTitle.focus();
		return;
	}
	// A new chart's data labels and secondary axis follow what it plots until
	// they are chosen; one made before keeps its own.
	showSettings(chart, null);
}

// openCellChart opens the settings of a chart of this sheet's cells, or adds
// one of the cells selected, saying why when they have nothing to plot.
function openCellChart(chart) {
	if (chart) {
		const read = matrixOfCells(chart.config.cells);
		if (read?.notLoaded) actions.showToast(read.listCut ? cutListMessage : rowsNotLoadedMessage);
		else showSettings(chart, chart.config.cells);
		return;
	}
	if (elements.chartDialog.open && editing?.fresh && !editing.touched && editedChart()) {
		elements.chartTitle.focus();
		return;
	}
	const { cells, problem } = selectedCellsLayout();
	if (problem) actions.showToast(problem);
	else showSettings(null, cells);
}

// showSettings opens the settings beside the grid on a chart, or on a new one,
// which it adds.
function showSettings(chart, cells) {
	settling = null;
	editing = { id: chart?.id || "", fresh: !chart, touched: false, colors: chart?.config?.seriesColors, step: null, ...(cells ? { cells } : {}) };
	state.editingChartId = chart?.id || "";
	if (chart) state.selectedChartId = chart.id;
	fillForm(chart);
	chartDock().collapsed = false;
	const like = chart ? null : addChart() && chartLike(editedChart());
	showFormChoices();
	renderCharts();
	openDocked(elements.chartDialog, "chart", { returnTo: () => elements.chartCards.querySelector(`[data-chart-id="${CSS.escape(state.selectedChartId || "none")}"] button`) || elements.chartButton });
	elements.chartCards.querySelector(".chart-card.selected")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
	elements.chartTitle.focus();
	if (!chart) announce(`Chart added: ${shownTitle(editedChart(), formMatrix()) || "chart"}`);
	if (like) actions.showToast("This sheet already had a chart like this one. Change the new one here, or choose Delete chart.");
}

// chartLike is another chart of the sheet that draws the same as this one.
function chartLike(chart) {
	const drawn = ({ config }) => {
		const { seriesColors, showTable, ...rest } = config;
		return JSON.stringify(rest);
	};
	return activeCharts().find((other) => other.id !== chart.id && drawn(other) === drawn(chart));
}

// fillForm puts a chart's settings in the panel, or those suggested for a new one.
function fillForm(chart) {
	chosenByHand.clear();
	const cells = editing.cells;
	elements.chartDialogTitle.textContent = chart ? "Edit chart" : "New chart";
	elements.chartTitle.value = chart?.title || "";
	describeForm(cells);
	const matrix = formMatrix();
	const measures = formMeasures();
	const suggested = cells ? suggestedCellChart(matrix) : suggestedChart(state.pivot, state.availableColumns, { rows: matrix?.rows.length, columns: matrix?.columns.length });
	// An area chart is a line chart with the space under its lines filled.
	elements.chartType.value = chart?.config?.type === "line" && chart.config.area ? "area" : chart?.config?.type || suggested.type;
	elements.chartSort.value = (chart ? chart.config?.sort : suggested.sort) || "pivot";
	elements.chartSwitch.checked = chart ? chart.config?.switched === true : suggested.switched === true;
	elements.chartMeasure.replaceChildren();
	measures.forEach((measure, index) => elements.chartMeasure.append(new Option(valueLabel(measure), String(index))));
	// The chart's values where they are in the pivot now.
	const saved = chart ? resolveMeasures(chart.config, measures) : null;
	elements.chartMeasure.value = String(clampedMeasureIndex(saved?.measureIndex, measures.length));
	elements.chartYMeasure.replaceChildren();
	measures.forEach((measure, index) => elements.chartYMeasure.append(new Option(valueLabel(measure), String(index))));
	elements.chartYMeasure.value = String(clampedMeasureIndex(saved?.yMeasureIndex ?? 1, measures.length));
	// A new chart of cells draws every column of numbers.
	renderAlsoValues(saved?.alsoMeasures || (cells && !chart ? measures.map((_, index) => index).slice(1) : []));
	elements.chartAlsoAs.value = chart?.config?.alsoAs === "line" ? "line" : "same";
	elements.chartSecondaryAxis.checked = chart?.config?.secondaryAxis === true;
	if (elements.chartWaterfallStart) elements.chartWaterfallStart.checked = chart?.config?.waterfallStart === true;
	if (elements.chartTargetColors) elements.chartTargetColors.checked = chart?.config?.targetColors === true;
	elements.chartShowLegend.checked = chart?.config?.showLegend !== false;
	// Offered while the pivot shows an Other row.
	elements.chartIncludeOtherLabel.hidden = Boolean(cells) || !(otherShown(state.pivot) || groupOtherShown(state.pivot)) || state.pivotResult?.otherGroups === 0;
	elements.chartIncludeOther.checked = chart?.config?.leaveOutOther !== true;
	elements.chartShowLabels.checked = chart?.config?.showLabels === true;
	elements.chartTarget.value = Number.isFinite(chart?.config?.target) ? targetText(chart.config.target, saved.measureIndex) : "";
	elements.chartAxisMin.value = Number.isFinite(chart?.config?.axisMin) ? targetText(chart.config.axisMin, saved.measureIndex) : "";
	elements.chartXTitle.value = chart?.config?.xTitle || "";
	elements.chartYTitle.value = chart?.config?.yTitle || "";
	elements.chartAxisMax.value = Number.isFinite(chart?.config?.axisMax) ? targetText(chart.config.axisMax, saved.measureIndex) : "";
	// The right axis's bounds read as its own values do.
	const right = saved?.alsoMeasures?.[0] ?? saved?.measureIndex;
	elements.chartRightMin.value = Number.isFinite(chart?.config?.rightMin) ? targetText(chart.config.rightMin, right) : "";
	elements.chartRightMax.value = Number.isFinite(chart?.config?.rightMax) ? targetText(chart.config.rightMax, right) : "";
	elements.chartRightTitle.value = chart?.config?.rightTitle || "";
	elements.chartTrendline.checked = chart?.config?.trendline === true;
	elements.chartPalette.replaceChildren(...Object.entries(paletteLabels).map(([value, label]) => new Option(label, value)));
	elements.chartPalette.value = chart?.config?.palette || "standard";
	chosenColors = new Map((chart?.config?.seriesColors || []).filter((item) => item.color).map((item) => [item.name, item.color]));
	elements.chartSeriesColors.replaceChildren();
	updateChartDialogOptions();
	suggestOptions();
}

// describeForm words the settings for a chart of cells or of a pivot, and
// leaves out what only a pivot has.
function describeForm(cells) {
	elements.chartCellsLabel.hidden = !cells;
	elements.chartCells.setCustomValidity?.("");
	elements.chartCells.value = cells ? cellsReference(cells) : "";
	elements.chartAbout.textContent = cells ? "Kept with this sheet. Changes here show, and are kept, as you make them." : "Kept with this pivot. Changes here show, and are kept, as you make them.";
	elements.chartLimits.hidden = Boolean(cells);
	elements.chartCellLimits.hidden = !cells;
	for (const option of elements.chartSort.options || []) if (option.value === "pivot") option.textContent = cells ? "As in the cells" : "As in the pivot";
	// A total of a pivot is a figure of its own; a total of cells is a formula's.
	for (const option of elements.chartType.options || []) if (option.value === "kpi") option.hidden = option.disabled = Boolean(cells);
}

// applyCells points the chart at the cells typed in its settings, and plots
// every column of numbers in them.
function applyCells() {
	if (!editing?.cells || !elements.chartDialog.open) return;
	const { cells, problem } = typedCellsLayout(elements.chartCells.value);
	elements.chartCells.setCustomValidity?.(problem || "");
	if (problem) {
		elements.chartCells.reportValidity?.();
		return;
	}
	if (JSON.stringify(cells) === JSON.stringify(editing.cells)) return;
	editing.cells = cells;
	listCellValues(0, null);
}

// refreshCellSettings renames the values listed after their headings changed.
function refreshCellSettings() {
	const chosen = Number(elements.chartMeasure.value);
	listCellValues(chosen, checkedAlsoValues());
	showFormChoices();
}

function listCellValues(chosen, also) {
	const measures = formMeasures();
	for (const list of [elements.chartMeasure, elements.chartYMeasure]) {
		const was = Number(list.value);
		list.replaceChildren(...measures.map((measure, index) => new Option(valueLabel(measure), String(index))));
		list.value = String(clampedMeasureIndex(also ? was : list === elements.chartMeasure ? chosen : 1, measures.length));
	}
	renderAlsoValues(also || measures.map((_, index) => index).filter((index) => index !== chosen));
	updateChartDialogOptions();
}

// addChart puts the chart the new settings describe on the worksheet: it
// belongs to the pivot from here, whatever becomes of the panel. It is one
// step for Ctrl+Z, with what the panel goes on to change.
function addChart() {
	const chart = chartFromForm(null, crypto.randomUUID());
	const sheet = activeWorksheet();
	sheet.objects ||= [];
	const index = sheet.objects.length;
	sheet.objects.push(chart);
	editing.id = chart.id;
	editing.step = { label: "Insert chart", domain: "chart", previous: { removed: chart.id }, next: { chart, index } };
	pushAction(state.editUndo, editing.step, editHistoryLimit);
	state.editRedo = [];
	state.editingChartId = chart.id;
	state.selectedChartId = chart.id;
	actions.persistWorkbook();
	return chart;
}

// renderAlsoValues lists the pivot's other values as boxes to tick, keeping
// those ticked; the value chosen above is not offered again.
function renderAlsoValues(ticked = checkedAlsoValues()) {
	const chosen = Number(elements.chartMeasure.value);
	const keep = new Set(ticked.map(Number));
	elements.chartAlsoList.replaceChildren(...formMeasures().flatMap((measure, index) => {
		if (index === chosen) return [];
		const label = document.createElement("label");
		const box = document.createElement("input");
		box.type = "checkbox";
		box.value = String(index);
		box.checked = keep.has(index);
		label.append(box, ` ${valueLabel(measure)}`);
		return [label];
	}));
	limitAlsoValues();
}

const checkedAlsoValues = () => [...elements.chartAlsoList.querySelectorAll("input:checked")].map((box) => Number(box.value));

// limitAlsoValues leaves the unticked boxes unavailable once three are ticked.
function limitAlsoValues() {
	const full = !editing?.cells && checkedAlsoValues().length >= maximumAlsoMeasures;
	for (const box of elements.chartAlsoList.querySelectorAll("input")) box.disabled = full && !box.checked;
}

// chosenChartType is the chart type the dialog's choice is drawn as: Area is
// a line chart, filled.
const chosenChartType = () => (elements.chartType.value === "area" ? "line" : elements.chartType.value);

function updateChartDialogOptions() {
	const options = dialogOptions(chosenChartType());
	// Bars and lines draw more than one value; a pie, scatter or KPI shows one.
	const several = ["bar", "horizontal_bar", "stacked_bar", "line"].includes(chosenChartType()) && formMeasures().length > 1;
	elements.chartAlso.hidden = !several;
	elements.chartAlsoAsLabel.hidden = chosenChartType() !== "bar";
	// A second scale suits bars and lines; stacked bars add up on one.
	elements.chartSecondaryAxisLabel.hidden = !["bar", "line"].includes(chosenChartType());
	// Categories and series swap where both are drawn.
	elements.chartSwitchLabel.hidden = !["bar", "horizontal_bar", "stacked_bar", "line"].includes(chosenChartType());
	// A waterfall may start from a balance (budget) and step to the end (actual).
	if (elements.chartWaterfallStartLabel) elements.chartWaterfallStartLabel.hidden = chosenChartType() !== "waterfall";
	// Bars, upright or across, can be coloured by whether they meet the target.
	if (elements.chartTargetColorsLabel) elements.chartTargetColorsLabel.hidden = !["bar", "horizontal_bar"].includes(chosenChartType());
	elements.chartTrendlineLabel.hidden = !["bar", "line"].includes(chosenChartType());
	elements.chartColors.hidden = ["kpi", "waterfall"].includes(chosenChartType());
	if (several) renderAlsoValues();
	setUnavailable(elements.chartShowLegend, options.legendDisabled ? "This kind of chart has no legend" : "");
	setUnavailable(elements.chartShowLabels, options.labelsDisabled ? "This kind of chart has no value labels" : "");
	setUnavailable(elements.chartSort, options.sortDisabled ? editing?.cells ? "This kind of chart keeps the cells' order" : "This kind of chart keeps the pivot's order" : "");
	elements.chartYMeasureLabel.hidden = !options.secondValue;
	elements.chartTargetLabel.hidden = !["bar", "horizontal_bar", "stacked_bar", "line"].includes(chosenChartType());
	elements.chartAxisBounds.hidden = !["bar", "stacked_bar", "line"].includes(chosenChartType());
	elements.chartAxisTitles.hidden = !["bar", "stacked_bar", "line", "waterfall"].includes(chosenChartType());
	elements.chartMeasureLabel.textContent = options.secondValue ? "Horizontal value" : "Value";
	showDefaultTitle();
}

// showDefaultTitle puts the title the chart gets when it is left empty in the title box.
function showDefaultTitle() {
	const measure = formMeasures()[Number(elements.chartMeasure.value)] || formMeasures()[0];
	const matrix = measure ? formMatrix() : null;
	const { config } = chartFromForm(editedChart(), "title");
	if (editing?.cells) {
		elements.chartTitle.placeholder = measure ? cellTitle({}, plottedLabels(measure, config), matrix.categoryName) : "Chart title";
		return;
	}
	elements.chartTitle.placeholder = measure ? chartTitleText({}, plottedLabels(measure, config), axisFieldLabels(config), matrix ? titlePeriods(drawnData(matrix, config), matrix) : "") : "Chart title";
}

// shownTitle is the title a chart's card shows: its own, or what it draws.
function shownTitle(chart, matrix) {
	const data = drawnData(matrix, chart.config);
	if (chart.config.cells) {
		const config = resolveMeasures(chart.config, matrix?.measures);
		return data ? cellTitle(chart, [config.measureIndex, ...(config.alsoMeasures || [])].map((index) => matrix.measures[index]?.name).filter(Boolean), matrix.categoryName) : chart.title || chart.name;
	}
	return data ? chartTitleText(chart, plottedLabels(data.measure, chart.config), axisFieldLabels(chart.config), titlePeriods(data, matrix)) : chart.title || chart.name;
}

// titlePeriods is what a default title ends with: the periods across the
// columns, or those the sheet's and the pivot's filters choose.
const titlePeriods = (data, matrix) => chartPeriods(data, matrix) || filteredPeriods([...(shownScope(state).filters || []), ...(state.pivot?.filters || [])], [...(state.pivot?.rows || []), ...(state.pivot?.columns || [])]);

// plottedLabels names the charted value and the values it also plots.
function plottedLabels(measure, config) {
	const from = measure?.fromCells ? formMeasures() : state.pivot.measures;
	const also = (config?.alsoMeasures || []).map((index) => from[index]).filter(Boolean);
	return [measure, ...also].filter(Boolean).map((item) => valueLabel(item));
}

// A target is typed as an amount is in a cell: $25,000, 1,250 or 30%. For a
// value shown as a percent, a number is a percentage, as in a percent filter.
const percentValue = (index) => formMeasures()[Number(index)]?.format === "percent";
function typedTarget(input = elements.chartTarget, measure = elements.chartMeasure.value) {
	const text = input.value.trim();
	if (!text) return null;
	const parsed = parseFilterNumber(text, percentValue(measure) ? "percent" : "");
	return parsed === null ? null : Number(parsed);
}
const targetText = (value, index) => (percentValue(index) ? `${Number((value * 100).toPrecision(15))}%` : String(value));

// The right-hand axis's bounds are typed as its own values are.
const rightAxisShown = () => !elements.chartAlso.hidden && !elements.chartSecondaryAxisLabel.hidden && elements.chartSecondaryAxis.checked && checkedAlsoValues().length > 0;
const typedRight = (input) => typedTarget(input, checkedAlsoValues()[0]);

// chosenColors are the colours chosen for single series, by the series' name:
// a name of the list, or what is typed for a colour of its own, from "#".
let chosenColors = new Map();
const customColor = "custom";

// seriesColorsFromForm are the colours chosen, with the palette places the
// edited chart remembers.
function seriesColorsFromForm(existing) {
	const places = new Map((existing?.config?.seriesColors || []).filter((item) => typeof item === "object").map((item) => [item.name, item.place]));
	return [...new Set([...places.keys(), ...chosenColors.keys()])].map((name) => ({ name, place: places.get(name), color: chosenColors.get(name) || "" }));
}

// describeCustomColor shows the box for a colour of one's own while it is
// chosen, and says when the colour is hard to see where charts are drawn.
function describeCustomColor(row, chosen) {
	const own = chosen.startsWith("#");
	const [box, hint] = [row.querySelector("input"), row.querySelector("small")];
	box.hidden = !own;
	if (own && document.activeElement !== box) box.value = chosen === "#" ? "" : chosen;
	hint.textContent = own ? contrastHint(chartColor(chosen)) : "";
	hint.hidden = !hint.textContent;
}

// badCustomColor is the first box whose colour is not one, or undefined.
const badCustomColor = () => [...elements.chartSeriesColors.querySelectorAll("input")].find((box) => !box.hidden && !box.disabled && !chartColor(box.value.trim().replace(/^#?/, "#")));

// renderSeriesColors lists the chart's series (or a pie's slices), each with
// its colour to choose, as they are drawn. The list is only made again when
// the series change, so the keyboard keeps its place in it.
function renderSeriesColors(config, matrix) {
	if (elements.chartColors.hidden) return;
	const data = matrix ? drawnData(matrix, config) : null;
	const items = data ? (["pie", "donut"].includes(config.type) ? data.categories : data.series).slice(0, 8) : [];
	const byTarget = data ? targetColoured(data) : false;
	const labels = items.map((item) => item.label);
	const names = items.map((item, index) => data.colors[index].name);
	const shownName = (index) => (data.valueLabel && !["pie", "donut"].includes(config.type) ? data.valueLabel : labels[index]);
	const rows = [...elements.chartSeriesColors.children];
	if (rows.map((row) => row.dataset.label).join("\u001f") !== names.join("\u001f")) {
		elements.chartSeriesColors.replaceChildren(...names.map((key, index) => {
			const text = shownName(index);
			const row = document.createElement("div");
			row.dataset.label = key;
			const name = document.createElement("span");
			name.textContent = text;
			name.title = text;
			const choice = document.createElement("select");
			choice.append(new Option("From palette", ""), ...Object.entries(seriesColorLabels).map(([value, label]) => new Option(label, value)), new Option("Custom…", customColor));
			choice.setAttribute("aria-label", `Color of ${text}`);
			const own = document.createElement("input");
			own.type = "text";
			own.maxLength = 7;
			own.placeholder = "#1A73E8";
			own.autocomplete = "off";
			own.spellcheck = false;
			own.hidden = true;
			own.setAttribute("aria-label", `Custom color of ${text}, as a hex value`);
			const hint = document.createElement("small");
			hint.id = `chartColorHint${index}`;
			hint.setAttribute("role", "status");
			own.setAttribute("aria-describedby", hint.id);
			choice.addEventListener("input", () => {
				chosenColors.set(key, choice.value === customColor ? "#" : choice.value);
				if (choice.value !== customColor) return;
				own.hidden = false;
				own.value = "";
				own.focus();
			});
			own.addEventListener("input", () => {
				own.setCustomValidity("");
				chosenColors.set(key, own.value.trim().replace(/^#?/, "#"));
			});
			row.append(document.createElement("i"), name, choice, own, hint);
			return row;
		}));
	}
	for (const [index, row] of [...elements.chartSeriesColors.children].entries()) {
		const chosen = chosenColors.get(names[index]) || "";
		row.querySelector("select").value = chosen.startsWith("#") ? customColor : chosen;
		describeCustomColor(row, chosen);
		// Bars coloured by the target are green and red instead.
		setUnavailable(row.querySelector("select"), byTarget && !data.series[index]?.line ? "These bars are colored by the target" : "");
		row.querySelector("i").style.background = seriesColor(data, index);
	}
}

// drawnData is what a chart of these settings draws from the pivot.
const drawnData = (matrix, config) => chartDataOf(matrix, config, { maxCategories: categoryLimitFor(config.type), maxSeries: maximumChartSeries, measureLabel: pivotMeasureLabel });

// chartFromForm is the chart the settings describe.
function chartFromForm(existing, id) {
	const choices = {
		measureIndex: Number(elements.chartMeasure.value),
		yMeasureIndex: Number(elements.chartYMeasure.value),
		alsoMeasures: elements.chartAlso.hidden ? [] : checkedAlsoValues(),
	};
	return normalizeChartObject({
		...(existing || {}),
		id,
		name: elements.chartTitle.value.trim() || (editing?.cells ? "Chart" : "Pivot chart"),
		title: elements.chartTitle.value.trim(),
		sourceObjectId: activeConnectedTable()?.id || "",
		size: existing?.size || { ...defaultChartSize },
		config: {
			...(editing?.cells ? { cells: editing.cells } : {}),
			type: chosenChartType(),
			...(elements.chartType.value === "area" ? { area: true } : {}),
			...choices,
			// The values by what they are, so the chart keeps them as the pivot changes.
			measureKeys: measureKeysFor(choices, formMeasures()),
			alsoAs: elements.chartAlsoAs.value,
			secondaryAxis: !elements.chartSecondaryAxisLabel.hidden && elements.chartSecondaryAxis.checked,
			waterfallStart: Boolean(elements.chartWaterfallStartLabel && !elements.chartWaterfallStartLabel.hidden && elements.chartWaterfallStart.checked),
			targetColors: Boolean(elements.chartTargetColorsLabel && !elements.chartTargetColorsLabel.hidden && elements.chartTargetColors.checked),
			showLegend: elements.chartShowLegend.checked,
			showLabels: elements.chartShowLabels.checked,
			// Kept while Other is not shown, so it comes back with Other.
			leaveOutOther: elements.chartIncludeOtherLabel.hidden ? existing?.config?.leaveOutOther === true : !elements.chartIncludeOther.checked,
			// A chart that left it out before charts said so is not changed.
			otherNoted: existing?.config?.leaveOutOther !== true || existing.config.otherNoted === true,
			sort: elements.chartSort.value,
			switched: !elements.chartSwitchLabel.hidden && elements.chartSwitch.checked,
			showTable: existing?.config?.showTable === true,
			target: elements.chartTargetLabel.hidden ? null : typedTarget(),
			axisMin: elements.chartAxisBounds.hidden ? null : typedTarget(elements.chartAxisMin),
			axisMax: elements.chartAxisBounds.hidden ? null : typedTarget(elements.chartAxisMax),
			xTitle: elements.chartAxisTitles.hidden ? "" : elements.chartXTitle.value,
			yTitle: elements.chartAxisTitles.hidden ? "" : elements.chartYTitle.value,
			...(rightAxisShown() ? { rightMin: typedRight(elements.chartRightMin), rightMax: typedRight(elements.chartRightMax), rightTitle: elements.chartRightTitle.value } : {}),
			trendline: !elements.chartTrendlineLabel.hidden && elements.chartTrendline.checked,
			palette: elements.chartPalette.value,
			seriesColors: seriesColorsFromForm(existing),
		},
	});
}

const editedChart = () => activeCharts().find((chart) => chart.id === state.editingChartId);

// chosenByHand are the new chart's options the user has set in the dialog,
// which suggestions then leave alone.
const chosenByHand = new Set();

// suggestOptions sets a new chart's data labels and secondary axis from what
// it would draw: labels on a few bars, or bars of nearly equal height, and
// percentages beside amounts on a scale of their own. Either way, a hint under
// the secondary axis says why when percentages share the amounts' scale.
function suggestOptions() {
	const matrix = formMatrix();
	if (!matrix) return;
	const config = chartFromForm(editedChart(), "suggestion").config;
	// Other left out while it would dwarf the rows shown, until it is ticked.
	if (editing?.fresh && !chosenByHand.has("other") && !elements.chartIncludeOtherLabel.hidden) {
		elements.chartIncludeOther.checked = !otherBeside(matrix, config.measureIndex)?.dwarfs;
		Object.assign(config, { leaveOutOther: !elements.chartIncludeOther.checked });
	}
	const draw = (choices) => drawnData(matrix, { ...config, ...choices });
	const secondaryShown = !elements.chartSecondaryAxisLabel.hidden && !elements.chartAlso.hidden && (config.alsoMeasures || []).length > 0;
	const suits = secondaryShown && secondaryAxisSuits(draw({ secondaryAxis: true }));
	const fresh = Boolean(editing?.fresh);
	if (fresh && !chosenByHand.has("secondary")) elements.chartSecondaryAxis.checked = suits;
	if (elements.chartSecondaryHint) elements.chartSecondaryHint.hidden = !suits || elements.chartSecondaryAxis.checked;
	if (fresh && !chosenByHand.has("labels") && !elements.chartShowLabels.disabled) elements.chartShowLabels.checked = labelsSuggested(draw({ showLabels: true }));
}

// noteLabelsFit says beside Show data labels that the card has no room for
// them (ticked and not drawn is not left unexplained), at the size it is drawn,
// and that bars of nearly equal values look alike.
function noteLabelsFit(config, size, matrix) {
	if (!elements.chartLabelsHint) return;
	const data = drawnData(matrix, config);
	const note = config.showTable ? "" : [elements.chartShowLabels.disabled ? "" : dataLabelsNote(size, data), closeBarsNote(data)].filter(Boolean).join(" ");
	elements.chartLabelsHint.textContent = note;
	elements.chartLabelsHint.hidden = !note;
}

// showFormChoices brings what the panel says and offers in step with its chart.
function showFormChoices() {
	elements.chartRightAxis.hidden = !rightAxisShown();
	showAxisFields();
	const chart = editedChart();
	if (chart) renderSeriesColors(chart.config, formMatrix());
}

// lookOf is what the panel sets of a chart: its name, title and settings, not
// its size or place.
const lookOf = (chart) => structuredClone({ name: chart.name, title: chart.title, config: chart.config });

// applyForm makes a change in the panel to the chart itself, and draws it.
function applyForm(event) {
	// A box can report its change as the panel closes: it is applied already.
	if (!elements.chartDialog.open) return;
	const chart = editedChart();
	if (!chart || !editing) return;
	if (event?.target === elements.chartShowLabels) chosenByHand.add("labels");
	if (event?.target === elements.chartIncludeOther) chosenByHand.add("other");
	if (event?.target === elements.chartSecondaryAxis) chosenByHand.add("secondary");
	// Done takes the settings as they stand.
	if (event) suggestOptions();
	const before = lookOf(chart);
	const next = lookOf(chartFromForm({ ...chart, config: { ...chart.config, seriesColors: editing.colors } }, chart.id));
	// Leaving a box typed in reports a change already made. Drawing it again
	// would replace the card the keyboard is on its way to.
	if (JSON.stringify(next) === JSON.stringify(before)) {
		showFormChoices();
		return;
	}
	editing.touched = true;
	Object.assign(chart, next);
	// Into the step that made the chart, or one step for this visit to the panel.
	if (editing.step && state.editUndo.at(-1) === editing.step) {
		if (editing.step.next.look) editing.step.next.look = structuredClone(next);
	} else {
		editing.step = { label: "Edit chart", domain: "chart", previous: { edited: chart.id, look: before }, next: { edited: chart.id, look: structuredClone(next) } };
		pushAction(state.editUndo, editing.step, editHistoryLimit);
	}
	state.editRedo = [];
	actions.persistWorkbook();
	showFormChoices();
	renderCharts();
}

// finishChart is Done: the chart has every change already, so it only closes
// the panel, unless something typed could not be used.
function finishChart(event) {
	event.preventDefault();
	if (editing?.cells) {
		applyCells();
		if (elements.chartCells.validity?.valid === false) {
			elements.chartCells.focus();
			return;
		}
	}
	// A target that is not an amount is said so, rather than quietly dropped.
	if (!elements.chartTargetLabel.hidden && elements.chartTarget.value.trim() && typedTarget() === null) {
		elements.chartTarget.setCustomValidity?.("Type an amount such as 25,000, $25,000 or 30%, or leave it empty.");
		elements.chartTarget.reportValidity?.();
		elements.chartTarget.focus();
		return;
	}
	// So is an axis bound that is not an amount, or a minimum at or above the maximum.
	for (const [least, most, typed, shown] of [[elements.chartAxisMin, elements.chartAxisMax, typedTarget, !elements.chartAxisBounds.hidden], [elements.chartRightMin, elements.chartRightMax, typedRight, rightAxisShown()]]) {
		if (!shown) continue;
		const [low, high] = [typed(least), typed(most)];
		const bad = [least, most].find((input) => input.value.trim() && typed(input) === null);
		const problem = bad ? [bad, "Type an amount such as 600,000 or 30%, or leave it empty for Auto."] : low !== null && high !== null && low >= high ? [least, "The minimum must be below the maximum."] : null;
		if (problem) {
			problem[0].setCustomValidity?.(problem[1]);
			problem[0].reportValidity?.();
			problem[0].focus();
			return;
		}
	}
	const color = elements.chartColors.hidden ? null : badCustomColor();
	if (color) {
		color.setCustomValidity("Type a color as #RRGGBB, such as #1A73E8, or choose one from the list.");
		color.reportValidity();
		color.focus();
		return;
	}
	applyForm();
	elements.chartDialog.close();
}

// removeChart deletes a chart from the open worksheet and redraws. The toast
// offers Undo, which puts it back where it was, and focus moves to the chart
// beside it (or the Chart button), not to the page.
function removeChart(chartId, { record = true } = {}) {
	const sheet = activeWorksheet();
	const index = sheet?.objects?.findIndex((object) => object.type === "chart" && object.id === chartId) ?? -1;
	if (index < 0) return false;
	const name = elements.chartCards?.querySelector?.(`[data-chart-id="${CSS.escape(chartId)}"] .chart-card-header strong`)?.textContent || "";
	const [removed] = sheet.objects.splice(index, 1);
	state.selectedChartId = "";
	closeSettingsOf(chartId);
	actions.persistWorkbook();
	renderCharts();
	// Redo takes it away again, and leaves the keyboard where it is.
	if (!record) return true;
	const step = { label: "Delete chart", domain: "chart", previous: { chart: removed, index }, next: { removed: chartId } };
	pushAction(state.editUndo, step, editHistoryLimit);
	state.editRedo = [];
	focusAfterRemoval(index);
	// The message is itself read out. Its Undo still works after other
	// changes, or from another worksheet.
	actions.showToast(`Chart deleted${name ? `: ${name}` : ""} · Ctrl+Z puts it back`, { label: "Undo", run: () => {
		if (undoAction(step)) {
			focusChart(chartId);
			return;
		}
		// Taken back out of order: Ctrl+Z does not come to it again.
		if (state.editUndo.includes(step)) state.editUndo = state.editUndo.filter((action) => action !== step);
		restoreChart(sheet, removed, index);
	} });
	return true;
}

// closeSettingsOf closes the panel when it is that chart's: what it shows is
// no longer what the chart is.
function closeSettingsOf(chartId) {
	if (editing?.id !== chartId) return;
	editing = null;
	state.editingChartId = "";
	if (elements.chartDialog.open) elements.chartDialog.close();
}

// restoreChartStep is Undo and Redo of making, changing or deleting a chart.
export function restoreChartStep(step) {
	if (step.edited) {
		const chart = activeCharts().find((item) => item.id === step.edited);
		if (!chart) return;
		closeSettingsOf(chart.id);
		Object.assign(chart, structuredClone(step.look));
		actions.persistWorkbook();
		renderCharts();
	} else if (step.chart) restoreChart(activeWorksheet(), step.chart, step.index, { quiet: true });
	else removeChart(step.removed, { record: false });
}

const focusChart = (chartId) => elements.chartCards?.querySelector?.(`[data-chart-id="${CSS.escape(chartId)}"] button`)?.focus();

// restoreChart puts a deleted chart back on its worksheet, at its place.
// quiet leaves the keyboard where it is, and saying so to the caller.
export function restoreChart(sheet, chart, index, { quiet = false } = {}) {
	if (!sheet || !chart || (sheet.objects || []).some((object) => object.id === chart.id)) return false;
	sheet.objects = sheet.objects || [];
	sheet.objects.splice(Math.min(index, sheet.objects.length), 0, chart);
	actions.persistWorkbook();
	if (activeWorksheet() === sheet) {
		renderCharts();
		if (!quiet) focusChart(chart.id);
	}
	if (!quiet) announce("Chart restored");
	return true;
}

function focusAfterRemoval(index) {
	const cards = [...(elements.chartCards?.querySelectorAll?.(".chart-card") || [])];
	const next = cards[Math.min(index, cards.length - 1)];
	(next?.querySelector("button") || elements.chartButton)?.focus?.();
}

function deleteEditingChart() {
	// removeChart closes the panel first, so focus goes where the deletion puts
	// it, not back to the dialog's opener.
	removeChart(state.editingChartId);
}

export function registerChartEvents() {
	elements.chartButton.addEventListener("click", () => openChartDialog());
	for (const place of [elements.chartButton, elements.chartDock, elements.chartDialog]) place.addEventListener("keydown", onUndoKeydown);
	registerChartEnlargeEvents();
	elements.chartForm.addEventListener("submit", finishChart);
	elements.chartCells.addEventListener("input", () => elements.chartCells.setCustomValidity?.(""));
	elements.chartCells.addEventListener("change", applyCells);
	elements.pivotChartCancel?.addEventListener("click", () => {
		dropChartRequest();
		elements.pivotFieldSearch.focus();
		announce("No chart will be added");
	});
	elements.chartType.addEventListener("change", updateChartDialogOptions);
	elements.chartMeasure.addEventListener("change", updateChartDialogOptions);
	// Switched, the title names what is along the axis.
	elements.chartSwitch.addEventListener("change", showDefaultTitle);
	elements.chartAlsoList.addEventListener("change", () => {
		limitAlsoValues();
		showDefaultTitle();
	});
	elements.chartForm.addEventListener("input", applyForm);
	elements.chartTarget.addEventListener("input", () => elements.chartTarget.setCustomValidity?.(""));
	const bounds = [elements.chartAxisMin, elements.chartAxisMax, elements.chartRightMin, elements.chartRightMax];
	for (const input of bounds) input.addEventListener("input", () => bounds.forEach((item) => item.setCustomValidity?.("")));
	elements.chartForm.addEventListener("change", applyForm);
	// The Chart button says whether its panel is open, however it opened or closed.
	if (typeof MutationObserver === "function" && elements.chartButton) {
		new MutationObserver(() => elements.chartButton.setAttribute("aria-expanded", String(elements.chartDialog.open)))
			.observe(elements.chartDialog, { attributes: true, attributeFilter: ["open"] });
	}
	// Closing the Pivot panel with nothing chosen gives up the chart it was for.
	if (typeof MutationObserver === "function" && elements.pivotPanel) {
		new MutationObserver(() => {
			if (elements.pivotPanel.hidden && !pivotActive() && !state.pivotPendingDraft) dropChartRequest();
		}).observe(elements.pivotPanel, { attributes: true, attributeFilter: ["hidden"] });
	}
	elements.chartDialog.addEventListener("close", () => {
		// A late close must not let go of the chart a reopened panel is showing.
		if (elements.chartDialog.open) return;
		state.editingChartId = "";
		if (!editing) return;
		editing = null;
		renderCharts();
	});
	elements.deleteChart.addEventListener("click", deleteEditingChart);
	elements.chartDockToggle.addEventListener("click", () => {
		const dock = chartDock();
		dock.collapsed = !dock.collapsed;
		actions.persistWorkbook();
		renderCharts();
	});
	elements.chartDockHandle.addEventListener("pointerdown", startDockResize);
	elements.chartDockHandle.addEventListener("keydown", nudgeDockHeight);
	elements.chartDockHandle.addEventListener("dblclick", () => {
		chartDock().height = 0;
		actions.persistWorkbook();
		renderCharts();
	});
	// The cards are drawn to fit the dock, so redraw them when the window changes size.
	let resizeFrame = 0;
	window.addEventListener("resize", () => {
		cancelAnimationFrame(resizeFrame);
		resizeFrame = requestAnimationFrame(renderCharts);
	});
}

// periodsInDateOrder keeps the pivot's order of `rows` (a ranking may order
// the regions) but puts the months (or other periods) within each in date
// order, so a chart's time axis runs forward.
export function periodsInDateOrder(rows) {
	const value = (node) => node.path?.at?.(-1)?.value;
	const date = (a, b) => (value(a) === null || value(a) === undefined ? 1 : value(b) === null || value(b) === undefined ? -1 : String(value(a)) < String(value(b)) ? -1 : String(value(a)) > String(value(b)) ? 1 : 0);
	return rows.map((node) => {
		const children = node.children || [];
		if (!children.length) return node;
		const period = String(children[0].path?.at?.(-1)?.dimension || "").includes("@");
		return { ...node, children: periodsInDateOrder(period ? [...children].sort(date) : children) };
	});
}
