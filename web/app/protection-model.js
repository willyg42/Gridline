// Protect a sheet, the rules without the page. A protected worksheet keeps its
// cells, notes and data validation as they are; formatting and calculated
// columns can be left open. Sorting, filtering, searching, pivots, copying
// and exports never change the worksheet, so protection leaves them alone.
// It guards against accidental changes, not people: anyone with the workbook
// can unprotect it, and the Snowflake source is read-only either way.

// The kinds of change a protected sheet is asked about.
export const protectedKinds = ["content", "note", "validation", "format", "calculated"];

// normalizeProtection keeps a worksheet's protection, or null when it is not
// protected. The two allowances are the only settings.
export function normalizeProtection(source) {
	if (!source || typeof source !== "object") return null;
	return { formats: source.formats === true, calculated: source.calculated === true };
}

// protectionRefusal says why a change of `kind` is refused on a sheet with
// `protection`, or "" when it is allowed.
export function protectionRefusal(protection, kind, sheetName = "This worksheet") {
	if (!protection) return "";
	if (kind === "format" && protection.formats) return "";
	if (kind === "calculated" && protection.calculated) return "";
	const what = { content: "its cells", note: "its notes", validation: "its data validation", format: "its formatting", calculated: "its calculated columns" }[kind] || "it";
	return `${sheetName} is protected, so ${what} can't be changed. Right-click its tab and choose Unprotect sheet to make changes.`;
}

// worksheetLockLabel is the protected tab's accessible description.
export function worksheetLockLabel(protection) {
	if (!protection) return "";
	const allowed = [protection.formats ? "formatting" : "", protection.calculated ? "calculated columns" : ""].filter(Boolean);
	return allowed.length ? `Protected; ${allowed.join(" and ")} allowed` : "Protected";
}
