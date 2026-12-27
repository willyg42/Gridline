import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ elements }, { state }, panel, pivotGrid] = await loadBrowserModules(["./elements.js", "./state.js", "./conditional-format.js", "./pivot-grid.js"]);

function node(tag = "div") {
	const listeners = {};
	return {
		tag, hidden: false, disabled: false, textContent: "", title: "", className: "", value: "", style: {}, dataset: {}, children: [],
		classList: { items: new Set(), add(name) { this.items.add(name); }, remove(name) { this.items.delete(name); }, contains(name) { return this.items.has(name); } },
		append(...items) { this.children.push(...items); }, replaceChildren(...items) { this.children = [...items]; },
		setAttribute(name, value) { this[name] = value; },
		addEventListener(type, handler) { listeners[type] = handler; }, fire(type, event = { preventDefault() {} }) { listeners[type]?.(event); },
	};
}

const names = ["conditionalFormatButton", "conditionalFormatPanel", "closeConditionalFormat", "conditionalRuleList", "conditionalRuleForm", "conditionalColumn", "conditionalCondition", "conditionalValue", "conditionalValueLabel", "conditionalValueTo", "conditionalValueToLabel", "conditionalCount", "conditionalCountLabel", "conditionalStyle", "conditionalStyleLabel", "conditionalScale", "conditionalScaleLabel", "conditionalHint", "cancelConditionalEdit", "saveConditionalRule", "clearConditionalRules"];

let calls;
function setUp(rules = []) {
	calls = fakeActions();
	globalThis.document.createElement = (tag) => node(tag);
	for (const name of names) elements[name] = node();
	elements.conditionalFormatPanel.hidden = true;
	Object.assign(state, {
		conditionalFormats: rules, pivotResult: null, values: {}, formulas: {}, formats: {},
		availableColumns: [], selection: { mode: "cells", anchorRow: 0, anchorColumn: 1, focusRow: 0, focusColumn: 1 },
		page: { columns: [{ key: "region", label: "Region", type: "text" }, { key: "net_sales", label: "Net sales", type: "currency" }], rows: [{ region: "West", net_sales: 10 }, { region: "East", net_sales: 40 }, { region: "West", net_sales: 25 }] },
	});
}

const listed = () => elements.conditionalRuleList.children.filter((child) => child.className === "conditional-rule");

test("opening the panel starts a rule on the selected column", () => {
	setUp();
	panel.openConditionalFormatPanel();
	assert.equal(elements.conditionalFormatPanel.hidden, false);
	assert.equal(elements.conditionalColumn.value, "net_sales");
	assert.equal(elements.conditionalCondition.value, "greater_than", "numbers start with Greater than");
	assert.equal(elements.conditionalRuleList.children[0].textContent, "No rules yet. Add one below.");
	assert.equal(elements.clearConditionalRules.disabled, true);
});

test("on a pivot the rules choose among its values, and saving draws the pivot again", () => {
	setUp();
	state.pivotResult = {};
	pivotGrid.setPivotRuleColumns([{ key: "pivot:sum_net_sales", label: "Sum of Net sales", type: "currency" }, { key: "pivot:count", label: "Count of rows", type: "number" }]);
	panel.openConditionalFormatPanel();
	assert.equal(elements.conditionalFormatPanel.hidden, false);
	assert.deepEqual(elements.conditionalColumn.children.map((option) => option.textContent), ["Sum of Net sales", "Count of rows"]);
	elements.conditionalColumn.value = "pivot:sum_net_sales";
	elements.conditionalCondition.value = "greater_than_or_equal";
	elements.conditionalValue.value = "$30,000";
	elements.conditionalStyle.value = "green";
	assert.equal(panel.submitRule(), true);
	assert.equal(state.conditionalFormats[0].column, "pivot:sum_net_sales");
	assert.ok(calls.some(([name]) => name === "render"), "a pivot is drawn whole, so it is drawn again");
	pivotGrid.setPivotRuleColumns([]);
});

