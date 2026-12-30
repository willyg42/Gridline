import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, { elements }, render] = await loadBrowserModules(["./state.js", "./elements.js", "./grid-render.js"]);
const sep = "\u001f";
const key = (id, column) => `${id}${sep}${column}`;

// A recording stand-in for DOM nodes.
function node(tag = "div") {
	const classes = new Set();
	const item = {
		tag, classes, children: [], dataset: {}, style: {}, attributes: {}, listeners: {}, title: "", colSpan: 1,
		classList: { add: (...names) => names.forEach((name) => classes.add(name)), remove: (...names) => names.forEach((name) => classes.delete(name)), contains: (name) => classes.has(name), toggle: (name, on) => (on ?? !classes.has(name) ? classes.add(name) : classes.delete(name)) },
		append(...kids) { item.children.push(...kids); },
		replaceChildren(...kids) { item.children = kids; },
		setAttribute(name, value) { item.attributes[name] = value; },
		addEventListener(type, handler) { item.listeners[type] = handler; },
	};
	// As in the DOM, a node's text includes its children's.
	let ownText = "";
	Object.defineProperty(item, "textContent", { get: () => ownText + item.children.map((child) => child?.textContent ?? "").join(""), set: (value) => { ownText = String(value); item.children = []; } });
	Object.defineProperty(item, "className", { get: () => [...classes].join(" "), set: (value) => { classes.clear(); String(value).split(/\s+/).filter(Boolean).forEach((name) => classes.add(name)); } });
	return item;
}

const toasts = [];
function setUp() {
	const calls = fakeActions({ globalRowNumber: (row) => 1000 + row + 1, createQuerySnapshot: () => ({}), renderFormattingToolbar: () => {}, resetPaging: () => {}, renderVirtualRows: () => {} });
	globalThis.document.createElement = node;
	globalThis.document.createDocumentFragment = () => node("fragment");
	toasts.length = 0;
	elements.toast = { classList: { add() {}, remove() {}, contains: () => false }, set textContent(text) { toasts.push(text); } };
	state.availableColumns = [{ key: "net" }, { key: "name" }, { key: "state" }];
	state.calculatedColumns = [];
	state.filters = [];
	state.sort = "";
	state.direction = "asc";
	state.page = {
		columns: [
			{ key: "net", label: "Net", type: "currency", width: 120, sortable: true },
			{ key: "name", label: "Name", type: "text", width: 100, sortable: false, pinned: true },
			{ key: "state", label: "State", type: "status", width: 90, sortable: true },
		],
		rows: [{ net: 1234.5, name: "x", state: "On plan" }, { net: 2, name: "y", state: "Watch" }, { net: 3, name: "z", state: "Strong" }],
		rowIds: ["a", "b", "c"],
	};
	state.pageRowNumbers = [1001, 1002, 1003];
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	state.virtualWindow = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
	state.virtualColumnWindow = { pinnedIndices: [], visibleIndices: [], renderedIndices: [], leftSpacer: 0, rightSpacer: 0, signature: "" };
	state.pivotResult = null;
	state.formulas = {};
	state.values = {};
	state.formats = {};
	state.formulaValueCache = new Map();
	state.calculatedColumnCache = new Map();
	Object.assign(elements, {
		grid: Object.assign(node(), { scrollTop: 0, scrollLeft: 0, clientHeight: 400, clientWidth: 1000, focus() {} }),
		body: Object.assign(node("tbody"), { querySelector: () => null, querySelectorAll: () => [] }),
		head: Object.assign(node("thead"), { querySelector: () => null }),
		activeColumnCount: { textContent: "" },
		selectionSummary: { textContent: "" },
		reference: { value: "" },
		formula: { value: "", classList: { toggle() {} } },
	});
	return calls;
}

const cellOf = (type, value, format = "", cellFormat = null) => {
	const cell = node("td");
	render.setCellContent(cell, value, type, format, cellFormat);
	return cell;
};

test("blank values show nothing", () => {
	for (const value of [null, undefined, ""]) assert.equal(cellOf("text", value).textContent, "");
});

test("formula errors show as typed", () => {
	assert.equal(cellOf("number", "#DIV/0!").textContent, "#DIV/0!");
});

test("numbers, currency and percentages follow the column type", () => {
	assert.equal(cellOf("number", 1234567).textContent, "1,234,567");
	assert.equal(cellOf("currency", 1234.5).textContent, "$1,234.50");
	assert.equal(cellOf("percent", 0.256).textContent, "25.6%");
});

