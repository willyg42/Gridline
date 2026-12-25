// The rules for calculated columns: validating a draft against the other
// columns, and what must be cleaned up when one is deleted. Pure functions; the
// dialog that uses them lives in calculated-columns.js. The formula engine is
// passed in so these can be tested without the page.

// buildCalculatedColumn validates a draft and returns the column to save, with
// the compiled expression and the source columns it depends on. It throws an
// error with a message for the user if the draft cannot be saved.
//   draft:   { id, name, expression, type }
//   context: { sourceColumns, calculatedColumns } - the columns the draft can refer to
//   engine:  { createCalculatedColumn, compileCalculatedExpression, calculatedColumnMetadata }
export function buildCalculatedColumn(draft, { sourceColumns, calculatedColumns }, engine) {
	const candidate = engine.createCalculatedColumn(draft);
	const others = calculatedColumns.filter((column) => column.id !== draft.id);
	if (others.some((column) => column.name.toLocaleLowerCase() === candidate.name.toLocaleLowerCase())) {
		throw new Error(`A calculated column named “${candidate.name}” already exists`);
	}
	const formulaColumns = [...sourceColumns, ...others.map(engine.calculatedColumnMetadata), engine.calculatedColumnMetadata(candidate)];
	const compiled = engine.compileCalculatedExpression(candidate.expression, formulaColumns);
	const dependencies = [...new Set(Object.values(compiled.references).map((binding) => binding.columnKey))];
	if (dependencies.includes(candidate.key)) throw new Error("A calculated column cannot reference itself");
	return { ...candidate, dependencies, compiledExpression: compiled.transformed, references: compiled.references };
}

// columnLayoutWithout is the layout with every trace of one column removed.
export function columnLayoutWithout(layout, key) {
	const widths = { ...layout.widths };
	delete widths[key];
	return {
		order: layout.order.filter((item) => item !== key),
		hidden: layout.hidden.filter((item) => item !== key),
		pinned: layout.pinned.filter((item) => item !== key),
		widths,
	};
}

// overlayKeysOfColumn lists the keys of a cell overlay (values, formulas, or
// formats) that belong to one column. Overlay keys are "row<US>column".
export function overlayKeysOfColumn(overlay, columnKey) {
	return Object.keys(overlay).filter((key) => key.endsWith(`\u001f${columnKey}`));
}

// calculatedColumnTexts are the dialog's wording for adding or editing a column.
export function calculatedColumnTexts(editing) {
	return {
		title: editing ? "Edit calculated column" : "Add calculated column",
		hint: editing ? "Changes apply to the full calculated column in Snowflake." : "Supported formulas run in Snowflake across the full dataset.",
	};
}

// The functions whose answer is a count or a position, a plain number whatever
// the columns they read.
const countingFormula = /^=\s*(COUNT|COUNTA|COUNTBLANK|COUNTIF|COUNTIFS|ROWS|COLUMNS|LEN|ROW|COLUMN|RANK|MATCH|DAYS|NETWORKDAYS|YEAR|MONTH|DAY|WEEKDAY|WEEKNUM|ISOWEEKNUM|DATEDIF)\s*\(/i;

// inheritedCalculatedType is "currency" or "percent" when a formula's first
// [column] is one and the formula does not count, as a spreadsheet formula
// takes the format of the first cell it refers to: [Net sales]/[Transactions]
// is money. Otherwise "".
export function inheritedCalculatedType(expression, columns) {
	const source = String(expression || "");
	if (countingFormula.test(source)) return "";
	const match = /\[([^\]]+)\]/.exec(source.replace(/"[^"]*"/g, (text) => " ".repeat(text.length)));
	if (!match) return "";
	const wanted = match[1].trim().toLowerCase();
	const column = (columns || []).find((item) => String(item.label || "").toLowerCase() === wanted) || (columns || []).find((item) => String(item.key || "").toLowerCase() === wanted);
	return ["currency", "percent"].includes(column?.type) ? column.type : "";
}

// guessedCalculatedType is the type a new column's results suggest, as a cell on
// General shows what its formula returns: Text when every result is text, Date
// when every result is a date, otherwise Number, or the currency or percent
// format `inherited` from the formula's first column. Blanks and errors are
// skipped; with nothing to go by it stays Number.
export function guessedCalculatedType(values, inherited = "") {
	const seen = (values || []).filter((value) => value !== null && value !== undefined && value !== "" && !(typeof value === "string" && value.startsWith("#")));
	if (!seen.length) return inherited || "number";
	const isDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
	if (seen.every(isDate)) return "date";
	if (seen.every((value) => typeof value === "string" && !isDate(value) && !Number.isFinite(Number(value)))) return "text";
	// A test such as [Net sales] > 1000 answers TRUE or FALSE, not money.
	if (seen.every((value) => typeof value === "boolean")) return "number";
	return inherited || "number";
}
