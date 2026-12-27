// Conditional formatting: the panel that lists, adds, edits, reorders and
// deletes a worksheet's rules, and the painter the grid uses to color cells.
// Rules are saved with the worksheet. Most colors are worked out from the rows
// loaded in the browser. Top N, color scales, data bars and icon sets rank the whole result: when the
// table has more rows than the browser holds, Snowflake answers what they need
// (the lowest and highest value, or the Nth), once per query and rules, and
// the loaded rows stand in until it does. A very large table waits until the
// person has agreed to read the whole table once.
import { announce } from "./announce.js";
import { elements } from "./elements.js";
import { setUnavailable } from "./availability.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { closeOtherPanels, registerPanel } from "./panels.js";
import { editHistoryLimit, pushAction } from "./edit-history.js";
import { onUndoKeydown, undoAction } from "./cell-edits.js";
import { getCellValue } from "./cell-values.js";
import { compileCalculatedExpression, evaluateCalculatedExpression } from "./globals.js";
import { rankColumns } from "./page-loading.js";
import { askLargeScan, largeScanQuestion } from "./scan-guard.js";
import { scanApprovalKey } from "./scan-rules.js";
import { refuseEdit } from "./protection.js";
import { pivotRuleColumns } from "./pivot-grid.js";
import { fitPivotEdges } from "./pivot-scroll.js";
import { selectedPivotMeasures } from "./pivot-value-format.js";
import { decoratePivotRows, everyPivotRow, fitPivotWindow, windowedPivot } from "./pivot-window.js";
import {
	barColors, buildRuleContext, measurableTypes, rankRequests, withWholeTableRanks, cellStyle, conditionInputs, conditions, describeRule, formulaTruth, iconSets, maximumRules, normalizeRule, normalizeRules, ruleSwatch, scales, styles,
} from "./conditional-format-model.js";

let editingRuleId = "";

// On a pivot the rules colour its values, one "column" per value.
const pageColumns = () => (state.pivotResult ? pivotRuleColumns() : state.page?.columns || []);
const columnTypes = () => Object.fromEntries([...state.availableColumns, ...pageColumns()].map((column) => [column.key, column.type]));
const columnLabel = (key) => [...pageColumns(), ...state.availableColumns].find((column) => column.key === key)?.label || key;

export function activeRules() {
	return normalizeRules(state.conditionalFormats, columnTypes());
}

// themedText lets the plain red of "Red text" lighten on a dark page; the
// other text colors are chosen to sit on their own pale fill.
const themedText = (text) => (text === "#c00000" ? "var(--conditional-red-text)" : text);

// Snowflake's answers for ranking rules, by query and rules.
const rankAnswers = new Map();
let rankPending = null;

const rankingRead = "Ranking whole columns";
let askingRanking = false;

// askRankingScan asks, once, whether colour rules that rank may read the whole
// table. Until it is agreed to, and after it is declined, they rank the loaded
// rows.
function askRankingScan(question) {
	state.scanDeclined ||= new Set();
	const declined = scanApprovalKey(state.source, rankingRead);
	if (askingRanking || state.scanDeclined.has(declined)) return;
	askingRanking = true;
	queueMicrotask(() => askLargeScan(question)
		.then((agreed) => { if (!agreed) state.scanDeclined.add(declined); })
		.finally(() => { askingRanking = false; actions.renderVirtualRows(true); }));
}

// wholeTableRanks is Snowflake's answers for the ranking rules over every row,
// or null while it works, when the loaded rows are the whole result, or when
// the person has not yet agreed to read a very large table.
function wholeTableRanks(asked) {
	const page = state.page;
	if (!asked.length || !(page.nextCursor || page.previousCursor)) return null;
	const requests = asked.map(({ request }) => request);
	const key = JSON.stringify([state.requestEpoch, state.source, requests]);
	if (rankAnswers.has(key)) return rankAnswers.get(key);
	if (rankPending?.key === key) return null;
	const question = largeScanQuestion(rankingRead);
	if (question) {
		askRankingScan(question);
		return null;
	}
	rankPending?.controller.abort();
	const controller = new AbortController();
	rankPending = { key, controller };
	rankColumns(requests, controller.signal)
		.then((result) => {
			if (result === undefined || controller.signal.aborted) return;
			rankAnswers.set(key, result?.rules || []);
			if (rankAnswers.size > 50) rankAnswers.delete(rankAnswers.keys().next().value);
			actions.renderVirtualRows(true);
		})
		.catch(() => {
			// The loaded rows keep standing in; a failed rank is not worth an interruption.
			if (!controller.signal.aborted) rankAnswers.set(key, []);
		})
		.finally(() => { if (rankPending?.key === key) rankPending = null; });
	return null;
}

