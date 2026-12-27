// A calculated column that names a column by its letter alone (=E*G), or by
// its name without brackets (=Net sales*2), is "#NAME?" to the formula
// engine. This finds what was meant and writes the formula that works.
import { indexToLetters, lettersToIndex } from "./formula-columns.js";

const word = /^[A-Za-z_][A-Za-z0-9_]*/;

// skipped is the length of text, a [Column], a sheet's quoted name or a number
// at the start of `rest`, none of which is a bare name; 0 when there is none.
function skipped(rest) {
	const match = rest.match(/^"(?:[^"]|"")*"?/) || rest.match(/^\[[^\]]*\]?/) || rest.match(/^'(?:[^']|'')*'?/) || rest.match(/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/);
	return match ? match[0].length : 0;
}

// withColumnNames writes each bare column of a formula in brackets. `shown`
// are the columns on screen, for letters; `known` every column, for names. It
// gives { expression, changed, first, unknown }: the formula, whether anything
// was written anew, the first column that was, and the first word that is
// neither a column nor a function.
export function withColumnNames(expression, shown, known = shown) {
	const text = String(expression || "");
	const names = known.map((column) => String(column.label || column.key)).filter((name) => name && !/[[\]]/.test(name)).sort((left, right) => right.length - left.length);
	let output = "", index = 0, first = null, unknown = "";
	while (index < text.length) {
		const rest = text.slice(index);
		const skip = skipped(rest);
		if (skip) {
			output += rest.slice(0, skip);
			index += skip;
			continue;
		}
		const name = names.find((candidate) => rest.slice(0, candidate.length).toLowerCase() === candidate.toLowerCase() && !/^[A-Za-z0-9_(!]/.test(rest.slice(candidate.length)));
		if (name) {
			output += `[${name}]`;
			index += name.length;
			first ||= known.find((column) => String(column.label || column.key) === name);
			continue;
		}
		const found = rest.match(word)?.[0];
		if (!found) {
			output += text[index];
			index += 1;
			continue;
		}
		index += found.length;
		const after = text.slice(index);
		const column = /^[A-Za-z]{1,3}$/.test(found) ? shown[lettersToIndex(found)] : null;
		// A function, a sheet's name, a cell such as E1, and whole columns (E:E) stay.
		const other = /^\s*[(!]/.test(after) || /^\s*:/.test(after) || /[:!]\s*$/.test(output) || /^[A-Za-z]{1,3}\d+$/.test(found) || /^(?:true|false)$/i.test(found);
		if (other || !column) {
			if (!other && !unknown) unknown = found;
			output += found;
			continue;
		}
		output += `[${column.label || column.key}]`;
		first ||= column;
	}
	return { expression: output, changed: Boolean(first), first, unknown };
}

// bareColumnHint is what to say of a formula that failed as "#NAME?": how a
// column is written, with the formula put right when that works (`compiles`).
export function bareColumnHint(expression, shown, known, compiles) {
	const { expression: fixed, changed, first, unknown } = withColumnNames(expression, shown, known);
	const example = first || shown.find((column) => !/[[\]]/.test(column.label || "")) || known[0];
	const how = example ? `Write a column as [${example.label || example.key}]${shown.includes(example) ? ` or ${indexToLetters(shown.indexOf(example))}1` : ""}` : "Write a column's name in square brackets";
	if (unknown) return `"${unknown}" is not a function or a column here. ${how}.`;
	if (changed && compiles(fixed)) return `${how}. Try ${fixed}`;
	return `A name in this formula is not recognised. ${how}.`;
}
