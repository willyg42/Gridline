// Columns restricted for everyone, by the table's rules that the server keeps.
// The server enforces them: it reads without those columns, so here they are
// only said, and set or lifted by someone who may.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { showToast } from "./toast.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { derivedFromRestricted } from "./restricted-columns.js";
import { forgetSheetCells } from "./sheet-cells.js";
import { forgetSheetTotals } from "./sheet-totals.js";
import { forgetColumnTotals } from "./column-totals.js";

// How long what the server last said of a table's rules is used.
const readEvery = 30_000;

let current = { source: "", available: false, mayChange: false, restricted: [], history: [], at: 0 };
export const tableRules = () => current;

// ruledKeys are the columns a table's rules restrict, as last heard: what a
// pivot is read without, as it is without a workbook's restricted columns.
const ruled = new Map();
export const ruledKeys = (source) => ruled.get(source) || new Set();
const ruledNames = new Map();
// ruledLabel is such a column's name, which the table's columns no longer give.
export const ruledLabel = (source, key) => ruledNames.get(`${source}\u001f${key}`) || "";

// withheldKeys are the columns a view of `source` goes without: the restricted
// ones and the calculated columns built from them. `page`, read by the server,
// names them too, so this holds before the rules are heard of.
export function withheldKeys(source, calculatedColumns, page) {
	const restricted = [...ruledKeys(source), ...(page?.restricted || [])];
	if (!restricted.length) return new Set();
	return new Set([...restricted, ...derivedFromRestricted(calculatedColumns, { restricted }).map((column) => column.key)]);
}

const and = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// noticeText says which columns everyone is without, and which calculated
// columns (`built`, their names) go with them.
export function noticeText(restricted, built = []) {
	const names = restricted.map((rule) => rule.label);
	if (!names.length) return "";
	return `Restricted for everyone on this table: ${and(names)}. ${names.length === 1 ? "It is" : "They are"} left out of every sheet, pivot, file and email.${built.length ? ` So ${built.length === 1 ? `is ${built[0]}, which is` : `are ${and(built)}, which are`} built from ${names.length === 1 ? "it" : "them"}.` : ""}`;
}

// reasonText is why a column was restricted, where the server says.
export const reasonText = (change) => (change.reason ? ` · Reason: ${change.reason}` : "");

// historyLine is one change, as the dialog lists it.
export function historyLine(change) {
	return `${new Date(change.at).toLocaleString()} · ${change.by || "unknown"} ${change.restricted ? "restricted" : "lifted the restriction on"} ${change.label}${reasonText(change)}`;
}

const known = () => current.source && current.source === state.source;

function render() {
	const restricted = known() ? current.restricted : [];
	if (elements.tableRulesNotice) {
		elements.tableRulesNotice.hidden = !restricted.length;
		const built = derivedFromRestricted(state.calculatedColumns, { restricted: restricted.map((rule) => rule.column) });
		elements.tableRulesNoticeText.textContent = noticeText(restricted, built.map((column) => column.name || column.key));
	}
	if (elements.tableRulesButton) elements.tableRulesButton.hidden = !(known() && current.available && (current.mayChange || restricted.length || current.history.length));
	if (elements.tableRulesDialog?.open) renderDialog();
}

function take(source, body) {
	ruled.set(source, new Set((body.restricted || []).map((rule) => rule.column)));
	for (const rule of body.restricted || []) ruledNames.set(`${source}\u001f${rule.column}`, rule.label);
	current = { source, available: body.available === true, mayChange: body.mayChange === true, restricted: body.restricted || [], history: body.history || [], showsReasons: body.showsReasons === true, at: Date.now() };
}

// noteTableShown reads the rules of the table on screen when they are not
// known, or were read a while ago.
let asking = "";
export async function noteTableShown({ again = false } = {}) {
	const source = state.source;
	render();
	if (!source || isBlankSheetSource(source) || asking === source || (!again && known() && Date.now() - current.at < readEvery)) return;
	asking = source;
	try {
		const response = await fetch(`/api/v1/table-rules?source=${encodeURIComponent(source)}`);
		if (response.ok) {
			const heard = ruled.has(source);
			const before = [...ruledKeys(source)].join();
			const was = known() ? current.restricted : [];
			take(source, await response.json());
			const lifted = was.filter((rule) => !ruledKeys(source).has(rule.column)).map((rule) => rule.label);
			if (lifted.length) showToast(`${and(lifted)} ${lifted.length === 1 ? "is" : "are"} no longer restricted for everyone`);
			// The server leaves a restricted column out of the grid by itself; a
			// pivot also has to be told to take it out of what it shows.
			if (before !== [...ruledKeys(source)].join() && (heard || state.pivot) && state.source === source) reread();
		}
	} catch { /* the server enforces the rules whatever the page knows of them */ }
	asking = "";
	render();
}

