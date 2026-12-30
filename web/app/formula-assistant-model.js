// The small decisions behind the formula assistant (the suggestion list shown
// under a formula input). Pure functions; the rendering lives in
// formula-assistant.js and the formula parsing in formula-authoring.js.

// activeFunctionName is the function whose argument list the caret is in, in
// upper case: the innermost call left open in the text before the caret.
export function activeFunctionName(textBeforeCaret) {
	// The innermost call still open at the caret: a closed one, or a name or
	// bracket inside quotes, is not the one being written.
	const open = [];
	const text = String(textBeforeCaret || "");
	let quoted = false;
	for (let index = 0; index < text.length; index += 1) {
		const character = text[index];
		if (character === '"') quoted = !quoted;
		if (quoted) continue;
		if (character === "(") open.push(/([A-Za-z_][A-Za-z0-9_.]*)\s*$/.exec(text.slice(0, index))?.[1]?.toUpperCase());
		else if (character === ")") open.pop();
	}
	return open.at(-1);
}

// selectedSuggestionIndex keeps the highlighted suggestion in range, or -1 when
// there are none. When suggestions reappear after an empty render (index -1),
// the first one is highlighted.
export function selectedSuggestionIndex(requested, count) {
	return count ? Math.max(0, Math.min(requested, count - 1)) : -1;
}

// movedSuggestionIndex is the highlighted suggestion after an arrow key,
// wrapping at both ends.
export function movedSuggestionIndex(current, key, count) {
	return (current + (key === "ArrowDown" ? 1 : -1) + count) % count;
}

// shouldShowAssistant: only a formula (starting with =) that has focus gets suggestions.
export function shouldShowAssistant(value, focused) {
	return String(value).startsWith("=") && focused;
}

// coversPointing: on a sheet other than the formula's own the list and help
// would lie over the cells being clicked, so they stay away until a name is
// being typed again.
export function coversPointing(textBeforeCaret, held, activeWorksheetId) {
	if (!held || held.sheetId === activeWorksheetId) return false;
	return !/(?:^|[=(,+\-*/^&<>\s])[A-Za-z_][A-Za-z_.]*$/.test(String(textBeforeCaret || ""));
}

// calculatedFormulaHint is the line under the calculated column's formula: the
// diagnostic until the formula is ready, then the result of compiling it.
// compile throws with a message when the formula cannot be used.
export function calculatedFormulaHint(diagnostic, compile) {
	if (diagnostic.state !== "ready") return { valid: false, error: diagnostic.state === "error", message: diagnostic.message };
	try {
		compile();
		return { valid: true, error: false, message: "Valid full-dataset formula · structured references will execute in Snowflake." };
	} catch (error) {
		return { valid: false, error: true, message: error.message };
	}
}

// wholeTableNote says what a formula with whole-column functions covers on a
// sheet that shows only some rows: every row of the table, as the server works
// them out before the search and filters. "" when nothing is left out.
export function wholeTableNote(expression, { search = "", filters = [] } = {}) {
	if (!search && !filters?.length) return "";
	const within = /\bWITHIN\s*\(/i.test(String(expression || "").replace(/"(?:[^"]|"")*"|\[[^\]]*\]/g, ""));
	const by = search && filters?.length ? "search and filters keep" : search ? "search keeps" : "filters keep";
	return `${within ? "WITHIN covers every row of each group in the whole table" : "This covers every row of the table"}, not only the rows this sheet's ${by}.`;
}

// suggestionsAnnouncement is what a screen reader hears when the suggestion
// list opens or changes length: nothing while it stays the same, so typing
// through a list is not read out on every key.
export function suggestionsAnnouncement(before, now) {
	if (!now || now === before) return "";
	return `${now} ${now === 1 ? "suggestion" : "suggestions"}: Up and Down choose, Tab inserts, Escape closes`;
}

// splitAloneProblem is what is wrong with a TEXTSPLIT that no INDEX picks a
// part of, in the words a calculated column is refused with, or "". `text` is
// the example's: a cell, or a column.
export function splitAloneProblem(expression, text = "A2") {
	const source = String(expression || "").replace(/"(?:[^"]|"")*"/g, (text) => " ".repeat(text.length));
	const alone = [...source.matchAll(/\bTEXTSPLIT\s*\(/gi)].some((match) => !/\bINDEX\s*\(\s*$/i.test(source.slice(0, match.index)));
	return alone ? `TEXTSPLIT gives several values, and a cell holds one: pick a part with INDEX, such as INDEX(TEXTSPLIT(${text}, "_"), 2)` : "";
}

// textFormatProblem is what is wrong with a TEXT format typed as text in a
// formula (TEXT([Date], "dd")), as Save would say, or "" when each is one
// TEXT takes (`supported`): so the line under the formula does not call it
// valid until Save refuses it. A format worked out from other values is
// checked when the column is saved.
export function textFormatProblem(expression, supported) {
	const source = String(expression || "");
	if (typeof supported !== "function") return "";
	const opening = /\bTEXT\s*\(/gi;
	for (let match = opening.exec(source); match; match = opening.exec(source)) {
		let depth = 0;
		let argument = 0;
		let second = "";
		for (let index = opening.lastIndex; index < source.length; index += 1) {
			const character = source[index];
			if (character === '"') {
				// A string, with "" for a quote inside it.
				let end = index + 1;
				while (end < source.length && !(source[end] === '"' && source[end + 1] !== '"')) end += source[end] === '"' ? 2 : 1;
				if (argument === 1 && depth === 0) second += source.slice(index, end + 1);
				index = end;
				continue;
			}
			if (character === "(") depth += 1;
			else if (character === ")" && depth-- === 0) break;
			else if (character === "," && depth === 0) {
				argument += 1;
				continue;
			}
			if (argument === 1) second += character;
		}
		const literal = /^\s*"((?:[^"]|"")*)"\s*$/.exec(second);
		if (literal && !supported(literal[1].replace(/""/g, '"'))) {
			return `TEXT does not support the format "${literal[1].replace(/""/g, '"')}"; use a number format such as 0, 00, 0.00, #,##0, #,##0.00 or 0.0%, with $ in front for dollars ($#,##0) or commas at the end for thousands, millions or billions ($#,##0.0,,), or a date made of d, dd, ddd, dddd, m, mm, mmm, mmmm, yy and yyyy with spaces, commas, dots, - or / between, such as mmm d, yyyy`;
		}
	}
	return "";
}
