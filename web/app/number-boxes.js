// The page's number boxes (input type="number"), wherever they are: going
// into one selects what it holds, so typing replaces a prefilled 0 as in any
// dialog of a spreadsheet, and one left with something it cannot take says so
// beside it instead of quietly counting as empty or 0.

const isNumberBox = (target) => target?.tagName === "INPUT" && target.type === "number";

// numberBoxProblem is what is wrong with what a number box holds, or "". A
// browser gives the text of a box that is not a number as empty, so it is its
// validity that tells "0-2" from nothing.
export function numberBoxProblem(input) {
	const { validity, min = "", max = "" } = input || {};
	if (!validity) return "";
	if (validity.badInput) return `Not a number. Type one such as ${min !== "" && Number(min) >= 0 ? "25" : "-2 or 25"}.`;
	if (validity.rangeUnderflow || validity.rangeOverflow) {
		if (min !== "" && max !== "") return `Type a number from ${Number(min).toLocaleString("en-US")} to ${Number(max).toLocaleString("en-US")}.`;
		return min !== "" ? `Type ${Number(min).toLocaleString("en-US")} or more.` : `Type ${Number(max).toLocaleString("en-US")} or less.`;
	}
	return validity.stepMismatch ? "Type a whole number." : "";
}

// firstBadNumber is the first shown number box under `root` that holds
// something it cannot take, for a button that uses them to stop at.
export function firstBadNumber(root) {
	return [...(root?.querySelectorAll?.('input[type="number"]') || [])].find((input) => !input.disabled && input.getClientRects().length && numberBoxProblem(input)) || null;
}

let made = 0;

// showProblem writes the message after the box, or takes it away. The
// stylesheet hides it once the box is valid again, also when the page itself
// puts a number in it.
function showProblem(input, problem) {
	let note = input.nextElementSibling?.classList?.contains("number-box-error") ? input.nextElementSibling : null;
	if (!problem) {
		note?.remove();
		if (note) input.removeAttribute("aria-invalid");
		return;
	}
	if (!note) {
		note = document.createElement("small");
		note.className = "number-box-error";
		note.id = `numberBoxError${++made}`;
		note.setAttribute("role", "alert");
		input.after(note);
		input.setAttribute("aria-errormessage", note.id);
	}
	input.setAttribute("aria-invalid", "true");
	note.textContent = problem;
}

export function registerNumberBoxes(root = document) {
	// A click puts the caret where it lands after the box has the keyboard, so
	// the click that brought it there selects again.
	let clickedInto = null;
	root.addEventListener("pointerdown", (event) => {
		clickedInto = isNumberBox(event.target) && document.activeElement !== event.target ? event.target : null;
	}, true);
	root.addEventListener("focusin", (event) => { if (isNumberBox(event.target)) event.target.select(); });
	root.addEventListener("click", (event) => {
		if (clickedInto && event.target === clickedInto) clickedInto.select();
		clickedInto = null;
	}, true);
	root.addEventListener("input", (event) => {
		if (isNumberBox(event.target) && !numberBoxProblem(event.target)) showProblem(event.target, "");
	}, true);
	// Before the box's own handler, which would read it as empty and write
	// back what it falls back to.
	root.addEventListener("change", (event) => {
		if (!isNumberBox(event.target)) return;
		const problem = numberBoxProblem(event.target);
		showProblem(event.target, problem);
		if (problem) event.stopImmediatePropagation();
	}, true);
}
