// The status for formulas being worked out in Snowflake, with its Cancel, and
// what comes after: the stopped cells say so, and Go on asks again.
import { state } from "./state.js";
import { actions } from "./actions.js";
import { connectedTableForWorksheet } from "./globals.js";
import { formulaQuestions, formulaStopHooks, letFormulasGoOn, stopFormulaQuestions } from "./formula-stop.js";
import { setFormulaWork } from "./page-loading.js";
import { showToast } from "./toast.js";

// Answers come in batches, with a moment between one and the next: the status
// stays for it, and its seconds count on.
const betweenMs = 400;
let ending = null;

function followWork() {
	if (formulaQuestions()) {
		clearTimeout(ending);
		ending = null;
		setFormulaWork({ message: "Working out formulas in Snowflake…", cancel: stopFormulas });
	} else if (!ending) {
		ending = setTimeout(() => { ending = null; if (!formulaQuestions()) setFormulaWork(null); }, betweenMs);
		ending?.unref?.();
	}
}

formulaStopHooks.changed = followWork;

// workbookFormulas are the texts of every formula in the workbook now.
function workbookFormulas() {
	const stores = [state.formulas, ...(state.worksheets || []).map((worksheet) => {
		const table = connectedTableForWorksheet(worksheet);
		return table?.runtime?.formulas || table?.formulas;
	})];
	return stores.flatMap((store) => Object.values(store || {}).map((formula) => (typeof formula === "string" ? formula : formula?.expression || "")));
}

function drawAgain() {
	state.formulaValueCache?.clear();
	actions.renderVirtualRows?.(true);
}

export function stopFormulas() {
	stopFormulaQuestions(workbookFormulas());
	clearTimeout(ending);
	ending = null;
	setFormulaWork(null);
	drawAgain();
	showToast("Formulas stopped. The cells without an answer show #STOPPED!", { label: "Go on", run: goOnWithFormulas });
}

// goOnWithFormulas asks again for every formula that was stopped.
export function goOnWithFormulas() {
	if (letFormulasGoOn()) drawAgain();
}
