// Plain-language explanations for the error values a formula can show: a short
// summary for the formula bar when the cell is selected, and the full text for
// the cell's tooltip, so a bare "#REF!" is never a dead end.
import { textFormatSupported } from "./globals.js";
import { splitAloneProblem, textFormatProblem } from "./formula-assistant-model.js";

// Every error a cell formula can produce, with what it means and what to do.
const explanations = {
	"#REF!": {
		summary: "points at a cell that is not loaded.",
		detail: "Row numbers count across the whole result, not the page you see, and a formula reads the rows of its own sheet held in the grid. Cells of another worksheet, such as 'Orders'!E5, are read from any sheet. A long range is totalled in Snowflake, once the table is sorted, searched or filtered so that its rows have a fixed order.",
		action: "Use Go to (Ctrl+G) to load the rows it refers to.",
	},
	"#NAME?": {
		summary: "uses a function or column name that is not recognised.",
		detail: "Check the spelling; the formula assistant lists the functions as you type.",
	},
	"#DIV/0!": {
		summary: "divides by zero or by an empty cell.",
		detail: "Check the cell the formula divides by, or wrap the division in IF to skip zero.",
	},
	"#VALUE!": {
		summary: "was given a value of the wrong kind.",
		detail: "For example text where a number is needed, or a date that is not written year-month-day.",
	},
	"#CYCLE!": {
		summary: "is in a circular reference, or reads a cell that is.",
		detail: "A circular reference is a formula that depends on its own result, directly or through other cells (C5 holding =SUM(C:C)). Point that formula at different cells, and the cells that read it come back.",
	},
	"#NUM!": {
		summary: "was given a number it cannot use.",
		detail: "For example a choice that is not one of the listed options, or an end date before the start date.",
	},
	"#LOOKUP!": {
		summary: "did not find the value it looked up.",
		detail: "No row in the range matches. Check the value and the range, or that the rows holding it are loaded.",
	},
	"#N/A": {
		summary: "did not find the value it looked up.",
		detail: "XLOOKUP, VLOOKUP and MATCH found no matching row. With whole columns such as A:A they search every row in the filters and search on screen; with a range, only its cells. XLOOKUP's fourth argument gives a value to show instead. A reference to a pivot on another sheet is #N/A until that pivot has been drawn since the workbook opened: open its sheet once.",
	},
	"#BUSY!": {
		summary: "is being worked out in Snowflake.",
		detail: "A whole-column reference such as F:F covers every row of the table, so Snowflake adds it up. The cell fills in when it answers.",
	},
	"#BLOCKED!": {
		summary: "needs to read the whole table, which was not agreed to.",
		detail: "A whole-column reference such as F:F covers every row, and on a table this large Snowflake reads them all, which uses warehouse credits. A filter or search narrows it.",
		action: "To read it, press F2 then Enter, and choose Continue.",
	},
	"#STOPPED!": {
		summary: "was stopped before Snowflake answered.",
		detail: "It asks nothing more until you choose Go on.",
	},
	"#SPILL!": {
		summary: "cannot list its rows: a cell it needs is not empty.",
		detail: "A list formula fills the cells below and to the right of its own. Clear them, or move the formula.",
	},
	"#CALC!": {
		summary: "found no rows to list.",
		detail: "FILTER's third argument gives a value to show instead.",
	},
	"#FORMULA!": {
		summary: "could not be read.",
		detail: "A function may have the wrong number of arguments, or a bracket or operator is out of place. Edit the cell to see where.",
	},
};

export const errorCodes = Object.keys(explanations);

// formulaProblem is what a #VALUE! comes from when the formula itself shows
// it: a TEXT format that is not one, or a TEXTSPLIT with nothing around it to
// pick a part. "" otherwise.
export function formulaProblem(value, expression) {
	if (value !== "#VALUE!" || !expression) return "";
	const problem = splitAloneProblem(expression) || textFormatProblem(expression, textFormatSupported);
	return problem && `${problem}.`;
}

// errorExplanation returns { code, summary, full, action? } for a cell showing value, or
// null when value is not an error. loaded is the first and last row number
// held in the grid.
// reason, when given, is why a #REF! has no column to read (hiddenColumnReason),
// or what in the formula itself makes it #VALUE! (formulaProblem). For any
// error it may be { summary, detail, action? }, which says it all (sheet-errors.js).
export function errorExplanation(value, loaded, reason = "") {
	if (typeof value !== "string" || !value.startsWith("#")) return null;
	const code = errorCodes.find((candidate) => value.startsWith(candidate));
	if (!code) return null;
	if (reason?.summary) return { code, summary: `This formula ${reason.summary}`, full: `${code}: this formula ${reason.summary}${reason.detail ? ` ${reason.detail}` : ""}${reason.action ? ` ${reason.action}` : ""}`, ...(reason.action ? { action: reason.action } : {}) };
	if (code === "#VALUE!" && reason) return { code, summary: reason, full: `#VALUE!: ${reason}` };
	if (code === "#REF!" && reason) return { code, summary: `This formula ${reason}`, full: `#REF!: this formula ${reason} Show the column again and the formula comes back as it was.` };
	const { summary, detail, action } = explanations[code];
	const range = code === "#REF!" && loaded?.first ? ` The loaded rows are ${loaded.first.toLocaleString("en-US")}–${loaded.last.toLocaleString("en-US")}.` : "";
	const full = `${code}: this formula ${summary} ${detail}${range}${action ? ` ${action}` : ""}`;
	return { code, summary: `This formula ${summary}`, full, ...(action ? { action } : {}) };
}

// errorHint returns the tooltip for a cell showing value, or "" when value is
// not an error.
export function errorHint(value, loaded, reason = "") {
	return errorExplanation(value, loaded, reason)?.full || "";
}
