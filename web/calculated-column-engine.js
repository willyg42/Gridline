(function initializeCalculatedColumnEngine(root, factory) {
	const formulaEngine = typeof module === "object" && module.exports ? require("./formula-engine.js") : root.GridlineFormula;
	const api = factory(formulaEngine);
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlineCalculatedColumns = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function calculatedColumnFactory(formulaEngine) {
	"use strict";

	const calculatedTypes = new Set(["number", "currency", "percent", "text", "date"]);

	function columnReference(index) {
		let value = index + 1;
		let label = "";
		while (value > 0) {
			value -= 1;
			label = String.fromCharCode(65 + value % 26) + label;
			value = Math.floor(value / 26);
		}
		return `${label}1`;
	}

	function columnLookup(columns) {
		const lookup = new Map();
		for (const column of columns) {
			for (const candidate of [column.key, column.label]) {
				const normalized = String(candidate || "").trim().toLocaleLowerCase();
				if (!normalized || lookup.has(normalized)) continue;
				lookup.set(normalized, column);
			}
		}
		return lookup;
	}

	// Whole-column functions (RANK([Pay]), [Pay] / SUM([Pay]), WITHIN(…)) read a
	// column of the whole table, which only the warehouse holds: the browser
	// shows the values it returns and checks the formula when it is saved.
	const wholeColumnCall = /\b(?:RANK(?:\.EQ)?|PERCENTRANK(?:\.INC)?|PERCENTILE(?:\.INC)?|QUARTILE(?:\.INC)?|NTILE|MEDIAN|SUMIF|COUNTIF|AVERAGEIF|SUM|AVERAGE|COUNT|WITHIN)\s*\(/i;

	function usesWholeColumns(transformed) {
		return wholeColumnCall.test(String(transformed || "").replace(/"(?:[^"]|"")*"/g, '""'));
	}

	// RANK([Pay], [Department]) reads as "rank pay by department", but a
	// spreadsheet's second argument is the range ranked in: the same column.
	// The warehouse refuses it, so the live check says so, with the formula
	// that ranks within each group.
	const rankWithAnotherColumn = /\b(RANK(?:\.EQ)?|PERCENTRANK(?:\.INC)?)\s*\(\s*\[([^\]]+)\]\s*,\s*\[([^\]]+)\]/gi;

	function checkRankArguments(source, lookup) {
		const text = source.replace(/"(?:[^"]|"")*"/g, '""');
		for (const match of text.matchAll(rankWithAnotherColumn)) {
			const [, call, ranked, range] = match;
			const first = lookup.get(ranked.trim().toLocaleLowerCase());
			const second = lookup.get(range.trim().toLocaleLowerCase());
			if (!first || !second || first.key === second.key) continue;
			const name = call.toUpperCase().replace(/\..*$/, "");
			throw new Error(`${name} ranks a column among its own values. To rank within each ${second.label || range.trim()}, use WITHIN(${name}([${ranked.trim()}]), [${range.trim()}])`);
		}
	}

	function compileCalculatedExpression(expression, columns) {
		const source = String(expression || "").trim();
		if (!source.startsWith("=")) throw new Error("Calculated-column formulas must start with =");
		const lookup = columnLookup(columns);
		checkRankArguments(source, lookup);
		const references = {};
		const referenceByKey = new Map();
		let transformed = "";
		let index = 0;
		while (index < source.length) {
			if (source[index] === '"') {
				const start = index;
				index += 1;
				while (index < source.length) {
					if (source[index] !== '"') { index += 1; continue; }
					if (source[index + 1] === '"') { index += 2; continue; }
					index += 1;
					break;
				}
				transformed += source.slice(start, index);
				continue;
			}
			if (source[index] !== "[") {
				transformed += source[index];
				index += 1;
				continue;
			}
			const end = source.indexOf("]", index + 1);
			if (end < 0) throw new Error("Unclosed column reference");
			const name = source.slice(index + 1, end).trim();
			const column = lookup.get(name.toLocaleLowerCase());
			if (!column) throw new Error(`Unknown column [${name}]`);
			let reference = referenceByKey.get(column.key);
			if (!reference) {
				reference = columnReference(referenceByKey.size);
				referenceByKey.set(column.key, reference);
				references[reference] = { columnKey: column.key, type: column.type };
			}
			transformed += reference;
			index = end + 1;
		}
		if (usesWholeColumns(transformed)) return { expression: source, transformed, references, whole: true };
		const sample = {};
		for (const [reference, binding] of Object.entries(references)) {
			sample[reference] = binding.type === "date" ? "2026-01-01" : ["text", "status"].includes(binding.type) ? "sample" : 1;
		}
		const validation = formulaEngine.evaluateFormulaExpression(transformed, {
			reference: (reference) => sample[reference],
			range: () => [],
			// A blank sheet's range, read only inside XLOOKUP.
			sheetRange: () => [""],
		});
		if (["#FORMULA!", "#NAME?", "#REF!"].includes(validation)) throw new Error(`Invalid calculated-column formula (${validation})`);
		return { expression: source, transformed, references };
	}

	// resolveSheetRange, when given, reads a blank sheet's range (sheet, start, end).
	function evaluateCalculatedExpression(compiled, resolveColumn, resolveSheetRange) {
		// A row read before the warehouse worked the column out has no value yet.
		if (compiled.whole || usesWholeColumns(compiled.transformed)) return "#N/A";
		return formulaEngine.evaluateFormulaExpression(compiled.transformed, {
			reference: (reference) => {
				const binding = compiled.references[reference];
				if (!binding) throw new Error("#REF!");
				return resolveColumn(binding.columnKey);
			},
			range: () => { throw new Error("#REF!"); },
			...(resolveSheetRange ? { sheetRange: resolveSheetRange } : {}),
		});
	}

	// The functions whose answer is always text, digits or not: "03" stays "03".
	const textFunctions = new Set(["TEXT", "LEFT", "RIGHT", "MID", "CONCAT", "TEXTJOIN", "UPPER", "LOWER", "PROPER", "TRIM", "SUBSTITUTE", "TEXTBEFORE", "TEXTAFTER", "TEXTSPLIT", "REGEXEXTRACT", "REGEXREPLACE"]);
	// Which arguments of a function that picks one of several values can be its answer.
	const pickedArguments = {
		IF: (args) => args.slice(1),
		IFERROR: (args) => args,
		COALESCE: (args) => args,
		CHOOSE: (args) => args.slice(1),
		IFS: (args) => args.filter((_, index) => index % 2 === 1),
		SWITCH: (args) => args.filter((_, index) => index > 1 && index % 2 === 0 || index === args.length - 1),
		INDEX: (args) => args.slice(0, 1),
	};

	// returnsText says whether a compiled formula's answer is text whatever the
	// row, as TEXT, RIGHT or & give, read from the formula: the values of a text
	// made of digits do not tell. An empty text beside other answers is a blank,
	// not text, and what cannot be told counts as not text.
	function returnsText(compiled) {
		const isPunctuation = (token, value) => token?.type === "punctuation" && token.value === value;
		const isEmptyText = (tokens) => tokens.length === 1 && tokens[0].type === "string" && tokens[0].value === "";
		// argumentsOf splits the tokens of a call, from after its bracket, at its own commas.
		const argumentsOf = (tokens) => {
			const args = [[]];
			let depth = 0;
			for (const token of tokens) {
				if (isPunctuation(token, "(")) depth += 1;
				else if (isPunctuation(token, ")")) depth -= 1;
				if (depth === 0 && isPunctuation(token, ",")) args.push([]);
				else args.at(-1).push(token);
			}
			return args;
		};
		const isText = (tokens, names) => {
			let depth = 0;
			const operators = new Set();
			tokens.forEach((token) => {
				if (isPunctuation(token, "(")) depth += 1;
				else if (isPunctuation(token, ")")) depth -= 1;
				else if (depth === 0 && token.type === "operator") operators.add(token.value);
			});
			// A comparison is worked out last, and & after the arithmetic.
			if (["=", "<>", "<", "<=", ">", ">="].some((operator) => operators.has(operator))) return false;
			if (operators.has("&")) return true;
			if (operators.size || !tokens.length) return false;
			const [first] = tokens;
			if (isPunctuation(first, "(")) return isText(tokens.slice(1, -1), names);
			if (first.type === "string") return true;
			if (first.type === "cell") return ["text", "status"].includes(compiled.references[first.value]?.type);
			if (first.type !== "identifier") return false;
			const typed = first.value.toUpperCase();
			if (tokens.length === 1) return names.get(typed) === true;
			const name = formulaEngine.functionAliases[typed] || typed;
			if (textFunctions.has(name)) return true;
			const args = argumentsOf(tokens.slice(2, -1));
			if (name === "LET") {
				const known = new Map(names);
				for (let index = 0; index + 1 < args.length; index += 2) known.set(String(args[index][0]?.value).toUpperCase(), isText(args[index + 1], known));
				return isText(args.at(-1), known);
			}
			const picked = (Object.hasOwn(pickedArguments, name) ? pickedArguments[name](args) : []).filter((argument) => !isEmptyText(argument));
			return picked.length > 0 && picked.every((argument) => isText(argument, names));
		};
		try {
			return isText(formulaEngine.tokenizeFormula(compiled.transformed.replace(/^\s*=/, "")), new Map());
		} catch {
			return false;
		}
	}

	function createCalculatedColumn({ id, name, expression, type }) {
		const stableID = String(id || "").trim();
		if (!stableID) throw new Error("Calculated columns require a stable ID");
		const label = String(name || "").trim();
		if (!label) throw new Error("Calculated columns require a name");
		return {
			id: stableID,
			key: `__calculated__${stableID}`,
			name: label,
			expression: String(expression || "").trim(),
			type: calculatedTypes.has(type) ? type : "number",
			width: 160,
		};
	}

	function calculatedColumnMetadata(column) {
		return {
			key: column.key,
			label: column.name,
			type: calculatedTypes.has(column.type) ? column.type : "number",
			width: Number(column.width) || 160,
			sortable: false,
			calculated: true,
			calculatedColumnId: column.id,
			expression: column.expression,
		};
	}

	return { calculatedColumnMetadata, compileCalculatedExpression, createCalculatedColumn, evaluateCalculatedExpression, returnsText };
});
