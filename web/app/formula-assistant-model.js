// The small decisions behind the formula assistant (the suggestion list shown
// under a formula input). Pure functions; the rendering lives in
// formula-assistant.js and the formula parsing in formula-authoring.js.

// activeFunctionName is the function whose argument list the caret is in, in
// upper case: the last name followed by "(" in the text before the caret.
export function activeFunctionName(textBeforeCaret) {
	const matches = [...String(textBeforeCaret || "").matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)];
	return matches.at(-1)?.[1]?.toUpperCase();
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

// suggestionsAnnouncement is what a screen reader hears when the suggestion
// list opens or changes length: nothing while it stays the same, so typing
// through a list is not read out on every key.
export function suggestionsAnnouncement(before, now) {
	if (!now || now === before) return "";
	return `${now} ${now === 1 ? "suggestion" : "suggestions"}: Up and Down choose, Tab inserts, Escape closes`;
}