// reread reads the sheet again, as the rules now leave it. What other sheets
// of the table had read, and what was worked out from it, is read again too.
function reread() {
	for (const sheet of state.worksheets || []) {
		for (const table of sheet.objects || []) if (table.type === "connectedTable" && table.source === state.source && sheet.id !== state.activeWorksheetId) table.runtime = null;
	}
	forgetSheetCells();
	forgetSheetTotals();
	forgetColumnTotals();
	actions.resetPaging("Reading the table again…", { clearCache: true, recordHistory: false });
}

async function change(column, restricted, reason = "") {
	const source = state.source;
	try {
		const response = await fetch("/api/v1/table-rules", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source, column, restricted, ...(reason ? { reason } : {}) }) });
		const body = await response.json();
		if (!response.ok) throw new Error(body.error);
		take(source, body);
		render();
		if (state.source === source) reread();
		return true;
	} catch (error) {
		showToast(error.message || "The rule could not be changed");
		return false;
	}
}

// askToRestrictForEveryone confirms a column's restriction for everyone.
export function askToRestrictForEveryone(column) {
	const dialog = elements.restrictEveryoneDialog;
	elements.restrictEveryoneTitle.textContent = `Restrict ${column.label} for everyone?`;
	dialog.dataset.column = column.key;
	elements.restrictEveryoneReason.value = "";
	if (elements.restrictEveryoneReasonLabel) elements.restrictEveryoneReasonLabel.textContent = `Reason (optional, ${current.showsReasons ? "shown with the restriction" : "kept in the audit log"})`;
	elements.restrictEveryoneSchedules.hidden = true;
	dialog.showModal();
	listSchedules(column);
}

// listSchedules names, before the confirmation, the scheduled exports that use
// the column, everybody's and not only one's own: their next runs go without it.
async function listSchedules(column) {
	const source = state.source;
	let found = [];
	try {
		const response = await fetch(`/api/v1/table-rules/schedules?${new URLSearchParams({ source, column: column.key })}`);
		if (response.ok) found = (await response.json()).schedules || [];
	} catch {
		// The list is a help: the restriction can be made without it.
	}
	const names = [...new Set(found.map((each) => (each.owner ? `${each.name} (${each.owner})` : each.name)))];
	const dialog = elements.restrictEveryoneDialog;
	if (!names.length || !dialog.open || dialog.dataset.column !== column.key || state.source !== source) return;
	const note = elements.restrictEveryoneSchedules;
	note.textContent = `${names.length === 1 ? "This scheduled export uses" : "These scheduled exports use"} it and will run without it: ${names.join(", ")}.`;
	note.hidden = false;
}

function renderDialog() {
	const item = (text, ...more) => {
		const line = document.createElement("li");
		line.append(text, ...more);
		return line;
	};
	const restricted = known() ? current.restricted : [];
	elements.tableRulesList.replaceChildren(...(restricted.length ? restricted.map((rule) => {
		if (!current.mayChange) return item(`${rule.label}${reasonText(rule)}`);
		const lift = document.createElement("button");
		lift.type = "button";
		lift.className = "button ghost";
		lift.textContent = "Lift";
		lift.setAttribute("aria-label", `Lift the restriction on ${rule.label}`);
		lift.addEventListener("click", async () => {
			lift.disabled = true;
			if (await change(rule.column, false)) showToast(`${rule.label} is no longer restricted for everyone`);
			lift.disabled = false;
		});
		return item(`${rule.label}${reasonText(rule)} `, lift);
	}) : [item("No column of this table is restricted for everyone.")]));
	elements.tableRulesHistory.replaceChildren(...current.history.map((entry) => item(historyLine(entry))));
	elements.tableRulesHistory.hidden = !current.history.length;
	elements.tableRulesWho.textContent = current.mayChange
		? "To restrict another column, right-click its header and choose Restrict for everyone."
		: "Only a data steward named by whoever runs Gridline here can change these.";
}

export function registerTableRuleEvents() {
	if (!elements.tableRulesDialog) return;
	const open = () => {
		renderDialog();
		elements.tableRulesDialog.showModal();
		current.at = 0;
		noteTableShown();
	};
	elements.tableRulesButton.addEventListener("click", open);
	elements.tableRulesNoticeOpen.addEventListener("click", open);
	elements.tableRulesClose.addEventListener("click", () => elements.tableRulesDialog.close());
	elements.cancelRestrictEveryone.addEventListener("click", () => elements.restrictEveryoneDialog.close());
	elements.confirmRestrictEveryone.addEventListener("click", async () => {
		const dialog = elements.restrictEveryoneDialog;
		const column = dialog.dataset.column;
		dialog.close();
		if (await change(column, true, elements.restrictEveryoneReason.value.trim())) showToast("Restricted for everyone");
	});
}