// forgetWholeTableRanks drops what is known, for tests.
export function forgetWholeTableRanks() {
	rankPending?.controller.abort();
	rankPending = null;
	rankAnswers.clear();
}

// conditionalPainter returns a function that colors one rendered cell, or null
// when the worksheet has no rule for a shown column. Ranking rules (top, bottom,
// color scale) are worked out once, over the whole result where Snowflake has
// answered, and over the loaded rows until then.
export function conditionalPainter() {
	const columns = pageColumns();
	const shown = new Set(columns.map((column) => column.key));
	const rules = activeRules().filter((rule) => shown.has(rule.column) || (rule.condition === "formula" && rule.wholeRow));
	if (!rules.length || !state.page?.rows?.length) return null;
	const indexOf = new Map(columns.map((column, index) => [column.key, index]));
	const valuesFor = (key) => state.page.rows.map((_, row) => getCellValue(row, indexOf.get(key)));
	const typeFor = (key) => columns[indexOf.get(key)]?.type;
	const warehouse = state.page.supportsWarehouseFormulas === true;
	const asked = rankRequests(rules, (key) => warehouse || !columns[indexOf.get(key)]?.calculated);
	const answers = wholeTableRanks(asked);
	const loaded = buildRuleContext(rules, valuesFor, typeFor);
	const context = answers ? withWholeTableRanks(loaded, asked, answers, typeFor) : loaded;
	context.formulaMatch = formulaMatcher(rules, indexOf);
	return (cell, column, value) => paintStyle(cell, cellStyle(rules, context, column, value, Number(cell.dataset?.row)));
}

// compileRuleFormula reads a formula rule's formula against the table's
// columns, hidden ones included; it throws for a column the table lacks.
export function compileRuleFormula(formula) {
	return compileCalculatedExpression(formula, state.availableColumns);
}

// formulaMatcher answers whether a formula rule is true on a loaded row,
// working each rule out once per row. A cell reads as the grid shows it,
// typed values and calculated columns included; a hidden column reads the
// row's own value. An error leaves the row plain.
function formulaMatcher(rules, indexOf) {
	const compiled = new Map();
	for (const rule of rules) {
		if (rule.condition !== "formula") continue;
		try {
			compiled.set(rule.id, compileRuleFormula(rule.formula));
		} catch {
			compiled.set(rule.id, null);
		}
	}
	if (!compiled.size) return null;
	const answers = new Map();
	return (rule, row) => {
		const key = `${rule.id}\u001f${row}`;
		if (answers.has(key)) return answers.get(key);
		let answer = false;
		const formula = compiled.get(rule.id);
		if (formula) {
			try {
				answer = formulaTruth(evaluateCalculatedExpression(formula, (columnKey) => {
					const value = indexOf.has(columnKey) ? getCellValue(row, indexOf.get(columnKey)) : state.page.rows[row]?.[columnKey];
					if (typeof value === "string" && value.startsWith("#")) throw new Error(value);
					return value;
				}));
			} catch {
				answer = false;
			}
		}
		answers.set(key, answer);
		return answer;
	};
}

