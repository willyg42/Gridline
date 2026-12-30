// The wording of ALLROWS in a formula: =ALLROWS(SUMIFS(…)) totals every row of
// the tables whose whole columns it reads, whatever their filters.

// closingAt is where the bracket opened at `open` closes, or -1; brackets in
// quoted text and quoted sheet names are not brackets.
export function closingAt(text, open) {
	let depth = 0;
	let quote = "";
	for (let index = open; index < text.length; index += 1) {
		const character = text[index];
		if (quote) {
			if (character === quote) quote = "";
		} else if (character === '"' || character === "'") quote = character;
		else if (character === "(") depth += 1;
		else if (character === ")" && (depth -= 1) === 0) return index;
	}
	return -1;
}

const start = /^=\s*ALLROWS\s*\(/i;

// coversEveryRow says whether the whole formula is inside one ALLROWS.
export function coversEveryRow(expression) {
	const text = String(expression || "").trimEnd();
	const opened = start.exec(text);
	return Boolean(opened) && closingAt(text, opened[0].length - 1) === text.length - 1;
}

export const withEveryRow = (expression) => (coversEveryRow(expression) ? expression : `=ALLROWS(${String(expression).replace(/^=\s*/, "").trimEnd()})`);

export function withoutEveryRow(expression) {
	if (!coversEveryRow(expression)) return expression;
	const text = expression.trimEnd();
	return `=${text.slice(start.exec(text)[0].length, -1).trim()}`;
}
