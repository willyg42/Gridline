// What the server takes in a calculated column, checked while the formula is
// typed, so that no formula is called valid here and refused when it is saved.
// The rules are those of internal/formula and the engines that use it; the
// examples in internal/formula/testdata/column-formulas.json are run by the
// tests of all three.
(function attachColumnFormulaChecks(root) {
	const textPattern = typeof module === "object" && module.exports ? require("./text-pattern.js") : root.GridlineTextPattern;

	// rowArguments are the functions worked out row by row, with the fewest and
	// most arguments each takes: argumentCounts in internal/formula/functions.go.
	const rowArguments = {
		IF: [2, 3], ROUND: [1, 2], ABS: [1, 1], COALESCE: [1, 20],
		YEAR: [1, 1], MONTH: [1, 1], DAY: [1, 1], UPPER: [1, 1],
		LOWER: [1, 1], LEN: [1, 1], CONCAT: [1, 20], TRIM: [1, 1],
		LEFT: [1, 2], RIGHT: [1, 2], AND: [1, 20], OR: [1, 20], NOT: [1, 1],
		IFERROR: [2, 2], IFS: [2, 40], ISBLANK: [1, 1], MOD: [2, 2], SIGN: [1, 1],
		FLOOR: [1, 2], CEILING: [1, 2], POWER: [2, 2], VALUE: [1, 1], QUARTER: [1, 1],
		EOMONTH: [2, 2], EDATE: [2, 2], CONTAINS: [2, 2], SUBSTITUTE: [3, 3],
		SWITCH: [3, 41], MIN: [1, 20], MAX: [1, 20], DATE: [3, 3], WEEKDAY: [1, 2], WEEKNUM: [1, 2], ISOWEEKNUM: [1, 1],
		DAYS: [2, 2], DATEDIF: [3, 3], FIND: [2, 3], TEXT: [2, 2],
		TEXTBEFORE: [2, 5], TEXTAFTER: [2, 5], TEXTSPLIT: [2, 2], INDEX: [2, 2],
		REGEXMATCH: [2, 2], REGEXEXTRACT: [2, 2], REGEXREPLACE: [3, 3],
		MID: [3, 3], PROPER: [1, 1], ROUNDUP: [1, 2], ROUNDDOWN: [1, 2], INT: [1, 1],
		ISNUMBER: [1, 1], CHOOSE: [2, 41], TODAY: [0, 0], NETWORKDAYS: [2, 2], TEXTJOIN: [3, 21],
		XLOOKUP: [3, 4],
	};

	const quoted = /^"((?:[^"]|"")*)"$/;
	const sheetRange = /(?:'(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_.]*)!\$?[A-Za-z]{1,3}(?:\$?\d+)?:\$?[A-Za-z]{1,3}(?:\$?\d+)?/g;
	// A word alone may be a name LET gives a value to, written out by the server.
	const isName = (text) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(text) && !/^(?:TRUE|FALSE)$/i.test(text);
	const literal = (text) => quoted.exec(text)?.[1].replace(/""/g, '"');
	const numberIn = (text) => (/^-?\s*(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ? Number(text.replace(/\s/g, "")) : null);
	const oneOf = (values) => (text) => values.includes(text);
	const patternRefused = (pattern, replacement) => {
		try {
			textPattern.check(pattern, replacement);
			return false;
		} catch {
			return true;
		}
	};

	// What a function needs written in the formula itself: [argument, whether
	// it will do, what to write].
	const step = (name) => [1, (text) => !(numberIn(text) <= 0 && numberIn(text) !== null), `${name}'s step is a number above 0, such as ${name}([Pay], 5000)`];
	const criterion = (name, example) => [1, (text, args) => ownValue(args) || numberIn(text) !== null || (literal(text) !== undefined && !(/[*?~]/.test(literal(text)))), `${name}'s criterion is a value in quotes or a number, without * or ? as wildcards, such as ${example}. For each row's own group, name the column tested twice, such as ${name}([Department], [Department]${name === "COUNTIF" ? "" : ", [Pay]"})`];
	// ownValue is a criterion that is the row's own value of the column tested.
	const ownValue = (args) => args[0]?.startsWith("[") && args[1]?.startsWith("[") && same(args[0], args[1]);
	const pattern = (name) => [1, (text) => literal(text) !== undefined && !patternRefused(literal(text)), `${name} expects a pattern it can read as text in quotes, such as "[0-9]+"`];
	const splitting = (name) => [[3, oneOf(["0"]), `${name} respects case in a calculated column; use match mode 0`], [4, oneOf(["0", "1"]), `${name} expects its match end as 0 or 1`]];
	const written = {
		FLOOR: [step("FLOOR")],
		CEILING: [step("CEILING")],
		WEEKDAY: [[1, oneOf(["1", "2", "3"]), "WEEKDAY expects a type of 1 (Sunday is 1), 2 (Monday is 1) or 3 (Monday is 0)"]],
		WEEKNUM: [[1, oneOf(["1", "2", "21"]), "WEEKNUM expects a type of 1 (weeks start on Sunday), 2 (on Monday) or 21 (ISO weeks)"]],
		DATEDIF: [[2, (text) => /^\s*[DMY]\s*$/i.test(literal(text) ?? ""), 'DATEDIF expects "D", "M" or "Y" as its unit, written as text']],
		TEXT: [[1, (text) => literal(text) !== undefined, 'TEXT expects its format as text, such as "#,##0.00" or "yyyy-mm-dd"']],
		TEXTJOIN: [[1, (text) => /^(?:TRUE|FALSE)$/i.test(text), "TEXTJOIN expects TRUE or FALSE, written as such, for whether to skip empty values"]],
		TEXTBEFORE: splitting("TEXTBEFORE"),
		TEXTAFTER: splitting("TEXTAFTER"),
		REGEXMATCH: [pattern("REGEXMATCH")],
		REGEXEXTRACT: [pattern("REGEXEXTRACT")],
		REGEXREPLACE: [pattern("REGEXREPLACE")],
		SUMIF: [criterion("SUMIF", 'SUMIF([Status], "Active", [Pay])')],
		AVERAGEIF: [criterion("AVERAGEIF", 'AVERAGEIF([Status], "Active", [Pay])')],
		COUNTIF: [criterion("COUNTIF", 'COUNTIF([Pay], ">=50000")')],
		COUNTIFS: [1, 3, 5, 7, 9].map((position) => [position, (text, args) => (args[position - 1]?.startsWith("[") && text.startsWith("[") && same(args[position - 1], text)) || numberIn(text) !== null || (literal(text) !== undefined && !(/[*?~]/.test(literal(text)))), 'COUNTIFS\'s criterion is a value in quotes or a number, without * or ? as wildcards, or the column it tests, for each row\'s own value: COUNTIFS([Department], [Department], [Status], "Active")']),
		PERCENTILE: [[1, (text) => numberIn(text) !== null && numberIn(text) >= 0 && numberIn(text) <= 1, "PERCENTILE's k is a number from 0 to 1, such as PERCENTILE([Pay], 0.9)"]],
		QUARTILE: [[1, (text) => [0, 1, 2, 3, 4].includes(numberIn(text)), "QUARTILE's quart is 0 to 4, such as QUARTILE([Pay], 1)"]],
	};

	const counted = ([least, most]) => (least === most ? `${least === 0 ? "no" : least} argument${least === 1 ? "" : "s"}` : `${least} to ${most} arguments`);
	const same = (left, right) => left.toLocaleLowerCase() === right.toLocaleLowerCase();

	function checkCall(call, whole) {
		const { name, arguments: args } = call;
		const given = args.length === 1 && !args[0] ? 0 : args.length;
		const limits = Object.hasOwn(rowArguments, name) ? rowArguments[name] : null;
		if (!limits && !whole.has(name)) return `${name} is not available in a calculated column`;
		if (limits && (given < limits[0] || given > limits[1])) return `${name} in a calculated column takes ${counted(limits)}`;
		if (name === "IFS" && given % 2) return "IFS expects pairs of a condition and a value";
		if (name === "TEXTSPLIT" && !["INDEX", "LET"].includes(call.inside.at(-1))) return 'TEXTSPLIT gives several values, and a cell holds one: pick a part with INDEX, such as INDEX(TEXTSPLIT([Campaign], "_"), 2)';
		if (name === "INDEX" && !isName(args[0]) && !/^TEXTSPLIT\s*\(/i.test(args[0])) return 'INDEX in a calculated column works only around TEXTSPLIT, such as INDEX(TEXTSPLIT([Campaign], "_"), 2)';
		for (const [position, takes, message] of Object.hasOwn(written, name) ? written[name] : []) {
			if (args[position] !== undefined && !isName(args[position]) && !takes(args[position], args)) return message;
		}
		if (name === "REGEXREPLACE" && !isName(args[2]) && !isName(args[1]) && (literal(args[2]) === undefined || patternRefused(literal(args[1]), literal(args[2])))) return 'REGEXREPLACE expects its replacement as text in quotes, with $1 to $9 for the groups the pattern has, such as "-" or "$1"';
		if (name === "LOOKUP" && args.some((text, index) => index > 0 && (index < 4 || index % 2) && !isName(text) && !(literal(text) || "").trim())) return 'LOOKUP names its table and columns in quotes, such as LOOKUP([Region], "FINANCE.REF.REGIONS", "REGION_CODE", "MANAGER")';
		if (name === "NTILE") {
			const groups = args.find((text) => !text.startsWith("["));
			const number = numberIn(groups ?? "");
			if (groups === undefined || (!isName(groups) && !(Number.isInteger(number) && number >= 1 && number <= 1000))) return "NTILE's groups are a whole number from 1 to 1000, such as NTILE([Pay], 4) for quartiles";
		}
		if (name === "RANK" || name === "PERCENTRANK") {
			const rest = args.slice(1);
			if (rest[0]?.startsWith("[") && same(rest[0], args[0])) rest.shift();
			if (name === "PERCENTRANK" && rest.length) return "PERCENTRANK takes a column, such as PERCENTRANK([Pay])";
			if (rest.length > 1) return "RANK takes a column and an order, such as RANK([Pay], 1) for smallest first";
			if (rest.length && !isName(rest[0]) && ![0, 1].includes(numberIn(rest[0]))) return "RANK's order is 0 for largest first or 1 for smallest first";
		}
		if ((name === "SUMIF" || name === "AVERAGEIF") && args[2] !== undefined && !args[2].startsWith("[") && !isName(args[2])) return `${name} adds up a column of the table, such as ${name}([Status], "Active", [Pay])`;
		// Its two ranges are a blank sheet's: a column of the table is not one.
		if (name === "XLOOKUP" && args.slice(1, 3).some((text) => !isName(text) && (!text.match(sheetRange) || /[^\s&\d.]/.test(text.replace(sheetRange, "").replace(/"(?:[^"]|"")*"/g, ""))))) return "XLOOKUP in a calculated column looks up in a range of a blank sheet, such as XLOOKUP([Rep], Quotas!A2:A20, Quotas!B2:B20)";
		if (name === "XLOOKUP" && new Set(args.slice(1, 3).flatMap((text) => text.match(sheetRange) || []).map(cellsOf)).size > 1) return "XLOOKUP needs its ranges to be the same size";
		return "";
	}

	// cellsOf is how many cells a range such as Quotas!A2:B20 holds; whole
	// columns (Quotas!A:B) are cut to the same rows when they are sent.
	function cellsOf(range) {
		const [from, to] = range.slice(range.lastIndexOf("!") + 1).replaceAll("$", "").toUpperCase().split(":").map((corner) => /^([A-Z]+)(\d*)$/.exec(corner));
		const column = (letters) => [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0);
		const columns = Math.abs(column(to[1]) - column(from[1])) + 1;
		return from[2] ? (Math.abs(to[2] - from[2]) + 1) * columns : `${columns} whole`;
	}

	// columnFormulaProblem is why the server would refuse a formula, or "".
	// `calls` are its function calls ({ name, arguments, inside }), and `whole` the
	// names checked elsewhere: whole-column functions, WITHIN, LET and LOOKUP.
	function columnFormulaProblem(source, calls, whole) {
		for (const call of calls) {
			const problem = call.name && checkCall(call, whole);
			if (problem) return problem;
		}
		let rest = source;
		for (const call of calls) if (call.name === "XLOOKUP") for (const text of call.arguments.slice(1, 3)) rest = rest.replace(text, " ");
		rest = rest.replace(/"(?:[^"]|"")*"|\[[^\]]*\]/g, " ");
		const lets = calls.some((call) => call.name === "LET");
		if (!lets && rest.match(sheetRange)) return "A calculated column reads a blank sheet's range only inside XLOOKUP, such as XLOOKUP([Rep], Quotas!A2:A20, Quotas!B2:B20)";
		const cell = /(?<![A-Za-z0-9_.!$])\$?[A-Za-z]{1,3}\$?\d+(?![A-Za-z0-9_(])/.exec(rest.replace(sheetRange, " "));
		return cell ? `${cell[0]} is a cell; a calculated column reads whole columns by name, such as [Pay]` : "";
	}

	const api = { columnFormulaProblem, rowArguments };
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.GridlineColumnChecks = api;
})(globalThis);