test("a worked-out number shows at most 15 significant digits, whatever the column", () => {
	assert.equal(cellOf("text", 0.1 + 0.2).textContent, "0.3");
	assert.equal(cellOf("date", 1658372.4000000001).textContent, "1658372.4");
	assert.equal(cellOf("number", 12.5, "plain").textContent, "12.5");
	assert.equal(cellOf("text", "0.30000000000000004").textContent, "0.30000000000000004", "text from the warehouse is shown as it is");
});

test("a value that is not a number is shown as is, on the left like text", () => {
	const cell = cellOf("number", "n/a");
	assert.equal(cell.textContent, "n/a");
	assert.ok(cell.classes.has("text-value"));
	assert.ok(!cellOf("number", 12).classes.has("text-value"), "a number stays on the right");
	assert.ok(!cellOf("number", "#DIV/0!").classes.has("text-value"), "an error is not text");
});

test("plain format and the text number format show the raw value", () => {
	assert.equal(cellOf("number", 12.5, "plain").textContent, "12.5");
	assert.equal(cellOf("number", 12.5, "", { numberFormat: "text" }).textContent, "12.5");
});

test("a cell format overrides the column and sets decimals and alignment", () => {
	const cell = cellOf("text", 3, "", { numberFormat: "currency", decimals: 0, alignment: "right" });
	assert.equal(cell.textContent, "$3");
	assert.ok(cell.classes.has("cell-align-right"));
	assert.equal(cellOf("number", 1234.5678, "", { decimals: 1 }).textContent, "1,234.6");
});

test("a date format shows a date, falling back to the original text", () => {
	assert.notEqual(cellOf("text", "2026-10-12", "", { numberFormat: "date" }).textContent, "2026-10-12T00:00:00");
	assert.equal(cellOf("text", "not a date", "", { numberFormat: "date" }).textContent, "not a date");
});

test("status values show as a badge named after the value", () => {
	const cell = cellOf("status", "On plan");
	assert.equal(cell.textContent, "On plan", "the cell's only text is its badge's");
	assert.equal(cell.children.length, 1);
	assert.equal(cell.children[0].className, "status-value on-plan");
	assert.equal(cell.children[0].textContent, "On plan");
});

test("a status with a number format is formatted, not badged", () => {
	const cell = cellOf("status", "7", "", { numberFormat: "number" });
	assert.equal(cell.children.length, 0);
	assert.equal(cell.textContent, "7.00", "Number shows two decimals until a count is chosen");
});

test("Number rounds to two decimals, a chosen count wins, and Automatic keeps the value", () => {
	assert.equal(cellOf("number", 22.5609756097561, "", { numberFormat: "number" }).textContent, "22.56");
	assert.equal(cellOf("number", 22.5609756097561, "", { numberFormat: "number", decimals: 0 }).textContent, "23");
	assert.equal(cellOf("number", 22.5609756097561).textContent, "22.5609756097561");
});

test("plain text type just shows the text", () => {
	assert.equal(cellOf("text", "hello").textContent, "hello");
});

test("the column status says how many of the available columns are shown", () => {
	setUp();
	state.virtualColumnWindow = { renderedIndices: [0, 1, 2] };
	render.renderColumnStatus();
	assert.equal(elements.activeColumnCount.textContent, "3 of 3 columns · live data");
	state.virtualColumnWindow = { renderedIndices: [0] };
	render.renderColumnStatus();
	assert.equal(elements.activeColumnCount.textContent, "3 of 3 columns · 1 rendered");
});

test("drawing the grid fills the header and the body with the visible rows", () => {
	setUp();
	render.renderVirtualRows(true);
	assert.equal(elements.head.children.length, 1);
	const rows = elements.body.children[0].children;
	assert.equal(state.virtualWindow.end > 0, true);
	assert.equal(rows.length >= 3, true);
	const bodyRows = rows.filter((row) => row.tag === "tr" && !row.classes.has("virtual-spacer"));
	assert.equal(bodyRows.length, 3);
	assert.equal(bodyRows[0].attributes["aria-rowindex"], "1002", "rows are numbered from the start of the result, after the header");
});

test("nothing is drawn for pivot views or with no page", () => {
	setUp();
	state.pivotResult = {};
	render.renderVirtualRows(true);
	state.pivotResult = null;
	state.page = null;
	render.renderVirtualRows(true);
	assert.equal(elements.head.children.length, 0);
});

