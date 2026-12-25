// A calculated column is worked out in Snowflake from Snowflake's values, so a
// value typed over one of its inputs in a row does not reach it. These say so
// on the row's calculated cell, rather than leave it to look wrong.
import { columnReferences } from "./reference-colours.js";

const inputsCache = new Map();
const maximumCached = 200;

// calculatedInputs is the indexes of the visible columns a calculated
// column's formula reads, worked out once per formula and column order.
export function calculatedInputs(expression, columns) {
	const key = `${expression}\u0000${columns.map((column) => column.key).join("\u0001")}`;
	if (inputsCache.has(key)) return inputsCache.get(key);
	const indexes = [...new Set(columnReferences(expression, columns).map((reference) => reference.columns.first).filter((index) => index >= 0 && !columns[index]?.calculated))];
	if (inputsCache.size >= maximumCached) inputsCache.delete(inputsCache.keys().next().value);
	inputsCache.set(key, indexes);
	return indexes;
}

// typedInputLabels names the inputs of a calculated cell that have a typed
// value in its row: typed(columnIndex) says whether that row's cell has one.
export function typedInputLabels(column, columns, typed) {
	if (!column?.calculated || !column.expression) return [];
	return calculatedInputs(column.expression, columns).filter((index) => typed(index)).map((index) => columns[index].label || columns[index].key);
}

// typedInputNote is the calculated cell's tooltip line for those inputs.
export function typedInputNote(labels) {
	if (!labels.length) return "";
	const names = labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
	return `Worked out in Snowflake from Snowflake's ${names}; the value typed in this row is not used`;
}