test("a pivot's body cells are coloured by its rules, ranked across every cell, and totals stay plain", () => {
	setUp([
		{ id: "big", column: "pivot:sum_net_sales", condition: "greater_than_or_equal", value: "30000", style: "green" },
		{ id: "top", column: "pivot:count", condition: "top", count: 1, style: "light-red" },
	]);
	state.pivotResult = {};
	pivotGrid.setPivotRuleColumns([{ key: "pivot:sum_net_sales", label: "Sum of Net sales", type: "currency" }, { key: "pivot:count", label: "Count of rows", type: "number" }]);
	const cell = (key, value) => Object.assign(node("td"), { dataset: { ruleColumn: key, ...(value === null ? {} : { value: String(value) }) } });
	const cells = [cell("pivot:sum_net_sales", 30000), cell("pivot:sum_net_sales", 12000), cell("pivot:count", 7), cell("pivot:count", 9), cell("pivot:sum_net_sales", null)];
	const total = Object.assign(node("td"), { dataset: { value: "99999" } });
	panel.paintPivotCells({ querySelectorAll: (selector) => (selector === "td[data-rule-column]" ? cells : [...cells, total]) });
	assert.equal(cells[0].style.backgroundColor, "#c6efce", "30,000 is at least 30,000");
	assert.equal(cells[1].style.backgroundColor, undefined);
	assert.equal(cells[3].style.backgroundColor, "#ffc7ce", "the largest count of all the cells");
	assert.equal(cells[2].style.backgroundColor, undefined);
	assert.equal(cells[4].style.backgroundColor, undefined, "a cell showing — is not a number");
	assert.equal(total.style.backgroundColor, undefined, "a total is not among the cells coloured");
	pivotGrid.setPivotRuleColumns([]);
});

test("adding a rule saves it with the worksheet and repaints the grid", () => {
	setUp();
	panel.openConditionalFormatPanel();
	elements.conditionalValue.value = "20";
	elements.conditionalStyle.value = "green";
	assert.equal(panel.submitRule(), true);
	assert.equal(state.conditionalFormats.length, 1);
	assert.deepEqual({ ...state.conditionalFormats[0], id: "" }, { id: "", column: "net_sales", condition: "greater_than", value: "20", style: "green" });
	assert.ok(calls.some(([name]) => name === "persistWorkbook"));
	assert.ok(calls.some(([name, force]) => name === "renderVirtualRows" && force === true));
	assert.equal(listed().length, 1);
	assert.equal(elements.conditionalValue.value, "", "the form is ready for the next rule");
});

test("an incomplete rule is refused with a hint", () => {
	setUp();
	panel.openConditionalFormatPanel();
	elements.conditionalValue.value = "lots";
	assert.equal(panel.submitRule(), false);
	assert.equal(elements.conditionalHint.textContent, "Enter a number.");
	assert.equal(state.conditionalFormats.length, 0);
});

test("the form shows the inputs the condition needs", () => {
	setUp();
	panel.openConditionalFormatPanel();
	for (const [condition, shown] of [["between", ["conditionalValueLabel", "conditionalValueToLabel", "conditionalStyleLabel"]], ["top", ["conditionalCountLabel", "conditionalStyleLabel"]], ["color_scale", ["conditionalScaleLabel"]], ["blank", ["conditionalStyleLabel"]]]) {
		elements.conditionalCondition.value = condition;
		panel.renderFormInputs();
		const visible = ["conditionalValueLabel", "conditionalValueToLabel", "conditionalCountLabel", "conditionalStyleLabel", "conditionalScaleLabel"].filter((name) => !elements[name].hidden);
		assert.deepEqual(visible, shown, condition);
	}
});

test("rules can be edited, moved up and deleted from the list", () => {
	setUp([
		{ id: "a", column: "region", condition: "text_contains", value: "west", style: "yellow" },
		{ id: "b", column: "net_sales", condition: "top", count: 1, style: "green" },
	]);
	panel.openConditionalFormatPanel();
	assert.equal(listed().length, 2);
	const [first, second] = listed();
	assert.equal(first.children[1].textContent, 'Region contains "west"');
	assert.equal(first.children[2].disabled, true, "the first rule cannot move up");
	second.children[2].fire("click");
	assert.deepEqual(state.conditionalFormats.map((rule) => rule.id), ["b", "a"]);
	listed()[1].children[1].fire("click");
	assert.equal(elements.saveConditionalRule.textContent, "Save rule");
	elements.conditionalValue.value = "east";
	panel.submitRule();
	assert.equal(state.conditionalFormats[1].value, "east");
	assert.equal(state.conditionalFormats.length, 2, "editing replaces the rule");
	listed()[0].children[3].fire("click");
	assert.deepEqual(state.conditionalFormats.map((rule) => rule.id), ["a"]);
});

test("the painter colors matching cells and leaves others alone", () => {
	setUp([
		{ id: "a", column: "net_sales", condition: "top", count: 1, style: "green" },
		{ id: "b", column: "region", condition: "equal_to", value: "West", style: "light-red" },
		{ id: "c", column: "hidden_column", condition: "blank", style: "yellow" },
	]);
	const paint = panel.conditionalPainter();
	const top = node("td");
	paint(top, state.page.columns[1], 40);
	assert.equal(top.style.backgroundColor, "#c6efce");
	assert.ok(top.classList.contains("conditional-format"));
	const other = node("td");
	paint(other, state.page.columns[1], 25);
	assert.equal(other.style.backgroundColor, undefined);
	const west = node("td");
	paint(west, state.page.columns[0], "West");
	assert.equal(west.style.color, "#9c0006");
	setUp();
	assert.equal(panel.conditionalPainter(), null, "no rules, no painter");
});