test("a pivot worksheet with no fields yet keeps its prompt when the grid is drawn again", () => {
	setUp();
	const worksheets = state.worksheets;
	const active = state.activeWorksheetId;
	state.worksheets = [{ id: "p1", name: "Pivot", objects: [{ id: "t1", type: "connectedTable", source: "DB.S.T", pivotSheet: true }] }];
	state.activeWorksheetId = "p1";
	try {
		elements.head.replaceChildren();
		render.renderVirtualRows(true);
		assert.equal(elements.head.children.length, 0, "the source rows are not drawn over the prompt, as a resize would");
	} finally {
		state.worksheets = worksheets;
		state.activeWorksheetId = active;
	}
});

test("drawing again without a change does nothing unless forced", () => {
	setUp();
	render.renderVirtualRows(true);
	const header = elements.head.children[0];
	render.renderVirtualRows();
	assert.equal(elements.head.children[0], header);
	render.renderVirtualRows(true);
	assert.notEqual(elements.head.children[0], header);
});

function rowsOf() {
	render.renderVirtualRows(true);
	return elements.body.children[0].children.filter((row) => row.tag === "tr" && !row.classes.has("virtual-spacer"));
}
const cells = (row) => row.children.filter((cell) => cell.dataset.column !== undefined);

test("a row has a numbered header cell and one cell per visible column", () => {
	setUp();
	const [row] = rowsOf();
	const [numberCell] = row.children;
	assert.equal(numberCell.dataset.rowHeader, 0);
	assert.equal(numberCell.textContent, "1,001");
	assert.equal(numberCell.title, "Select row 1,001");
	const dataCells = cells(row);
	assert.equal(dataCells.length, 3);
	assert.deepEqual(dataCells.map((cell) => cell.dataset.columnKey), ["name", "net", "state"], "pinned columns come first");
	assert.deepEqual(dataCells.slice(0, 2).map((cell) => cell.textContent), ["x", "$1,234.50"]);
	const net = dataCells[1];
	assert.equal(net.style.width, "120px");
	assert.equal(net.style.minWidth, "120px");
	assert.equal(net.style.maxWidth, "120px");
	assert.equal(net.attributes["aria-colindex"], "2");
	assert.equal(net.dataset.row, 0);
	assert.equal(net.dataset.column, 0);
	assert.ok(net.classes.has("currency"));
	assert.ok(row.children.at(-1).classes.has("calculated-add-cell"));
});

test("pinned columns come first and are marked", () => {
	setUp();
	const [row] = rowsOf();
	const dataCells = cells(row);
	assert.equal(dataCells[0].dataset.columnKey, "name");
	assert.ok(dataCells[0].classes.has("pinned-column"));
});