// paintPivotCells colours a pivot's value cells by the worksheet's rules. The
// whole pivot is in the browser, so Top N, scales, bars and icons rank every
// value cell of the body; subtotals and totals are left plain.
export function paintPivotCells(root = elements.body) {
	const columns = pivotRuleColumns();
	const keys = new Set(columns.map((column) => column.key));
	const rules = activeRules().filter((rule) => keys.has(rule.column));
	if (!rules.length || !root?.querySelectorAll) return;
	// A large pivot is ranked by all its cells, and coloured as they are drawn.
	const whole = root === elements.body ? windowedPivot() : null;
	const valueOf = (cell) => (cell.dataset.value === undefined ? null : Number(cell.dataset.value));
	const byKey = new Map(columns.map((column) => [column.key, column]));
	const valuesByKey = new Map();
	const gather = (cells) => {
		for (const cell of cells) {
			const key = cell.dataset.ruleColumn;
			if (!key) continue;
			if (!valuesByKey.has(key)) valuesByKey.set(key, []);
			valuesByKey.get(key).push(valueOf(cell));
		}
	};
	const painter = () => {
		const context = buildRuleContext(rules, (key) => valuesByKey.get(key) || [], (key) => byKey.get(key)?.type);
		return (cells) => { for (const cell of cells) if (cell.dataset.ruleColumn) paintStyle(cell, cellStyle(rules, context, byKey.get(cell.dataset.ruleColumn), valueOf(cell))); };
	};
	if (whole) {
		const paintWhole = () => {
			decoratePivotRows(painter(), { icons: rules.some((rule) => rule.condition === "icon_set") });
			// An icon takes room beside the value.
			fitPivotWindow(true);
			// Measuring lifted the rule of the column the right edge cuts.
			fitPivotEdges();
		};
		// Ranked by every value, which takes a while to work out for a large one:
		// it is coloured a moment after it is shown.
		if (whole.complete) {
			gather(whole.lines.flat());
			paintWhole();
		} else everyPivotRow(whole, gather, paintWhole);
		return;
	}
	const cells = [...root.querySelectorAll("td[data-rule-column]")];
	gather(cells);
	painter()(cells);
}

function paintStyle(cell, style) {
	if (!style) return;
	cell.classList.add("conditional-format");
	// Not by colour alone (WCAG 1.4.1): a screen reader hears which rule matched.
	if (style.rule) cell.setAttribute?.("aria-description", `Highlighted: ${describeRule(style.rule, columnLabel(style.rule.column))}`);
	if (style.fill) {
		// The fill stays when the cell is selected, tinted (styles.css), as its
		// text colour is chosen for the fill, not for the selection's colour.
		cell.style.backgroundColor = style.fill;
		cell.style.setProperty?.("background-color", style.fill, "important");
		cell.classList.add("cf-fill");
	}
	if (style.text) cell.style.color = themedText(style.text);
	// A pale fill needs dark text, whichever theme the page is in.
	else if (style.fill) cell.classList.add("on-pale-fill");
	if (style.bar) paintBar(cell, style.bar);
	if (style.icon) paintIcon(cell, style.icon);
}

// paintBar draws a data bar behind the value. The bar is a custom property the
// stylesheet draws as a background image, set as important, so hovering,
// selecting and the active cell, which change only the background color, keep
// it, and a data-validation circle is layered over it. With negative values a
// thin line marks zero.
function paintBar(cell, bar) {
	const from = (bar.start * 100).toFixed(2);
	const to = ((bar.start + bar.width) * 100).toFixed(2);
	const fill = `linear-gradient(90deg, transparent ${from}%, ${bar.color} ${from}%, ${bar.color} ${to}%, transparent ${to}%)`;
	const at = (bar.axis * 100).toFixed(2);
	// Always two layers, the axis (clear when every value is on one side of
	// zero) and the bar, so the stylesheet can size each one.
	const axis = bar.axis > 0 && bar.axis < 1
		? `linear-gradient(90deg, transparent calc(${at}% - 0.5px), var(--cf-axis) calc(${at}% - 0.5px), var(--cf-axis) calc(${at}% + 0.5px), transparent calc(${at}% + 0.5px)), `
		: "linear-gradient(transparent, transparent), ";
	cell.classList.add("cf-bar");
	cell.style.setProperty("--cf-bar", `${axis}${fill}`);
}

// paintIcon puts the icon at the start of the cell; a screen reader hears its name.
function paintIcon(cell, icon) {
	const mark = document.createElement("span");
	mark.className = "cf-icon";
	mark.textContent = icon.glyph;
	mark.style.color = icon.color;
	// A full circle draws smaller than the other icons in most fonts.
	if (icon.scale) mark.style.fontSize = `calc(13px * ${icon.scale})`;
	mark.setAttribute("role", "img");
	mark.setAttribute("aria-label", `${icon.name} (${icon.band})`);
	mark.title = `${icon.name}: in the ${icon.band === "middle" ? "middle third" : icon.band === "high" ? "top third" : "bottom third"} of the range`;
	cell.classList.add("cf-icon-cell");
	cell.append(mark);
}

// saveRules is one change to the rules, taken back by one Ctrl+Z. It returns
// the undo step, or false when the sheet is protected.
function saveRules(rules, label) {
	// The panel stays open beside the grid, so the sheet may be protected after it opened.
	if (refuseEdit("format")) return false;
	const step = { label, domain: "rules", previous: structuredClone(state.conditionalFormats || []), next: structuredClone(rules) };
	pushAction(state.editUndo, step, editHistoryLimit);
	state.editRedo = [];
	restoreConditionalRules(rules);
	return step;
}

