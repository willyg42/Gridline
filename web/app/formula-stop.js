// Stopping the questions formulas have in Snowflake. Cancel, or Escape in the
// grid, gives up the ones on their way, and the formulas of the workbook as
// they are then ask nothing more by themselves: they show #STOPPED! until the
// person goes on. A formula typed in after that asks as usual, and typing a
// stopped one in again lets that one go on.
import { sheetError } from "./sheet-errors.js";

// What asks: { count(), stop() }, one for each kind of question.
const sources = [];
export const registerFormulaQuestions = (source) => sources.push(source);

// changed is called when a question starts or ends; page-loading.js sets it to
// show the status with its Cancel.
export const formulaStopHooks = { changed: null };
export const formulaQuestionsChanged = () => formulaStopHooks.changed?.();
export const formulaQuestions = () => sources.reduce((total, source) => total + source.count(), 0);

// The text of each formula that is stopped, or null when none is.
let stopped = null;
let workingOut = "";

// stopFormulaQuestions gives up what is on its way and holds these formulas.
export function stopFormulaQuestions(expressions) {
	stopped = new Set([...(stopped || []), ...expressions]);
	for (const source of sources) source.stop();
}

export const formulasStopped = () => stopped !== null;

// letFormulasGoOn lets every formula ask again; whether any was stopped.
export function letFormulasGoOn() {
	const had = stopped !== null;
	stopped = null;
	return had;
}

// letFormulaGoOn is the same for one, typed in again.
export function letFormulaGoOn(expression) {
	if (!stopped?.delete(expression)) return false;
	if (!stopped.size) stopped = null;
	return true;
}

// whileWorkingOut runs one formula, so that a question it comes to is known to
// be its own. One it reads may be another's, which holds or asks for itself.
export function whileWorkingOut(expression, run) {
	const outer = workingOut;
	workingOut = expression;
	try {
		return run();
	} finally {
		workingOut = outer;
	}
}

// mayNotAsk says whether the formula being worked out was stopped.
export const mayNotAsk = () => stopped !== null && stopped.has(workingOut);

export const stoppedError = () => sheetError("#STOPPED!", {
	summary: "was stopped before Snowflake answered.",
	detail: "It asks nothing more until you choose Go on beside the formula bar, which goes on with every stopped formula. To go on with this one alone, press F2 then Enter.",
});