test("cells with a formula or a typed value say so", () => {
	setUp();
	state.formulas[key("a", "net")] = { expression: "=B1+1", bindings: {}, ranges: {} };
	state.values[key("b", "net")] = 5;
	const [first, second, third] = rowsOf();
	const net = (row) => cells(row).find((cell) => cell.dataset.columnKey === "net");
	assert.ok(net(first).classes.has("formula-cell"));
	assert.match(net(first).title, /#REF!.*loaded rows are 1,001–1,003[\s\S]*=B1\+1/, "an error explains itself and still shows the formula");
	assert.ok(net(second).classes.has("overlay-cell"));
	assert.match(net(second).title, /^Typed over Snowflake's value: .+\nRight-click › Restore Snowflake value/);
	assert.equal(net(third).classes.has("formula-cell") || net(third).classes.has("overlay-cell"), false);
	assert.equal(net(second).textContent, "$5.00");
});

test("a cell format is applied when the cell is drawn", () => {
	setUp();
	state.formats[key("a", "net")] = { alignment: "center" };
	const [first] = rowsOf();
	assert.ok(cells(first).find((cell) => cell.dataset.columnKey === "net").classes.has("cell-align-center"));
});

test("spacers stand in for rows that are not drawn", () => {
	setUp();
	state.page.rows = Array.from({ length: 500 }, () => ({ net: 1, name: "n", state: "x" }));
	state.page.rowIds = state.page.rows.map((_, index) => `r${index}`);
	state.pageRowNumbers = state.page.rows.map((_, index) => index + 1);
	elements.grid.scrollTop = 9000;
	render.renderVirtualRows(true);
	const children = elements.body.children[0].children;
	assert.ok(children[0].classes.has("virtual-spacer"));
	assert.equal(children[0].attributes["aria-hidden"], "true");
	assert.ok(children[0].children[0].style.height.endsWith("px"));
	assert.ok(children.at(-1).classes.has("virtual-spacer"));
	assert.ok(children.length < 100, "only a window of rows is drawn");
});

function headerCells() {
	render.renderVirtualRows(true);
	const [row] = elements.head.children;
	return row;
}
const headerOf = (row, columnKey) => row.children.find((cell) => cell.dataset?.columnKey === columnKey);
const find = (cell, className) => {
	const walk = (item) => (item.classes?.has(className) ? item : item.children?.map(walk).find(Boolean));
	return walk(cell);
};

test("the header has a select-all corner, a heading per column and an add-column button", () => {
	setUp();
	const row = headerCells();
	assert.equal(row.children[0].textContent, "#");
	assert.equal(row.children[0].title, "Select all cells on this page");
	assert.equal(row.children[0].attributes["aria-colindex"], "1");
	const net = headerOf(row, "net");
	assert.equal(net.dataset.column, 0);
	assert.equal(net.attributes["aria-colindex"], "2");
	assert.equal(net.className, "sortable numeric-heading", "a number heading lines up with its values");
	assert.equal(find(net, "column-select-handle").textContent, "A");
	assert.equal(find(net, "column-label").textContent, "Net");
	assert.equal(find(net, "column-name").textContent, "Net", "the name shortens on its own; a sort arrow beside it always shows");
	assert.equal(find(net, "column-label").title, "Net");
	assert.equal(find(net, "column-resizer").title, "Resize Net · double-click to fit");
	assert.equal(headerOf(row, "name").className.includes("sortable"), false);
	assert.equal(find(headerOf(row, "name"), "column-label").title, "Name");
	assert.equal(row.children.at(-1).classes.has("calculated-add-header"), true);
	assert.equal(row.children.at(-1).children[0].textContent, "+ Add column");
});

test("a column named by its own letter shows the letter once", () => {
	setUp();
	state.page.columns[0] = { key: "A", label: "A", type: "general", width: 100, sortable: false };
	state.page.columns[1] = { ...state.page.columns[1], label: "C" };
	state.availableColumns = [{ key: "A" }, { key: "name" }, { key: "state" }];
	const row = headerCells();
	const letter = headerOf(row, "A");
	assert.equal(find(letter, "column-select-handle").textContent, "A");
	assert.equal(find(letter, "column-label").textContent, "", "no second A beside the letter");
	assert.ok(letter.className.includes("letter-only-heading"));
	assert.equal(find(letter, "column-label").title, "A");
	assert.equal(find(headerOf(row, "name"), "column-label").textContent, "C", "a column named after another letter keeps its name");
	assert.equal(headerOf(row, "state").className.includes("letter-only-heading"), false);
});

test("the heading shows the sort arrow and the active filter", () => {
	setUp();
	state.sort = "net";
	state.direction = "desc";
	state.filters = [{ column: "net" }];
	const net = headerOf(headerCells(), "net");
	assert.equal(find(net, "column-label").textContent, "Net ↓");
	assert.ok(find(net, "column-filter-button").classes.has("active"));
	state.direction = "asc";
	assert.equal(find(headerOf(headerCells(), "net"), "column-label").textContent, "Net ↑");
});

const press = (key, init = {}) => {
	let prevented = 0;
	headerOf(headerCells(), key).listeners.mousedown({ button: 0, shiftKey: false, target: { closest: () => null }, preventDefault() { prevented += 1; }, ...init });
	return prevented;
};

test("pressing a heading selects its column, and Shift extends the selection", () => {
	const calls = setUp();
	assert.equal(press("state"), 1, "the press does not start a text selection");
	assert.deepEqual([state.selection.mode, state.selection.anchorColumn, state.selection.focusColumn], ["columns", 2, 2]);
	press("net", { shiftKey: true });
	assert.deepEqual([state.selection.anchorColumn, state.selection.focusColumn], [2, 0]);
	assert.equal(state.sort, "", "pressing a heading no longer sorts");
	assert.equal(calls.filter((call) => call[0] === "resetPaging").length, 0);
});

test("dragging across headings selects each column passed, until the button is let go", () => {
	setUp();
	press("net");
	headerOf(headerCells(), "state").listeners.mouseover({});
	assert.deepEqual([state.selection.anchorColumn, state.selection.focusColumn], [0, 2]);
	state.draggingColumns = false;
	headerOf(headerCells(), "name").listeners.mouseover({});
	assert.equal(state.selection.focusColumn, 2, "no drag, no change");
});

test("the select handle selects the column and the corner selects everything", () => {
	setUp();
	const row = headerCells();
	let prevented = 0;
	const event = { preventDefault() { prevented += 1; }, stopPropagation() {}, shiftKey: false };
	find(headerOf(row, "state"), "column-select-handle").listeners.mousedown(event);
	assert.equal(state.selection.mode, "columns");
	assert.equal(state.selection.focusColumn, 2);
	row.children[0].listeners.mousedown(event);
	assert.equal(state.selection.mode, "all");
	assert.equal(prevented, 2);
});

test("a calculated column heading offers to edit it", () => {
	setUp();
	state.page.columns[0] = { key: "calc", label: "Calc", type: "number", width: 100, calculated: true, expression: "=1+1", sortable: false };
	const cell = headerOf(headerCells(), "calc");
	assert.ok(cell.classes.has("calculated-column"));
	assert.equal(find(cell, "column-label").title, "=1+1");
	const button = find(cell, "column-filter-button");
	assert.equal(button.textContent, "fx");
	assert.equal(button.title, "Edit Calc");
	assert.equal(button.dataset.calculatedColumnKey, "calc");
	button.listeners.click({ stopPropagation() {}, currentTarget: button });
	assert.deepEqual(toasts, ["Could not find calculated column Calc"]);
});

const draw = () => { render.renderVirtualRows(true); return elements.body.children[0].children; };

test("an unchanged view is not redrawn, a scrolled one is", () => {
	setUp();
	state.page.rows = Array.from({ length: 500 }, () => ({ net: 1, name: "n", state: "x" }));
	state.page.rowIds = state.page.rows.map((_, index) => `r${index}`);
	state.pageRowNumbers = state.page.rows.map((_, index) => index + 1);
	draw();
	const body = elements.body.children[0];
	const header = elements.head.children[0];
	render.renderVirtualRows();
	assert.equal(elements.body.children[0], body, "nothing changed so nothing is replaced");
	elements.grid.scrollTop = 5000;
	render.renderVirtualRows();
	assert.notEqual(elements.body.children[0], body, "a scrolled window draws new rows");
	assert.equal(elements.head.children[0], header, "the header stays when only rows move");
});

test("a change in the visible columns redraws the header", () => {
	setUp();
	state.page.columns = Array.from({ length: 30 }, (_, index) => ({ key: `c${index}`, label: `C${index}`, type: "text", width: 200 }));
	state.page.rows = [{}];
	state.page.rowIds = ["a"];
	state.availableColumns = state.page.columns;
	draw();
	const header = elements.head.children[0];
	elements.grid.scrollLeft = 3000;
	render.renderVirtualRows();
	assert.notEqual(elements.head.children[0], header);
	assert.equal(elements.activeColumnCount.textContent.includes("rendered"), true, "the column status is refreshed");
});

test("drawing refreshes the column status and repaints the selection", () => {
	setUp();
	state.availableColumns = [{}, {}, {}, {}, {}];
	let paints = 0;
	globalThis.document.querySelectorAll = () => { paints += 1; return []; };
	draw();
	assert.equal(elements.activeColumnCount.textContent, "3 of 5 columns · live data");
	assert.ok(paints > 0, "the selection is painted onto the new rows");
});

test("a taller viewport draws more rows", () => {
	setUp();
	state.page.rows = Array.from({ length: 500 }, () => ({ net: 1, name: "n", state: "x" }));
	state.page.rowIds = state.page.rows.map((_, index) => `r${index}`);
	state.pageRowNumbers = state.page.rows.map((_, index) => index + 1);
	elements.grid.clientHeight = 200;
	const short = draw().length;
	elements.grid.clientHeight = 2000;
	assert.ok(draw().length > short);
});

test("columns that are scrolled away are replaced by spacers in the header and in rows", () => {
	setUp();
	state.page.columns = Array.from({ length: 30 }, (_, index) => ({ key: `c${index}`, label: `C${index}`, type: "text", width: 200 }));
	state.page.rows = [{}];
	state.page.rowIds = ["a"];
	elements.grid.scrollLeft = 3000;
	elements.grid.clientWidth = 800;
	const [row] = draw().filter((item) => !item.classes.has("virtual-spacer"));
	const header = elements.head.children[0];
	for (const line of [header, row]) {
		const spacers = line.children.filter((cell) => cell.classes.has("virtual-column-spacer"));
		assert.equal(spacers.length, 2, "one spacer on each side");
		for (const spacer of spacers) {
			assert.equal(spacer.attributes["aria-hidden"], "true");
			assert.ok(parseInt(spacer.style.width, 10) > 0);
			assert.equal(spacer.style.minWidth, spacer.style.width);
			assert.equal(spacer.style.maxWidth, spacer.style.width);
		}
	}
	assert.equal(header.children.filter((cell) => cell.tag === "th" && cell.classes.has("virtual-column-spacer")).length, 2);
	assert.equal(row.children.filter((cell) => cell.tag === "td" && cell.classes.has("virtual-column-spacer")).length, 2);
});

test("the header row is the first row and each column is lettered", () => {
	setUp();
	const row = headerCells();
	assert.equal(row.attributes["aria-rowindex"], "1");
	assert.equal(find(headerOf(row, "state"), "column-select-handle").textContent, "C");
	assert.equal(find(headerOf(row, "state"), "column-select-handle").title, "Select State column");
	assert.equal(find(headerOf(row, "state"), "column-select-handle").attributes["aria-label"], "Select State column");
});

test("holding shift on a column handle extends the selection from the first column", () => {
	setUp();
	const row = headerCells();
	const event = (shiftKey) => ({ preventDefault() {}, stopPropagation() {}, shiftKey });
	find(headerOf(row, "net"), "column-select-handle").listeners.mousedown(event(false));
	find(headerOf(row, "state"), "column-select-handle").listeners.mousedown(event(true));
	assert.equal(state.selection.anchorColumn, 0);
	assert.equal(state.selection.focusColumn, 2);
});

test("clicking a column's filter button opens the filter panel for it", () => {
	setUp();
	for (const name of ["filterPanel", "filterButton"]) elements[name] = Object.assign(node(), { hidden: true });
	const button = find(headerOf(headerCells(), "net"), "column-filter-button");
	assert.equal(button.title, "Filter Net (Alt+Down from its cells)");
	assert.equal(button.attributes["aria-label"], "Filter Net");
	assert.match(button.innerHTML, /class="funnel-icon"/);
	let stopped = 0;
	try { button.listeners.click({ stopPropagation() { stopped += 1; } }); } catch { /* the panel's own widgets are not part of this fake */ }
	assert.equal(stopped, 1);
	assert.equal(elements.filterPanel.hidden, false);
});

test("a calculated column's fx button opens its definition", () => {
	setUp();
	state.page.columns[0] = { key: "calc", label: "Calc", type: "number", width: 100, calculated: true, expression: "=1+1" };
	state.calculatedColumns = [{ id: "id-1", key: "calc", name: "Calc", expression: "=1+1", type: "number" }];
	elements.calculatedColumnDialog = { open: false, show() { this.open = true; } };
	elements.calculatedColumnName = { focus() {}, value: "" };
	const button = find(headerOf(headerCells(), "calc"), "column-filter-button");
	assert.equal(button.attributes["aria-label"], "Edit calculated column Calc");
	assert.ok(button.classes.has("calculated-edit-button"));
	button.listeners.click({ stopPropagation() {}, currentTarget: button });
	assert.equal(elements.calculatedColumnDialog.open, true);
	assert.equal(state.editingCalculatedColumnId, "id-1");
	assert.deepEqual(toasts, []);
});

test("the add-column button opens the dialog only when it is not already open", () => {
	setUp();
	elements.calculatedColumnDialog = { open: false, opened: 0, show() { this.open = true; this.opened += 1; } };
	elements.calculatedColumnName = { focus() {}, value: "" };
	const add = headerCells().children.at(-1).children[0];
	add.listeners.click();
	assert.equal(elements.calculatedColumnDialog.opened, 1);
	add.listeners.click();
	assert.equal(elements.calculatedColumnDialog.opened, 1, "an open dialog is left alone");
});

test("dragging a column edge starts a resize", () => {
	setUp();
	let prevented = 0;
	let stopped = 0;
	globalThis.document.body = { classList: { add() {}, remove() {} } };
	globalThis.document.addEventListener = () => {};
	const resizer = find(headerOf(headerCells(), "net"), "column-resizer");
	resizer.listeners.mousedown({ preventDefault() { prevented += 1; }, stopPropagation() { stopped += 1; }, clientX: 10 });
	assert.deepEqual([prevented, stopped], [1, 1]);
});

test("a column marked plain shows raw values and a cell format takes precedence", () => {
	setUp();
	state.page.columns[0] = { key: "net", label: "Net", type: "number", format: "plain", width: 100 };
	state.page.rows[0].net = 1234567;
	const [first] = rowsOf();
	assert.equal(cells(first).find((cell) => cell.dataset.columnKey === "net").textContent, "1234567");
});

test("a formula error in a status column is not turned into a badge", () => {
	const cell = cellOf("status", "#REF!");
	assert.equal(cell.textContent, "#REF!");
	assert.equal(cell.children.length, 0);
});

test("dates are written as month, day, year", () => {
	assert.equal(cellOf("text", "2026-10-12", "", { numberFormat: "date" }).textContent, "10/12/2026");
	assert.equal(cellOf("text", 20261012, "", { numberFormat: "date" }).textContent, "10/12/2026");
});

test("a status badge is skipped when a number format is chosen", () => {
	const cell = cellOf("status", "On plan", "", { numberFormat: "number" });
	assert.equal(cell.children.length, 0);
	assert.equal(cell.textContent, "On plan");
});

test("header cells are as wide as their columns and pinned ones are fixed in place", () => {
	setUp();
	const row = headerCells();
	const net = headerOf(row, "net");
	assert.deepEqual([net.style.width, net.style.minWidth, net.style.maxWidth], ["120px", "120px", "120px"]);
	assert.equal(net.classes.has("pinned-column"), false);
	assert.ok(headerOf(row, "name").classes.has("pinned-column"));
});

test("pressing a button in a heading, or its resizer, does not select the column", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 1, focusRow: 0, focusColumn: 1 };
	for (const target of ["button", ".column-resizer"]) {
		assert.equal(press("net", { target: { closest: (selector) => (selector.includes(target) ? {} : null) } }), 0);
		assert.equal(state.selection.mode, "cells");
	}
	assert.equal(press("net", { button: 2 }), 0, "a right-click leaves the selection to the menu");
});