// restoreConditionalRules puts the worksheet's rules in force: a change, or
// its Undo and Redo.
export function restoreConditionalRules(rules) {
	state.conditionalFormats = structuredClone(rules);
	actions.persistWorkbook();
	// A pivot is drawn whole, so it is drawn again with the new colours.
	if (state.pivotResult) actions.render();
	else actions.renderVirtualRows(true);
	renderRuleList();
}

function option(value, label) {
	const element = document.createElement("option");
	element.value = value;
	element.textContent = label;
	return element;
}

// openConditionalFormatPanel opens the rules, with a new rule for the column
// of the active cell, or for `columnIndex` (a pivot value right-clicked).
// opener is what had the keyboard when the panel opened, for it to go back to.
let opener = null;

export function openConditionalFormatPanel({ columnIndex } = {}) {
	if (!state.page) {
		actions.showToast("Open a table first");
		return;
	}
	if (refuseEdit("format")) return;
	closeOtherPanels("conditional-format");
	if (elements.conditionalFormatPanel.hidden) opener = document.activeElement;
	elements.conditionalFormatPanel.hidden = false;
	elements.conditionalFormatButton.classList.add("active");
	elements.conditionalCondition.replaceChildren(...conditions.map((condition) => option(condition.value, condition.label)));
	elements.conditionalStyle.replaceChildren(...styles.map((style) => option(style.value, style.label)));
	elements.conditionalScale.replaceChildren(...scales.map((scale) => option(scale.value, scale.label)));
	elements.conditionalBar.replaceChildren(...barColors.map((bar) => option(bar.value, bar.label)));
	elements.conditionalIcons.replaceChildren(...iconSets.map((set) => option(set.value, set.label)));
	resetForm(columnIndex);
	renderRuleList();
	// The keyboard goes to the panel, so opening it is heard (and from the
	// command palette, seen to have happened): its first choice, the column.
	elements.conditionalColumn?.focus?.({ preventScroll: true });
}

export function closeConditionalFormatPanel() {
	if (!elements.conditionalFormatPanel) return;
	const hadFocus = elements.conditionalFormatPanel.contains?.(document.activeElement);
	elements.conditionalFormatPanel.hidden = true;
	if (hadFocus && opener?.isConnected) opener.focus?.({ preventScroll: true });
	opener = null;
	elements.conditionalFormatButton?.classList.remove("active");
	editingRuleId = "";
}

function fillColumns(selected) {
	elements.conditionalColumn.replaceChildren(...pageColumns().map((column) => option(column.key, column.label)));
	if (selected) elements.conditionalColumn.value = selected;
}

// selectedColumnIndex is the place in pageColumns of the column the person is
// on: on a pivot the value of the active cell, else the first value selected.
function selectedColumnIndex() {
	if (!state.pivotResult) return state.selection.focusColumn;
	const active = elements.body?.querySelector?.("td.active-cell[data-measure]");
	return active ? Number(active.dataset.measure) : selectedPivotMeasures()[0] ?? 0;
}

function resetForm(columnIndex) {
	editingRuleId = "";
	const focused = pageColumns()[Number.isInteger(columnIndex) && columnIndex >= 0 ? columnIndex : selectedColumnIndex()];
	fillColumns(focused?.key);
	elements.conditionalCondition.value = ["number", "currency", "percent"].includes(focused?.type) ? "greater_than" : "text_contains";
	elements.conditionalValue.value = "";
	elements.conditionalValueTo.value = "";
	elements.conditionalCount.value = "10";
	elements.conditionalStyle.value = styles[0].value;
	elements.conditionalScale.value = scales[0].value;
	elements.conditionalBar.value = barColors[0].value;
	elements.conditionalIcons.value = iconSets[0].value;
	elements.conditionalReverse.checked = false;
	if (elements.conditionalWholeRow) elements.conditionalWholeRow.checked = false;
	elements.saveConditionalRule.textContent = "Add rule";
	elements.cancelConditionalEdit.hidden = true;
	elements.conditionalHint.textContent = "";
	renderFormInputs();
}

