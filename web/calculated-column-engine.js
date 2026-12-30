(function initializeCalculatedColumnEngine(root, factory) {
	const formulaEngine = typeof module === "object" && module.exports ? require("./formula-engine.js") : root.GridlineFormula;
	const checks = typeof module === "object" && module.exports ? require("./column-formula-checks.js") : root.GridlineColumnChecks;
	const api = factory(formulaEngine, checks);
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlineCalculatedColumns = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function calculatedColumnFactory(formulaEngine, checks) {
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
	const wholeColumnCall = /\b(?:RANK(?:\.EQ)?|PERCENTRANK(?:\.INC)?|PERCENTILE(?:\.INC)?|QUARTILE(?:\.INC)?|NTILE|MEDIAN|SUMIF|COUNTIFS|COUNTIF|AVERAGEIF|SUM|AVERAGE|COUNT|WITHIN)\s*\(/i;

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

	// The whole-column functions with the fewest and most arguments each takes,
	// as the warehouse takes them (internal/formula/whole.go).
	const wholeArguments = { RANK: [1, 3], PERCENTRANK: [1, 2], MEDIAN: [1, 1], PERCENTILE: [2, 2], QUARTILE: [2, 2], SUM: [1, 1], AVERAGE: [1, 1], COUNT: [1, 1], NTILE: [2, 2], SUMIF: [2, 3], COUNTIF: [2, 2], AVERAGEIF: [2, 3], COUNTIFS: [2, 10] };
	const checkedElsewhere = new Set([...Object.keys(wholeArguments), "WITHIN", "LET", "LOOKUP"]);
	const groupList = String.raw`(\[[^\]]+\](?:\s*,\s*\[[^\]]+\])*)`;
	// SUM([Pay] WITHIN [Region]) and SUM([Pay]) WITHIN [Region].
	const withinInside = new RegExp(String.raw`\b([A-Z]+(?:\.[A-Z]+)?)\s*\(((?:[^()\[\]]|\[[^\]]+\])+?)\s*,?\s*WITHIN\s*${groupList}\s*\)`, "i");
	const withinAfter = new RegExp(String.raw`\b([A-Z]+(?:\.[A-Z]+)?)\s*\(((?:[^()\[\]]|\[[^\]]+\])*)\)\s*WITHIN\s*${groupList}`, "i");

	// callsIn lists the calls in a formula, each with its name and the text of
	// its arguments. Brackets, commas and names in text or in a column's name
	// are not read.
	function callsIn(text) {
		const calls = [];
		const open = [];
		for (const token of text.matchAll(/"(?:[^"]|"")*"|\[[^\]]*\]|([A-Za-z_][\w.]*)\s*\(|[(),]/g)) {
			if (token[1]) {
				const typed = token[1].toUpperCase();
				const call = { name: formulaEngine.functionAliases[typed] || typed, arguments: [], from: token.index + token[0].length, inside: open.map((outer) => outer.name) };
				open.push(call);
				calls.push(call);
			} else if (token[0] === "(") open.push({ name: "", arguments: [], from: token.index + 1 });
			else if (token[0] === "," || token[0] === ")") {
				const call = open.at(-1);
				if (!call) continue;
				call.arguments.push(text.slice(call.from, token.index).trim());
				call.from = token.index + 1;
				if (token[0] === ")") open.pop().closed = true;
			}
		}
		// One left open is for the formula's own check to say.
		return calls.filter((call) => call.closed);
	}

	// checkWholeColumns refuses what the warehouse would when the column is
	// saved, with the form that works, so a formula is not called valid here
	// and then fails there.
	function checkWholeColumns(source, transformed) {
		const plain = source.replace(/"(?:[^"]|"")*"/g, '""');
		const misplaced = withinInside.exec(plain) || withinAfter.exec(plain);
		if (misplaced) throw new Error(`WITHIN goes around the function: write WITHIN(${misplaced[1].toUpperCase()}(${misplaced[2].trim()}), ${misplaced[3]})`);
		const isColumn = (text) => /^\[[^\]]*\]$/.test(text || "");
		for (const call of callsIn(source)) {
			if (call.name === "WITHIN") {
				if (call.inside.includes("WITHIN")) throw new Error("WITHIN cannot be inside another WITHIN; name every column in one, such as WITHIN(RANK([Pay]), [Department], [Level])");
				if (call.arguments.length < 2 || call.arguments.length > 5) throw new Error("WITHIN takes a formula and up to 4 columns, such as WITHIN(RANK([Pay]), [Department])");
				if (!call.arguments.slice(1).every(isColumn)) throw new Error("WITHIN groups by columns, such as WITHIN(RANK([Pay]), [Department])");
				if (!usesWholeColumns(call.arguments[0])) throw new Error("WITHIN works out a whole-column function by group, such as WITHIN(SUM([Pay]), [Department])");
			}
			const limits = Object.hasOwn(wholeArguments, call.name) ? wholeArguments[call.name] : null;
			if (!limits) continue;
			const example = { PERCENTILE: "PERCENTILE([Pay], 0.9)", QUARTILE: "QUARTILE([Pay], 1)", NTILE: "NTILE([Pay], 4)", SUMIF: 'SUMIF([Status], "Active", [Pay])', AVERAGEIF: 'AVERAGEIF([Status], "Active", [Pay])', COUNTIF: 'COUNTIF([Status], "Active")', COUNTIFS: 'COUNTIFS([Department], [Department], [Status], "Active")' }[call.name] || `${call.name}([Pay])`;
			const count = call.arguments.filter(Boolean).length;
			if (count < limits[0] || call.arguments.length > limits[1]) throw new Error(`${call.name} in a calculated column takes ${limits[0] === limits[1] ? limits[0] : `${limits[0]} to ${limits[1]}`} ${limits[1] === 1 ? "column" : "arguments"}, such as ${example}`);
			if (call.name === "COUNTIFS" && (count % 2 || !call.arguments.every((argument, position) => position % 2 || isColumn(argument)))) throw new Error(`COUNTIFS takes pairs of a column and a criterion, such as ${example}`);
			if (!isColumn(call.arguments[0]) && !(call.name === "NTILE" && isColumn(call.arguments[1]))) throw new Error(`${call.name} in a calculated column reads a column of the table, such as ${example}`);
		}
		// The rest of the formula is read with each of these calls as a value.
		const sample = transformed.replace(/"(?:[^"]|"")*"|\b([A-Za-z]+(?:\.[A-Za-z]+)?)\s*\(/g, (text, name) => (name && (name.toUpperCase() === "WITHIN" || Object.hasOwn(wholeArguments, name.toUpperCase().replace(/\.(EQ|INC)$/, ""))) ? "COALESCE(" : text));
		return sample;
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
		if (formulaEngine.tokenizeFormula(transformed.replace(/^\s*=/, "")).some((token) => token.type === "punctuation" && "{};".includes(token.value))) throw new Error("A calculated column takes no {…} lists: compare the column with each value, such as OR([Region]=\"West\", [Region]=\"East\").");
		const whole = usesWholeColumns(transformed);
		const sample = {};
		for (const [reference, binding] of Object.entries(references)) {
			sample[reference] = binding.type === "date" ? "2026-01-01" : ["text", "status"].includes(binding.type) ? "sample" : 1;
		}
		const validation = formulaEngine.evaluateFormulaExpression(whole ? checkWholeColumns(source, transformed) : transformed, {
			reference: (reference) => sample[reference],
			range: () => [],
			// A blank sheet's range, read only inside XLOOKUP.
			sheetRange: () => [""],
		});
		if (["#FORMULA!", "#NAME?", "#REF!"].includes(validation)) throw new Error(`Invalid calculated-column formula (${validation})`);
		const problem = checks.columnFormulaProblem(source, callsIn(source), checkedElsewhere);
		if (problem) throw new Error(problem);
		return { expression: source, transformed, references, ...(whole ? { whole: true } : {}) };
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