test("a custom format shows brackets, scaling and colour, and leaves other values alone", () => {
	const accounting = { numberFormat: "custom", code: '#,##0;[Red](#,##0);"–"' };
	assert.equal(cellOf("number", 1234567, "", accounting).textContent, "1,234,567");
	const negative = cellOf("number", -1234567, "", accounting);
	assert.equal(negative.textContent, "(1,234,567)");
	assert.ok(negative.classes.has("format-color-red"));
	assert.equal(cellOf("number", 0, "", accounting).textContent, "–");
	assert.equal(cellOf("number", "1234567.891", "", { numberFormat: "custom", code: "#,##0.0,," }).textContent, "1.2");
	// Text, and a code that no longer parses, show the value as it is.
	assert.equal(cellOf("text", "n/a", "", accounting).textContent, "n/a");
	assert.equal(cellOf("number", 5, "", { numberFormat: "custom", code: "abc" }).textContent, "5");
	assert.equal(cellOf("number", "", "", accounting).textContent, "");
});

test("a typed-over cell's tooltip gives Snowflake's own value", async () => {
	const { typedOverTitle } = await import("./grid-render.js");
	assert.match(typedOverTitle(22459.5, { type: "currency" }), /^Typed over Snowflake's value: \$22,459\.50\n/);
	assert.match(typedOverTitle("", { type: "currency" }), /value: blank/);
	assert.match(typedOverTitle("West", { type: "text" }), /value: West/);
});

test("a text of digits keeps its leading zeros in a number column", () => {
	assert.equal(cellOf("number", "03").textContent, "03");
	assert.equal(cellOf("number", "0000000001").textContent, "0000000001");
	assert.equal(cellOf("number", "0.5").textContent, "0.5");
	assert.equal(cellOf("number", 0).textContent, "0");
});

test("true and false are written TRUE and FALSE whatever the column's type", () => {
	assert.equal(cellOf("number", true).textContent, "TRUE");
	assert.equal(cellOf("text", false).textContent, "FALSE");
});

test("decimals chosen on Automatic show in a sheet cell", () => {
	assert.equal(cellOf("general", 0.73730407523511, "", { decimals: 2 }).textContent, "0.74");
});
