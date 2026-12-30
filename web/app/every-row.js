// ALLROWS(…): inside it, whole columns of a table are every row of that table,
// whatever search, filters or unique rows its worksheet shows. Snowflake
// answers through a query session of its own for that worksheet, so what was
// typed over the table's cells is not in it. Ranges and single cells are the
// rows the worksheet shows, as everywhere.
import { indexToLetters, lettersToIndex } from "./formula-columns.js";
import { findWorksheet } from "./sheet-references.js";
import { otherSheetConditional, otherSheetLookup, tableWorksheet } from "./sheet-totals.js";
import { state } from "./state.js";

const lettersOf = (reference) => String(reference).replace(/[$\d]/g, "").toUpperCase();

// everyRowResolvers are a formula's resolvers as they are inside ALLROWS. `own`
// is the id of the worksheet the formula is on, and `read` is told of each
// worksheet and columns read this way.
export function everyRowResolvers(resolvers, own, read = () => {}) {
	const tableId = (id) => (tableWorksheet(state.worksheets, id) ? id : "");
	const named = (name) => tableId(findWorksheet(state.worksheets, name)?.id);
	const asked = (sheet, columns, answer) => {
		read(sheet, columns);
		return answer();
	};
	const whole = (name, start, end) => {
		const sheet = named(name);
		return sheet && { wholeColumns: { start: lettersOf(start), end: lettersOf(end) }, sheet };
	};
	return {
		...resolvers,
		everyRow: (set) => set,
		conditional: (question) => {
			const sheet = tableId(question.sheet || own);
			if (!sheet) return resolvers.conditional(question);
			return asked(sheet, [...question.conditions.map((condition) => condition.column), question.sum, ...(question.want?.times || [])], () => otherSheetConditional({ ...question, sheet, everyRow: true }));
		},
		lookup: (question) => {
			const sheet = tableId(question.sheet || own);
			if (!sheet) return resolvers.lookup(question);
			return asked(sheet, [question.column, ...question.returns], () => otherSheetLookup({ ...question, sheet, everyRow: true }));
		},
		columns: (start, end, want = null) => {
			const sheet = tableId(own);
			if (!sheet) return resolvers.columns(start, end, want);
			const [first, last] = [start, end].map(lettersOf).sort((left, right) => lettersToIndex(left) - lettersToIndex(right));
			const columns = Array.from({ length: lettersToIndex(last) - lettersToIndex(first) + 1 }, (_, index) => indexToLetters(lettersToIndex(first) + index));
			return asked(sheet, columns, () => ({ totals: otherSheetConditional({ sheet, conditions: [], sum: first, through: last, want, everyRow: true }) }));
		},
		sheetColumns: (name, start, end, want) => whole(name, start, end) || resolvers.sheetColumns(name, start, end, want),
		sheetLookup: (name, start, end) => whole(name, start, end) || (resolvers.sheetLookup || resolvers.sheetRange)(name, start, end),
	};
}