export function renderFormInputs() {
	const inputs = conditionInputs(elements.conditionalCondition.value);
	const formula = inputs === "formula";
	elements.conditionalValueLabel.hidden = !(inputs === 1 || inputs === 2 || formula);
	if (elements.conditionalValueName) elements.conditionalValueName.textContent = formula ? "Formula" : "Value";
	elements.conditionalValue.placeholder = formula ? "=[On hand] < [Reorder point]" : "";
	if (elements.conditionalWholeRowLabel) elements.conditionalWholeRowLabel.hidden = !formula;
	elements.conditionalValueToLabel.hidden = inputs !== 2;
	elements.conditionalCountLabel.hidden = inputs !== "count";
	elements.conditionalStyleLabel.hidden = ["scale", "bar", "icons"].includes(inputs);
	elements.conditionalScaleLabel.hidden = inputs !== "scale";
	elements.conditionalBarLabel.hidden = inputs !== "bar";
	elements.conditionalIconsLabel.hidden = inputs !== "icons";
	elements.conditionalReverseLabel.hidden = inputs !== "icons";
}

function editRule(rule) {
	editingRuleId = rule.id;
	fillColumns(rule.column);
	if (!pageColumns().some((column) => column.key === rule.column)) elements.conditionalColumn.append(option(rule.column, columnLabel(rule.column)));
	elements.conditionalColumn.value = rule.column;
	elements.conditionalCondition.value = rule.condition;
	elements.conditionalValue.value = rule.condition === "formula" ? rule.formula : rule.value || "";
	elements.conditionalValueTo.value = rule.valueTo || "";
	elements.conditionalCount.value = String(rule.count || 10);
	if (elements.conditionalWholeRow) elements.conditionalWholeRow.checked = rule.wholeRow === true;
	elements.conditionalStyle.value = rule.style || styles[0].value;
	elements.conditionalScale.value = rule.scale || scales[0].value;
	elements.conditionalBar.value = rule.bar || barColors[0].value;
	elements.conditionalIcons.value = rule.icons || iconSets[0].value;
	elements.conditionalReverse.checked = rule.reverse === true;
	elements.saveConditionalRule.textContent = "Save rule";
	elements.cancelConditionalEdit.hidden = false;
	elements.conditionalHint.textContent = "";
	renderFormInputs();
}

export function submitRule() {
	const column = elements.conditionalColumn.value;
	const type = columnTypes()[column];
	if (["data_bar", "icon_set"].includes(elements.conditionalCondition.value) && !measurableTypes.includes(type)) {
		elements.conditionalHint.textContent = `${elements.conditionalCondition.value === "data_bar" ? "Data bars" : "Icon sets"} need a number column.`;
		return false;
	}
	const draft = {
		id: editingRuleId || undefined, column, condition: elements.conditionalCondition.value,
		value: elements.conditionalValue.value, valueTo: elements.conditionalValueTo.value, count: elements.conditionalCount.value,
		style: elements.conditionalStyle.value, scale: elements.conditionalScale.value,
		bar: elements.conditionalBar.value, icons: elements.conditionalIcons.value, reverse: elements.conditionalReverse.checked,
		...(conditionInputs(elements.conditionalCondition.value) === "formula" ? { formula: elements.conditionalValue.value, wholeRow: elements.conditionalWholeRow?.checked === true } : {}),
	};
	const rule = normalizeRule(draft, type);
	// A formula names columns the table has, and works out to an answer.
	if (rule?.condition === "formula") {
		try {
			compileRuleFormula(rule.formula);
		} catch (error) {
			elements.conditionalHint.textContent = `The formula can't be used: ${String(error.message || error).replace(/^Invalid[^:]*:\s*/, "")}`;
			return false;
		}
	}
	if (!rule) {
		const inputs = conditionInputs(draft.condition);
		if (inputs === "formula") {
			elements.conditionalHint.textContent = "Enter a formula that starts with =, such as =[On hand] < [Reorder point].";
			return false;
		}
		elements.conditionalHint.textContent = inputs === "count" ? "Enter how many values, from 1 to 1,000."
			: type === "date" ? "Enter a date such as 2026-01-31." : ["number", "currency", "percent"].includes(type) && draft.condition !== "text_contains" && draft.condition !== "equal_to" ? "Enter a number." : "Enter a value.";
		return false;
	}
	const rules = activeRules();
	const index = rules.findIndex((candidate) => candidate.id === editingRuleId);
	if (index >= 0) rules[index] = rule;
	else if (rules.length >= maximumRules) {
		elements.conditionalHint.textContent = `A worksheet can have up to ${maximumRules} rules.`;
		return false;
	} else rules.push(rule);
	// A refused save keeps the draft, so it can be saved after unprotecting.
	if (!saveRules(rules, index >= 0 ? "Edit rule" : "Add rule")) return false;
	resetForm();
	announce(`Rule ${index >= 0 ? "saved" : "added"}: ${describeRule(rule, columnLabel(rule.column))}`);
	return true;
}

