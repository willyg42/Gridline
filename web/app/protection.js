// Protect a sheet: the dialog that protects a worksheet, the check every
// change asks first, and the read-only formula bar while it is protected.
// The rules are in protection-model.js.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { activeWorksheet } from "./workbook-access.js";
import { normalizeProtection, protectionRefusal } from "./protection-model.js";
import { showToast } from "./toast.js";
import { renderWorksheetName } from "./worksheets.js";

export function activeProtection() {
	return normalizeProtection(activeWorksheet()?.protection);
}

// editRefusal is why a change of `kind` can't be made on the active worksheet,
// or "" when it can.
export function editRefusal(kind) {
	return protectionRefusal(activeProtection(), kind, state.worksheetName || activeWorksheet()?.name);
}

// refuseEdit tells the person when a change is refused, and returns true then.
export function refuseEdit(kind) {
	const refusal = editRefusal(kind);
	if (refusal) showToast(refusal);
	return Boolean(refusal);
}

// renderProtection shows the active worksheet's protection outside the tabs:
// the formula bar can't be typed into while cells are protected, or while a
// pivot is shown (its cells are worked out; the bar shows the active one).
export function renderProtection() {
	// A formula of another worksheet goes on being typed, whatever this one allows.
	if (!elements.formula || state.heldFormula) return;
	const pivot = Boolean(state.pivotResult) && !elements.pivotBanner.hidden;
	const locked = Boolean(editRefusal("content"));
	elements.formula.readOnly = locked || pivot;
	// A pivot takes no formula, so it shows no hint to type one.
	elements.formula.placeholder = pivot ? "" : "Enter a value or formula, for example =SUM(D2:D10)";
	elements.formula.title = pivot ? "A pivot's cells are worked out from its table and can't be typed in" : locked ? "This worksheet is protected" : "";
}

export function openProtectDialog() {
	const current = activeProtection();
	elements.protectAllowFormats.checked = current?.formats ?? false;
	elements.protectAllowCalculated.checked = current?.calculated ?? false;
	elements.protectDialogTitle.textContent = `Protect ${state.worksheetName || "worksheet"}`;
	elements.protectDialog.showModal();
	elements.protectSubmit.focus();
}

function setProtection(protection) {
	const sheet = activeWorksheet();
	if (!sheet) return;
	if (protection) sheet.protection = protection;
	else delete sheet.protection;
	actions.persistWorkbook();
	renderWorksheetName();
}

// unprotectActiveWorksheet lifts protection from the active worksheet.
export function unprotectActiveWorksheet() {
	if (!activeProtection()) return;
	setProtection(null);
	showToast(`${state.worksheetName} is no longer protected`);
}

function onSubmit(event) {
	event.preventDefault();
	setProtection({ formats: elements.protectAllowFormats.checked, calculated: elements.protectAllowCalculated.checked });
	elements.protectDialog.close();
	showToast(`${state.worksheetName} is protected`);
}

export function registerProtection() {
	elements.protectForm.addEventListener("submit", onSubmit);
	elements.protectCancel.addEventListener("click", () => elements.protectDialog.close());
}