test("a fill with no text color gets dark text, and red text follows the theme", () => {
	setUp([
		{ id: "a", column: "region", condition: "equal_to", value: "West", style: "red-fill" },
		{ id: "b", column: "net_sales", condition: "top", count: 1, style: "red-text" },
	]);
	const paint = panel.conditionalPainter();
	const filled = node("td");
	paint(filled, state.page.columns[0], "West");
	assert.equal(filled.style.backgroundColor, "#ffc7ce");
	assert.ok(filled.classList.contains("on-pale-fill"));
	const red = node("td");
	paint(red, state.page.columns[1], 40);
	assert.equal(red.style.color, "var(--conditional-red-text)");
	assert.equal(red.classList.contains("on-pale-fill"), false);
});

test("with more rows than are loaded, top N ranks the whole table once Snowflake answers", async () => {
	setUp([{ id: "a", column: "net_sales", condition: "top", count: 2, style: "green" }]);
	panel.forgetWholeTableRanks();
	state.page.nextCursor = "more";
	state.exactCount = 5000;
	const { querySessionClient } = await import("./state.js");
	const asked = [];
	querySessionClient.rank = async (query, rules) => { asked.push(rules); return { rules: [{ available: true, low: "100", high: null }] }; };
	const fill = (paint, value) => { const cell = node("td"); paint(cell, state.page.columns[1], value); return cell.style.backgroundColor; };
	// Until it answers, the loaded rows stand in: 40 and 25 are their top two.
	assert.equal(fill(panel.conditionalPainter(), 25), "#c6efce");
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(asked, [[{ column: "net_sales", kind: "top", count: 2 }]]);
	assert.ok(calls.some((call) => call[0] === "renderVirtualRows"), "the grid repaints with the answer");
	// The table's top two are 100 or more, so no loaded row is among them.
	assert.equal(fill(panel.conditionalPainter(), 40), undefined);
	assert.equal(asked.length, 1, "the answer is remembered");
	state.exactCount = null;
});

test("from a pivot value's right-click menu the rule starts on that value", () => {
	setUp();
	state.pivotResult = {};
	state.selection.focusColumn = 0;
	pivotGrid.setPivotRuleColumns([{ key: "pivot:sum_net_sales", label: "Sum of Net sales", type: "currency" }, { key: "pivot:pct", label: "% of total", type: "percent" }]);
	panel.openConditionalFormatPanel({ columnIndex: 1 });
	assert.equal(elements.conditionalColumn.value, "pivot:pct", "the value clicked, not the first");
	panel.closeConditionalFormatPanel();
	panel.openConditionalFormatPanel();
	assert.equal(elements.conditionalColumn.value, "pivot:sum_net_sales", "otherwise the active cell's");
	pivotGrid.setPivotRuleColumns([]);
	panel.closeConditionalFormatPanel();
	state.pivotResult = null;
});

// supply (round 27): Ctrl+Z passed over a rule and undid the freeze before it.
test("adding, deleting and clearing rules are each one undo step", (t) => {
	setUp();
	const freeze = { label: "Column layout", domain: "layout" };
	state.editUndo = [freeze];
	t.after(() => { state.editUndo = []; });
	panel.registerConditionalFormatEvents();
	panel.openConditionalFormatPanel();
	elements.conditionalValue.value = "20";
	elements.conditionalStyle.value = "green";
	assert.equal(panel.submitRule(), true);
	assert.deepEqual(state.editUndo.map((action) => action.label), ["Column layout", "Add rule"]);
	const [added] = state.conditionalFormats;
	listed()[0].children.at(-1).fire("click");
	assert.deepEqual(state.editUndo.at(-1).previous, [added]);
	panel.restoreConditionalRules(state.editUndo.at(-1).previous);
	assert.deepEqual(state.conditionalFormats, [added]);
	elements.clearConditionalRules.fire("click");
	assert.deepEqual(state.editUndo.map((action) => action.label), ["Column layout", "Add rule", "Delete rule", "Clear rules"]);
	assert.equal(state.conditionalFormats.length, 0);
});

test("on a pivot a new rule starts on the value of the active cell", (t) => {
	setUp();
	const body = elements.body;
	t.after(() => { elements.body = body; state.pivotResult = null; pivotGrid.setPivotRuleColumns([]); });
	state.pivotResult = {};
	pivotGrid.setPivotRuleColumns([{ key: "pivot:sum_net_sales", label: "Sum of Net sales", type: "currency" }, { key: "pivot:count", label: "Count of rows", type: "number" }]);
	elements.body = { querySelector: (selector) => (selector === "td.active-cell[data-measure]" ? { dataset: { measure: "1" } } : null), querySelectorAll: () => [] };
	panel.openConditionalFormatPanel();
	assert.equal(elements.conditionalColumn.value, "pivot:count");
});