function swatch(rule) {
	const element = document.createElement("span");
	element.className = "conditional-rule-swatch";
	element.textContent = "Aa";
	const colors = ruleSwatch(rule);
	if (colors.scale) element.style.background = `linear-gradient(90deg, ${colors.scale.join(", ")})`;
	else if (colors.bar) {
		element.textContent = "";
		element.style.background = `linear-gradient(90deg, ${colors.bar} 70%, transparent 70%)`;
	} else if (colors.icons) {
		element.textContent = "";
		for (const icon of colors.icons) {
			const glyph = document.createElement("span");
			glyph.textContent = icon.glyph;
			glyph.style.color = icon.color;
			element.append(glyph);
		}
	} else {
		if (colors.fill) element.style.background = colors.fill;
		if (colors.text) element.style.color = colors.text;
	}
	return element;
}

function ruleButton(text, label, onClick) {
	const button = document.createElement("button");
	button.type = "button";
	button.textContent = text;
	button.title = label;
	button.setAttribute("aria-label", label);
	button.addEventListener("click", onClick);
	return button;
}

export function renderRuleList() {
	if (!elements.conditionalRuleList) return;
	const rules = activeRules();
	elements.conditionalRuleList.replaceChildren();
	setUnavailable(elements.clearConditionalRules, rules.length === 0 ? "There are no rules to clear" : "");
	if (!rules.length) {
		const empty = document.createElement("p");
		empty.className = "conditional-rule-empty";
		empty.textContent = "No rules yet. Add one below.";
		elements.conditionalRuleList.append(empty);
		return;
	}
	rules.forEach((rule, index) => {
		const row = document.createElement("div");
		row.className = "conditional-rule";
		row.dataset.ruleId = rule.id;
		if (rule.id === editingRuleId) row.classList.add("editing");
		const description = describeRule(rule, columnLabel(rule.column));
		const name = ruleButton(description, `Edit rule: ${description}`, () => { editRule(rule); renderRuleList(); });
		name.className = "conditional-rule-name";
		const up = ruleButton("↑", "Move up (earlier rules win)", () => {
			const next = activeRules();
			[next[index - 1], next[index]] = [next[index], next[index - 1]];
			saveRules(next, "Move rule");
		});
		setUnavailable(up, index === 0 ? "This rule is already first" : "");
		const remove = ruleButton("×", `Delete rule: ${description}`, () => {
			if (editingRuleId === rule.id) resetForm();
			saveRules(activeRules().filter((candidate) => candidate.id !== rule.id), "Delete rule");
		});
		row.append(swatch(rule), name, up, remove);
		elements.conditionalRuleList.append(row);
	});
}

export function registerConditionalFormatEvents() {
	registerPanel("conditional-format", closeConditionalFormatPanel);
	elements.conditionalFormatButton.addEventListener("click", () => {
		if (elements.conditionalFormatPanel.hidden) openConditionalFormatPanel();
		else closeConditionalFormatPanel();
	});
	elements.conditionalFormatPanel.addEventListener?.("keydown", onUndoKeydown);
	elements.closeConditionalFormat.addEventListener("click", closeConditionalFormatPanel);
	elements.conditionalCondition.addEventListener("change", renderFormInputs);
	elements.conditionalRuleForm.addEventListener("submit", (event) => {
		event.preventDefault();
		submitRule();
	});
	elements.cancelConditionalEdit.addEventListener("click", () => { resetForm(); renderRuleList(); });
	elements.clearConditionalRules.addEventListener("click", () => {
		const cleared = [...(state.conditionalFormats || [])];
		const step = cleared.length ? saveRules([], "Clear rules") : false;
		if (!step) return;
		resetForm();
		// Said aloud, with a way back, as a deleted rule's colours leave the grid at once.
		// The message is itself read out.
		actions.showToast(`${cleared.length === 1 ? "1 rule" : `${cleared.length} rules`} cleared · Ctrl+Z puts ${cleared.length === 1 ? "it" : "them"} back`, { label: "Undo", run: () => { if (!undoAction(step)) actions.showToast("Something changed since: undo it with Ctrl+Z on that worksheet"); } });
	});
}
