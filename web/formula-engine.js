(function attachFormulaEngine(root) {
	const textPattern = typeof module === "object" && module.exports ? require("./text-pattern.js") : root.GridlineTextPattern;

	function tokenizeFormula(expression) {
		const tokens = [];
		let index = 0;
		while (index < expression.length) {
			const remaining = expression.slice(index);
			if (/^\s/.test(remaining)) { index += 1; continue; }
			if (expression[index] === '"') {
				let value = "";
				index += 1;
				let closed = false;
				while (index < expression.length) {
					if (expression[index] !== '"') { value += expression[index]; index += 1; continue; }
					if (expression[index + 1] === '"') { value += '"'; index += 2; continue; }
					index += 1;
					closed = true;
					break;
				}
				if (!closed) throw new Error("#FORMULA!");
				tokens.push({ type: "string", value });
				continue;
			}
			const numberMatch = remaining.match(/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/);
			if (numberMatch) {
				tokens.push({ type: "number", value: Number(numberMatch[0]) });
				index += numberMatch[0].length;
				continue;
			}
			// A cell or range on another worksheet: Quotas!B2, 'Q4 targets'!A1:B20,
			// or whole columns of it, Quotas!A:B, which reach down to its last used row.
			const sheetMatch = remaining.match(/^(?:'((?:[^']|'')+)'|([A-Za-z_][A-Za-z0-9_.]*))!(?:(\$?[A-Za-z]+\$?\d+)(?::(\$?[A-Za-z]+\$?\d+))?|(\$?[A-Za-z]{1,3}):(\$?[A-Za-z]{1,3}))(?![A-Za-z0-9_(])/);
			if (sheetMatch) {
				const sheet = sheetMatch[1] !== undefined ? sheetMatch[1].replaceAll("''", "'") : sheetMatch[2];
				if (sheetMatch[5]) tokens.push({ type: "sheetrange", sheet, start: sheetMatch[5].replaceAll("$", "").toUpperCase(), end: sheetMatch[6].replaceAll("$", "").toUpperCase() });
				else if (sheetMatch[4]) tokens.push({ type: "sheetrange", sheet, start: sheetMatch[3], end: sheetMatch[4] });
				else tokens.push({ type: "sheetcell", sheet, value: sheetMatch[3] });
				index += sheetMatch[0].length;
				continue;
			}
			// A list by its first cell, A1#.
			const spillMatch = remaining.match(/^(\$?[A-Za-z]{1,3}\$?\d+)#/);
			if (spillMatch) {
				tokens.push({ type: "spill", value: spillMatch[1] });
				index += spillMatch[0].length;
				continue;
			}
			const cellMatch = remaining.match(/^\$?[A-Za-z]+\$?\d+/);
			// LOG10( is a function, not the cell LOG10.
			if (cellMatch && !/^(?:[A-Za-z0-9_]|\s*\()/.test(remaining.slice(cellMatch[0].length))) {
				tokens.push({ type: "cell", value: cellMatch[0] });
				index += cellMatch[0].length;
				continue;
			}
			// A whole-column reference, F:F or F:H.
			const columnsMatch = remaining.match(/^\$?([A-Za-z]{1,3}):\$?([A-Za-z]{1,3})(?![A-Za-z0-9_])/);
			if (columnsMatch) {
				tokens.push({ type: "columns", value: columnsMatch[0], start: columnsMatch[1].toUpperCase(), end: columnsMatch[2].toUpperCase() });
				index += columnsMatch[0].length;
				continue;
			}
			// A dotted function name (RANK.EQ) is one word only before its bracket.
			const identifierMatch = remaining.match(/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9]+)+(?=\s*\()/) || remaining.match(/^[A-Za-z_][A-Za-z0-9_]*/);
			if (identifierMatch) {
				tokens.push({ type: "identifier", value: identifierMatch[0] });
				index += identifierMatch[0].length;
				continue;
			}
			const comparison = remaining.match(/^(?:<>|<=|>=)/)?.[0];
			if (comparison) {
				tokens.push({ type: "operator", value: comparison });
				index += comparison.length;
				continue;
			}
			const character = expression[index];
			if ("+-*/^&=<>".includes(character)) tokens.push({ type: "operator", value: character });
			else if ("(),:{};".includes(character)) tokens.push({ type: "punctuation", value: character });
			else throw new Error("#FORMULA!");
			index += 1;
		}
		return tokens;
	}

	function parseCellReference(reference) {
		const match = reference.replaceAll("$", "").match(/^([A-Za-z]+)(\d+)$/);
		if (!match) throw new Error("#REF!");
		let column = 0;
		for (const character of match[1].toUpperCase()) column = column * 26 + character.charCodeAt(0) - 64;
		return { column: column - 1, globalRow: Number(match[2]) };
	}

	function toNumber(value) {
		if (typeof value === "string" && value.startsWith("#")) throw new Error(value);
		if (value === null || value === "") return 0;
		const numeric = Number(value);
		if (!Number.isFinite(numeric)) throw new Error("#VALUE!");
		return numeric;
	}

	// A date moves by whole days, and two dates are days apart, as in
	// Snowflake and a spreadsheet: [Business date] + 7, a date minus its
	// weekday, [Shipped] - [Ordered]. A date is held as "YYYY-MM-DD".
	const isDateText = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}(?:$|[T ])/.test(value);
	const dayNumber = (value) => { const { year, month, day } = isoDate(value); return Date.UTC(year, month - 1, day) / 86400000; };
	const dateFromDays = (days) => { const date = new Date(Math.floor(days) * 86400000); return formatISODate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()); };

	function binary(left, right, operator) {
		if ((operator === "+" || operator === "-") && (isDateText(left) || isDateText(right))) {
			if (isDateText(left) && isDateText(right)) {
				if (operator === "-") return dayNumber(left) - dayNumber(right);
				throw new Error("#VALUE!");
			}
			if (isDateText(left)) return dateFromDays(dayNumber(left) + (operator === "-" ? -1 : 1) * toNumber(right));
			if (operator === "+") return dateFromDays(dayNumber(right) + toNumber(left));
		}
		const leftNumber = toNumber(left);
		const rightNumber = toNumber(right);
		if (operator === "+") return leftNumber + rightNumber;
		if (operator === "-") return leftNumber - rightNumber;
		if (operator === "*") return leftNumber * rightNumber;
		if (operator === "/") {
			if (rightNumber === 0) throw new Error("#DIV/0!");
			return leftNumber / rightNumber;
		}
		return leftNumber ** rightNumber;
	}

	function compare(left, right, operator) {
		const leftNumber = Number(left);
		const rightNumber = Number(right);
		const numeric = left !== "" && right !== "" && Number.isFinite(leftNumber) && Number.isFinite(rightNumber);
		const a = numeric ? leftNumber : String(left ?? "").toLocaleLowerCase();
		const b = numeric ? rightNumber : String(right ?? "").toLocaleLowerCase();
		if (operator === "=") return a === b;
		if (operator === "<>") return a !== b;
		if (operator === "<") return a < b;
		if (operator === "<=") return a <= b;
		if (operator === ">") return a > b;
		return a >= b;
	}

	function datePart(value, part) {
		const match = String(value ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
		if (!match) throw new Error("#VALUE!");
		if (part === "YEAR") return Number(match[1]);
		if (part === "MONTH") return Number(match[2]);
		return Number(match[3]);
	}

	const errorValue = Symbol("error");
	// An error ISNA, ISERROR, ISERR or IFNA was given, with which one it was.
	class Caught { constructor(code) { this.code = code; } }

	function isBlank(value) {
		return value === null || value === undefined || value === "";
	}

	function isoDate(value) {
		const match = String(value ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
		if (!match) throw new Error("#VALUE!");
		return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
	}

	// weekNumber is a date's week of the year: type 1 counts weeks from Sunday and
// type 2 from Monday, week 1 holding 1 January; type 21 is the ISO week, which
// starts on Monday and is week 1 when it holds the year's first Thursday.
function weekNumber(year, month, day, type) {
	const stamp = Date.UTC(year, month - 1, day);
	const sunday = new Date(stamp).getUTCDay();
	if (type === 21) {
		const thursday = new Date(stamp + (3 - ((sunday + 6) % 7)) * 86400000);
		const start = Date.UTC(thursday.getUTCFullYear(), 0, 1);
		return Math.floor((thursday.getTime() - start) / 86400000 / 7) + 1;
	}
	const start = Date.UTC(year, 0, 1);
	const offset = new Date(start).getUTCDay();
	const shift = type === 2 ? (offset + 6) % 7 : offset;
	return Math.floor(((stamp - start) / 86400000 + shift) / 7) + 1;
}

function formatISODate(year, month, day) {
		return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
	}

	// shiftMonths moves a date by whole months, clamping to the end of a shorter month.
	function shiftMonths(value, months, toMonthEnd) {
		const { year, month, day } = isoDate(value);
		const index = year * 12 + (month - 1) + Math.trunc(toNumber(months));
		const targetYear = Math.floor(index / 12);
		const targetMonth = (index % 12 + 12) % 12 + 1;
		const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
		return formatISODate(targetYear, targetMonth, toMonthEnd ? lastDay : Math.min(day, lastDay));
	}

	const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

	// The date formats TEXT accepts, and its number formats.
	const weekdayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
	const weekdayOf = (d) => weekdayNames[new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay()];
	const textDateParts = {
		"yyyy": (d) => String(d.year).padStart(4, "0"), "yy": (d) => pad2(d.year % 100),
		"mmmm": (d) => monthNames[d.month - 1], "mmm": (d) => monthNames[d.month - 1].slice(0, 3), "mm": (d) => pad2(d.month), "m": (d) => String(d.month),
		"dddd": weekdayOf, "ddd": (d) => weekdayOf(d).slice(0, 3), "dd": (d) => pad2(d.day), "d": (d) => String(d.day),
	};
	// A number format: $ before, thousands separators, digits and decimals, then
	// commas that each divide by a thousand ($#,##0.0,, is millions), and % or a
	// text after it: K, M or B behind such commas, or any text in quotes.
	const textNumberFormat = /^(?!\$.*%$)(\$)?(#,##)?(0{1,10})(?:\.(0{1,6}))?(?:(%)|(,{1,4})?(?:( ?)"([^"]{1,20})")?|(,{1,4})( ?[KMB]))$/;

	// textDateFormat is a date format's parts in order (mmm, d, yyyy) with the
	// spaces, commas, dots, dashes and slashes between them, or null when it
	// is not one. The server reads formats the same way.
	function textDateFormat(layout) {
		const lowered = layout.toLowerCase();
		const parts = lowered.match(/y+|m+|d+|[ ,./-]+/g) || [];
		const named = parts.filter((part) => /[ymd]/.test(part));
		return named.length && parts.length <= 20 && parts.join("") === lowered && named.every((part) => Object.hasOwn(textDateParts, part)) ? parts : null;
	}

	// textFormatSupported says whether TEXT accepts a format, so a formula is
	// checked as it is typed, not only when it is saved.
	function textFormatSupported(format) {
		const layout = String(format ?? "").trim();
		return Boolean(textDateFormat(layout)) || textNumberFormat.test(layout);
	}

	// textFormat writes a value in one of the formats TEXT accepts: numbers as 0, 0.00, #,##0 or
	// #,##0.00 (with $ before or % after), with more zeros before the point for at least as many
	// digits (00 writes 5 as 05) and commas after it for thousands, millions or billions
	// ($#,##0.0,,"M"), and dates such as mmm d, yyyy. Anything else is refused.
	function textFormat(value, format) {
		const layout = String(format ?? "").trim();
		const dateParts = textDateFormat(layout);
		if (dateParts) {
			if (isBlank(value)) return "";
			const date = isoDate(value);
			return dateParts.map((part) => (Object.hasOwn(textDateParts, part) ? textDateParts[part](date) : part)).join("");
		}
		const match = textNumberFormat.exec(layout);
		if (!match) throw new Error("#VALUE!");
		if (isBlank(value)) return "";
		let number = toNumber(value);
		if (match[5]) number *= 100;
		number /= 1000 ** (match[6] || match[9] || "").length;
		const decimals = match[4] ? match[4].length : 0;
		const factor = 10 ** decimals;
		const rounded = Math.sign(number) * Math.round((Math.abs(number) + Number.EPSILON) * factor) / factor;
		const [digits, fraction] = Math.abs(rounded).toFixed(decimals).split(".");
		const whole = digits.padStart(match[3].length, "0");
		const grouped = match[2] ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : whole;
		const negative = rounded < 0;
		return `${negative ? "-" : ""}${match[1] || ""}${grouped}${fraction ? `.${fraction}` : ""}${match[5] ? "%" : ""}${match[7] || ""}${match[8] || match[10] || ""}`;
	}

	function pad2(number) {
		return String(number).padStart(2, "0");
	}

	// foldCase is text as a criterion compares it, ignoring case: each character
	// as the patterns of criterionMatcher fold it.
	const foldCase = (text) => (/^[\0-\x7f]*$/.test(text) ? text.toUpperCase() : text.replace(/[^]/g, (character) => {
		const upper = character.toUpperCase();
		return upper.length !== 1 || (upper < "\x80" && character >= "\x80") ? character : upper;
	}));

	// placesEqual is where in a list a criterion that asks for one value is met,
	// from the list's index, or null when it is to be read through.
	function placesEqual(list, { equals }) {
		const places = equals && indexFor(list, "criterion", () => {
			const maps = { number: new Map(), text: new Map() };
			const add = (map, key, place) => { if (map.has(key)) map.get(key).push(place); else map.set(key, [place]); };
			list.forEach((cell, place) => {
				const text = String(cell ?? "");
				const number = text.trim() === "" ? Number.NaN : Number(text);
				if (Number.isFinite(number)) add(maps.number, number, place);
				add(maps.text, foldCase(text), place);
			});
			return maps;
		});
		if (!places) return null;
		return ("number" in equals ? places.number.get(equals.number) : places.text.get(equals.text)) || [];
	}

	// criterionMatcher reads a COUNTIF-style criterion: "West", ">1000",
	// "<>Closed", "North*", "" (blank) or "<>" (not blank). Text ignores case,
	// * and ? are wildcards and ~ escapes them; a number compares with a cell's
	// number. The server reads criteria the same way.
	function criterionMatcher(criterion) {
		let text = String(criterion ?? "");
		let operator = "=";
		for (const candidate of [">=", "<=", "<>", ">", "<", "="]) {
			if (text.startsWith(candidate)) { operator = candidate; text = text.slice(candidate.length); break; }
		}
		const asNumber = (value) => {
			const trimmed = String(value ?? "").trim();
			const number = Number(trimmed);
			return trimmed !== "" && Number.isFinite(number) ? number : null;
		};
		const compare = (left, right) => ({ "=": left === right, ">": left > right, ">=": left >= right, "<": left < right, "<=": left <= right })[operator];
		const target = asNumber(text);
		if (target !== null) {
			return Object.assign((cell) => {
				const number = asNumber(cell);
				if (operator === "<>") return number === null || number !== target;
				return number !== null && compare(number, target);
			}, operator === "=" ? { equals: { number: target } } : {});
		}
		if (operator === "=" || operator === "<>") {
			let pattern = "";
			for (let index = 0; index < text.length; index += 1) {
				const character = text[index];
				if (character === "~" && "*?~".includes(text[index + 1] ?? "")) { index += 1; pattern += text[index].replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
				else if (character === "*") pattern += "[\\s\\S]*";
				else if (character === "?") pattern += "[\\s\\S]";
				else pattern += character.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
			}
			const expression = new RegExp(`^${pattern}$`, "i");
			const plain = operator === "=" && !/[*?~]/.test(text);
			return Object.assign((cell) => expression.test(String(cell ?? "")) === (operator === "="), plain ? { equals: { text: foldCase(text) } } : {});
		}
		if (text === "") throw new Error("#VALUE!");
		return (cell) => {
			const value = String(cell ?? "");
			return value !== "" && compare(value.toLowerCase() < text.toLowerCase() ? -1 : value.toLowerCase() > text.toLowerCase() ? 1 : 0, 0);
		};
	}

	// criterionFor is a comparison with a value as COUNTIF takes it, where * and
	// ? are wildcards unless ~ escapes them.
	function criterionFor(operator, value) {
		if (value === "" || value === null) return operator === "=" ? "" : operator === "<>" ? "<>" : `${operator}`;
		return `${operator}${typeof value === "string" ? value.replace(/[*?~]/g, "~$&") : value}`;
	}

	// listOf is an argument's values as one list: a range's own list, not a copy.
	const flat = new WeakSet();
	function listOf(value) {
		if (!Array.isArray(value)) return [value];
		if (flat.has(value)) return value;
		const list = value.some(Array.isArray) ? value.flat(Infinity) : value;
		flat.add(list);
		return list;
	}

	// The places of each value in a range, worked out once for all the formulas
	// that search it: a resolver gives the same list for the same range until
	// a cell in it changes. A list searched only once is read through instead.
	const searched = new WeakMap();
	const worthIndexing = 100;
	function indexFor(list, kind, build) {
		if (list.length < worthIndexing) return null;
		let kinds = searched.get(list);
		if (!kinds) searched.set(list, kinds = {});
		if (!(kind in kinds)) kinds[kind] = null;
		else kinds[kind] ||= build();
		return kinds[kind];
	}

	// firstEqual is the place of the first value (or with `last`, the last) of
	// every `width`th that compare() finds equal to `value`, or -1. Two values
	// that both read as numbers are equal as numbers, any others as text.
	function firstEqual(list, value, { width = 1, last = false } = {}) {
		const asNumber = (cell) => (cell !== "" && Number.isFinite(Number(cell)) ? Number(cell) : null);
		const asText = (cell) => String(cell ?? "").toLocaleLowerCase();
		const count = Math.ceil(list.length / width);
		const places = indexFor(list, `equal ${width} ${last}`, () => {
			const maps = { numbers: new Map(), texts: new Map(), all: new Map() };
			const add = (map, key, place) => { if (last || !map.has(key)) map.set(key, place); };
			for (let place = 0; place < count; place += 1) {
				const cell = list[place * width];
				const number = asNumber(cell);
				if (number === null) add(maps.texts, asText(cell), place);
				else add(maps.numbers, number, place);
				add(maps.all, asText(cell), place);
			}
			return maps;
		});
		if (!places) {
			for (let step = 0; step < count; step += 1) {
				const place = last ? count - 1 - step : step;
				if (compare(list[place * width], value, "=")) return place;
			}
			return -1;
		}
		const number = asNumber(value);
		const found = (number === null ? [places.all.get(asText(value))] : [places.numbers.get(number), places.texts.get(asText(value))]).filter((place) => place !== undefined);
		if (!found.length) return -1;
		return last ? Math.max(...found) : Math.min(...found);
	}

	// SUBTOTAL's function numbers; 101 to 111 are the same here, where the only
	// rows hidden are the ones a filter or search leaves out.
	const subtotalFunctions = { 1: "AVERAGE", 2: "COUNT", 3: "COUNTA", 4: "MAX", 5: "MIN", 7: "STDEV.S", 8: "STDEV.P", 9: "SUM", 10: "VAR.S", 11: "VAR.P" };

	const conditionalFunctions = ["COUNTIF", "SUMIF", "AVERAGEIF", "COUNTIFS", "SUMIFS", "AVERAGEIFS", "MAXIFS", "MINIFS"];

	// conditionalShape reads the arguments of the conditional aggregates into
	// one form: what to work out, the range it reads (none to count), and the
	// range-and-criterion pairs every row must meet.
	//   COUNTIF(range, criterion)            COUNTIFS(range, criterion, …)
	//   SUMIF(range, criterion, [sum_range]) SUMIFS(sum_range, range, criterion, …)
	//   AVERAGEIF, AVERAGEIFS                as SUMIF and SUMIFS
	//   MAXIFS, MINIFS                       as SUMIFS
	function conditionalShape(name, args) {
		const measure = name.startsWith("COUNT") ? "count" : name.startsWith("SUM") ? "sum" : name.startsWith("MAX") ? "max" : name.startsWith("MIN") ? "min" : "average";
		if (!name.endsWith("S")) {
			if (args.length < 2 || args.length > (measure === "count" ? 2 : 3)) throw new Error("#FORMULA!");
			return { measure, values: measure === "count" ? null : args[2] ?? args[0], conditions: [{ range: args[0], criterion: args[1] }] };
		}
		const first = measure === "count" ? 0 : 1;
		const pairs = args.length - first;
		if (pairs < 2 || pairs % 2 !== 0) throw new Error("#FORMULA!");
		const conditions = [];
		for (let index = first; index < args.length; index += 2) conditions.push({ range: args[index], criterion: args[index + 1] });
		return { measure, values: measure === "count" ? null : args[0], conditions };
	}

	// The most criteria one range or array may hold: each is a total of its own.
	const maximumCriteria = 500;

	// severalValues refuses a range or array where one value is taken or shown.
	// IFERROR does not swallow it: its other value would look like the answer.
	function severalValues(resolvers, summary, detail) {
		try {
			refuse(resolvers, summary, detail);
		} catch (error) {
			error.several = true;
			throw error;
		}
	}

	// single is a value where one is taken: a range of one cell is that cell.
	function single(value, resolvers, name = "") {
		if (!Array.isArray(value) && !isWhole(value)) return value;
		if (Array.isArray(value) && value.length === 1) return value[0];
		return severalValues(resolvers, name ? `gives ${name} a range or list of values where it takes one value.` : "calculates with a range or list of values where one value is taken.",
			"Point at one cell, such as A2, or fill the formula down with one value in each row. To total them use SUM, or SUMIFS, COUNTIFS or SUMPRODUCT for conditions.");
	}

	// The functions that take single values only.
	const scalarOnly = new Set(["SQRT", "EXP", "LN", "LOG", "LOG10", "TRUNC", "MROUND", "QUOTIENT", "REPT", "REPLACE", "SEARCH", "EXACT", "ISNA", "ISERR", "ISERROR", "ISTEXT", "ISEVEN", "ISODD", "IFNA", "ROUND", "ROUNDUP", "ROUNDDOWN", "INT", "ABS", "MOD", "SIGN", "FLOOR", "CEILING", "POWER", "VALUE", "ISNUMBER", "ISBLANK", "NOT", "TEXT", "LEFT", "RIGHT", "MID", "LEN", "UPPER", "LOWER", "PROPER", "TRIM", "SUBSTITUTE", "TEXTBEFORE", "TEXTAFTER", "TEXTSPLIT", "FIND", "CONTAINS", "REGEXMATCH", "REGEXEXTRACT", "REGEXREPLACE", "YEAR", "MONTH", "DAY", "QUARTER", "DATE", "WEEKDAY", "WEEKNUM", "ISOWEEKNUM", "DAYS", "DATEDIF", "EOMONTH", "EDATE", "COALESCE"]);
	// And, of the others, whether the argument in a place takes one value.
	const scalarPlaces = {
		IF: (index) => index === 0,
		IFS: (index) => index % 2 === 0,
		SWITCH: (index, count) => index === 0 || (index % 2 === 1 && index < count - 1),
		CHOOSE: (index) => index === 0,
		TEXTJOIN: (index) => index < 2,
		NETWORKDAYS: (index) => index < 2,
		XLOOKUP: (index) => index !== 1 && index !== 2,
		VLOOKUP: (index) => index !== 1,
		HLOOKUP: (index) => index !== 1,
		MATCH: (index) => index !== 1,
		XMATCH: (index) => index !== 1,
		WORKDAY: (index) => index < 2,
		"RANK.AVG": (index) => index !== 1,
		"FORECAST": (index) => index === 0,
		"FORECAST.LINEAR": (index) => index === 0,
		INDEX: (index) => index !== 0,
		LARGE: (index) => index !== 0,
		SMALL: (index) => index !== 0,
		PERCENTILE: (index) => index !== 0,
		QUARTILE: (index) => index !== 0,
		PERCENTRANK: (index) => index !== 0,
		RANK: (index) => index !== 1,
	};
	const takesOne = (name, index, count) => scalarOnly.has(name) || Boolean(scalarPlaces[name]?.(index, count));

	// conditionalEach is a conditional aggregate whose criterion is a range or an
	// array, as SUMIFS(E:E, C:C, A2:A7) or {"West","East"}: one figure for each
	// value, for SUM and the like to take together, or, where the formula is the
	// whole of a blank sheet's cell (`spilling`), for the cells beside it, one
	// for each value, an error of one (#DIV/0!) in its own cell. Every figure is
	// asked for before any wait, so they are read at once.
	function conditionalEach(name, args, resolvers, spilling = false) {
		const { conditions } = conditionalShape(name, args);
		const several = conditions.map((condition) => condition.criterion).filter((criterion) => Array.isArray(criterion) || isWhole(criterion));
		if (!several.length) return conditionalAggregate(name, args, resolvers);
		const [criteria] = several;
		if (several.length > 1) severalValues(resolvers, `gives ${name} more than one criterion that is a range or list of values.`, "Give it one, and each other criterion a single value or cell.");
		if (isWhole(criteria) || criteria.length > maximumCriteria) severalValues(resolvers, `gives ${name} a criterion of more than ${maximumCriteria} values.`, "Name the cells that hold the values wanted, or a single cell and fill the formula down.");
		const at = args.indexOf(criteria);
		let waitingFor = null;
		const figures = Array.from(criteria, (criterion) => {
			try {
				return conditionalAggregate(name, args.with(at, criterion), resolvers);
			} catch (error) {
				if (spilling && error.message === "#DIV/0!") return error.message;
				if (error.message !== "#BUSY!") throw error;
				waitingFor = error;
				return null;
			}
		});
		if (waitingFor) throw waitingFor;
		if (figures.length === 1) return figures[0];
		return Object.assign(figures, { width: criteria.width ?? 1 });
	}

	// conditionalAggregate is COUNTIF, SUMIF, AVERAGEIF and their several-
	// condition forms. Ranges arrive as loaded values, or as whole columns
	// ({ wholeColumns }), which the resolver totals where the data lives.
	function conditionalAggregate(name, args, resolvers, times = []) {
		const { measure, values, conditions } = conditionalShape(name, args);
		const ranges = [...conditions.map((condition) => condition.range), ...(values === null ? [] : [values])];
		const whole = (value) => Boolean(value && typeof value === "object" && !Array.isArray(value) && value.wholeColumns);
		if (ranges.some(whole)) {
			if (!ranges.every(whole) || !resolvers.conditional) throw new Error("#VALUE!");
			if (ranges.some((range) => range.wholeColumns.start !== range.wholeColumns.end)) throw new Error("#VALUE!");
			// Every range is on one sheet: this one, or one other.
			const sheet = ranges[0].sheet;
			if (ranges.some((range) => range.sheet !== sheet)) throw new Error("#VALUE!");
			const totals = resolvers.conditional({
				measure,
				conditions: conditions.map((condition) => ({ column: condition.range.wholeColumns.start, criterion: String(condition.criterion ?? "") })),
				sum: (values ?? conditions[0].range).wholeColumns.start,
				...(times.length ? { want: { times } } : {}),
				...(sheet ? { sheet } : {}),
			});
			// The resolver may hand back loaded values when the whole column is not totalled.
			if (totals.cells) return conditionalResult(measure, totals.cells.map((cells, index) => ({ range: cells, criterion: conditions[index].criterion })), multiplied(totals));
			if (measure === "count") return totals.rows;
			if (measure === "sum") return totals.sum || 0;
			// MAXIFS and MINIFS are 0 when no number meets the conditions.
			if (measure === "max") return totals.numbers ? totals.maximum : 0;
			if (measure === "min") return totals.numbers ? totals.minimum : 0;
			if (!totals.numbers) throw new Error("#DIV/0!");
			return totals.sum / totals.numbers;
		}
		return conditionalResult(measure, conditions, values);
	}

	// conditionalResult works a conditional aggregate out over loaded cells.
	function conditionalResult(measure, conditions, values) {
		const columns = conditions.map((condition) => ({ cells: listOf(condition.range), matches: criterionMatcher(condition.criterion) }));
		const sums = values === null || values === undefined ? null : listOf(values);
		const length = columns[0].cells.length;
		if (columns.some((column) => column.cells.length !== length) || (sums && sums.length !== length)) throw new Error("#VALUE!");
		let count = 0;
		let sum = 0;
		let numbers = 0;
		let maximum = -Infinity;
		let minimum = Infinity;
		// The fewest rows that one of the conditions leaves, where that is known.
		const places = columns.map((column) => placesEqual(column.cells, column.matches)).reduce((fewest, found) => (found && (!fewest || found.length < fewest.length) ? found : fewest), null);
		for (let step = 0; step < (places || columns[0].cells).length; step += 1) {
			const index = places ? places[step] : step;
			if (!columns.every((column) => column.matches(column.cells[index]))) continue;
			count += 1;
			if (!sums) continue;
			const value = sums[index];
			const number = value === null || value === "" ? NaN : Number(value);
			if (Number.isFinite(number)) { sum += number; numbers += 1; maximum = Math.max(maximum, number); minimum = Math.min(minimum, number); }
		}
		if (measure === "count") return count;
		if (measure === "sum") return sum;
		if (measure === "max") return numbers ? maximum : 0;
		if (measure === "min") return numbers ? minimum : 0;
		if (!numbers) throw new Error("#DIV/0!");
		return sum / numbers;
	}

	// multiplied is loaded sums times their loaded factors, cell by cell;
	// text and blanks leave a row with nothing to add.
	function multiplied({ sums, factors }) {
		if (!factors?.length) return sums;
		const lists = [sums, ...factors].map(listOf);
		return lists[0].map((_, index) => lists.reduce((product, list) => {
			const value = list[index];
			if (typeof value === "string" && value.startsWith("#")) throw new Error(value);
			return product === null || value === null || value === "" || typeof value === "boolean" || !Number.isFinite(Number(value)) ? null : product * Number(value);
		}, 1));
	}

	// wholeProduct is the sum of whole columns multiplied row by row, as
	// SUMPRODUCT(E:E, F:F) and SUM(E:E*F:F) are, totalled where the data lives.
	function wholeProduct(ranges, resolvers) {
		const [first, ...rest] = ranges;
		if (!resolvers.conditional || ranges.some((range) => range.wholeColumns.start !== range.wholeColumns.end || range.sheet !== first.sheet)) throw new Error("#VALUE!");
		const totals = resolvers.conditional({ conditions: [], sum: first.wholeColumns.start, want: { times: rest.map((range) => range.wholeColumns.start) }, ...(first.sheet ? { sheet: first.sheet } : {}) });
		if (totals.cells) return formulaFunction("SUM", [multiplied(totals)]);
		return totals.sum || 0;
	}

	const lookupFunctions = ["XLOOKUP", "VLOOKUP", "HLOOKUP", "MATCH", "XMATCH", "INDEX"];
	// How spread out the numbers are: of a sample (.S) or of everything there is
	// (.P). They need the squared distances from the average with the totals.
	const spreadFunctions = ["STDEV.S", "STDEV.P", "VAR.S", "VAR.P"];
	// The aggregates that may total a whole column where its data lives.
	const wholeAggregates = ["SUM", "AVERAGE", "MIN", "MAX", "COUNT", "COUNTA", "COUNTUNIQUE", ...spreadFunctions];
	// What an aggregate wants of the totals besides the usual figures, as the
	// resolvers' last argument: nothing, their spread, or how many are different.
	const listNames = ["UNIQUE", "SORT", "SORTBY", "FILTER", "TAKE", "CHOOSECOLS"];
	// The figures that may be had of a list's every row (=SUM(TAKE(...)),
	// =ROWS(A1#)), and no other function reads one.
	const listAggregates = ["SUM", "AVERAGE", "MIN", "MAX", "COUNT", "COUNTA", "ROWS", "MEDIAN", "PERCENTILE", "QUARTILE", "LARGE", "SMALL", "STDEV.S", "STDEV.P", "VAR.S", "VAR.P"];
	// What may be worked out from the rows a FILTER or IF keeps.
	const arrayAggregates = ["SUM", "AVERAGE", "MIN", "MAX", "COUNT", "COUNTA", "MEDIAN", "PERCENTILE", "QUARTILE", "LARGE", "SMALL", ...spreadFunctions];
	const wantOf = (name) => (spreadFunctions.includes(name) ? [{ spread: true }] : name === "COUNTUNIQUE" ? [{ distinct: true }] : []);

	// wholeSheetAggregate is such an aggregate of one whole column of another
	// worksheet's table (=SUM(Targets!C:C)), totalled where that table lives, as
	// SUMIFS with no conditions is.
	function wholeSheetAggregate(name, args, resolvers) {
		const [range] = args;
		if (args.length !== 1 || range.wholeColumns.start !== range.wholeColumns.end || !resolvers.conditional) throw new Error("#VALUE!");
		const [want] = wantOf(name);
		const totals = resolvers.conditional({ conditions: [], sum: range.wholeColumns.start, ...(want ? { want } : {}), ...(range.sheet ? { sheet: range.sheet } : {}) });
		if (name === "COUNTA" || want) return formulaFunction(name, [totals.cells ? totals.sums : { totals }]);
		const numbers = totals.numbers || 0;
		if (name === "COUNT") return numbers;
		if (name === "SUM") return totals.sum || 0;
		if (name === "MAX") return numbers ? totals.maximum : 0;
		if (name === "MIN") return numbers ? totals.minimum : 0;
		if (!numbers) throw new Error("#DIV/0!");
		return totals.sum / numbers;
	}
	const isWhole = (value) => Boolean(value && typeof value === "object" && !Array.isArray(value) && value.wholeColumns);

	// The functions that pick a value by its place among a column's numbers. A
	// range past the loaded rows is worked out where the data lives, once the
	// place wanted is known (the share of the numbers at or below it, or its
	// count from an end), so its argument waits: at(want) is its cells, or the
	// answer as totals, and cells() only its cells.
	const placeFunctions = ["MEDIAN", "PERCENTILE", "QUARTILE", "LARGE", "SMALL"];
	const waiting = (value) => Boolean(value && typeof value === "object" && typeof value.at === "function" && !Array.isArray(value));

	// wantedPlace is that place, checked: a share from 0 to 1, or { nth, largest }.
	function wantedPlace(name, k) {
		if (name === "LARGE" || name === "SMALL") {
			const nth = Math.ceil(toNumber(k));
			if (!Number.isFinite(nth) || nth < 1) throw new Error("#NUM!");
			return { nth, largest: name === "LARGE" };
		}
		const share = name === "MEDIAN" ? 0.5 : name === "PERCENTILE" ? toNumber(k) : Math.trunc(toNumber(k)) / 4;
		if (!(share >= 0 && share <= 1)) throw new Error("#NUM!");
		return share;
	}

	function placeFunction(name, args, resolvers) {
		const [range, k] = args;
		if (args.length !== (name === "MEDIAN" ? 1 : 2) || !waiting(range)) return formulaFunction(name, args.map((value) => (waiting(value) ? value.cells() : value)));
		const want = wantedPlace(name, k);
		let answer = range.at(want);
		if (isWhole(answer)) {
			if (answer.wholeColumns.start !== answer.wholeColumns.end || !resolvers.conditional) throw new Error("#VALUE!");
			answer = resolvers.conditional({ conditions: [], sum: answer.wholeColumns.start, want, ...(answer.sheet ? { sheet: answer.sheet } : {}) });
			if (answer.cells) answer = answer.sums;
			else answer = { totals: answer };
		}
		if (!answer?.totals) return formulaFunction(name, name === "MEDIAN" ? [answer] : [answer, k]);
		const [value] = want.nth ? [answer.totals.nthNumber] : answer.totals.percentiles || [];
		if (typeof value !== "number") throw new Error("#NUM!");
		if (answer.totals.percentilesApproximate) resolvers.approximate?.(answer.totals);
		return value;
	}
	const columnLetters = (index) => { let letters = ""; for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters; return letters; };
	const columnIndex = (letters) => [...letters].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0) - 1;
	const lookupError = (value) => { if (typeof value === "string" && value.startsWith("#")) throw new Error(value); };

	// approximatePosition is MATCH's 1 and -1 and VLOOKUP's TRUE over values
	// sorted ascending (1) or descending (-1): the last position before the
	// order passes the value, or -1.
	function approximatePosition(values, value, order) {
		let found = -1;
		for (let index = 0; index < values.length; index += 1) {
			const cell = values[index];
			if (cell === null || cell === "") continue;
			if (compare(cell, value, order === 1 ? "<=" : ">=")) found = index;
			else break;
		}
		return found;
	}

	// wholePosition is MATCH's and XMATCH's answer over a whole column: the
	// place of the first row (or with `last`, the last) whose column equals the
	// value, in the order that sheet shows, counted from 1.
	function wholePosition(resolvers, column, value, sheet, last) {
		if (!resolvers.lookup) throw new Error("#VALUE!");
		const answer = resolvers.lookup({ column, value, returns: [column], position: true, ...(last ? { last: true } : {}), ...(sheet ? { sheet } : {}) });
		if (answer.cells) {
			const index = firstEqual(answer.cells, value, { last });
			if (index < 0) throw new Error("#N/A");
			return index + 1;
		}
		if (!answer.found) throw new Error("#N/A");
		if (!answer.position) refuse(resolvers, "cannot number the rows of that table.", "Use =COUNTIF for whether the value is there, or XLOOKUP for another column of its row.");
		return answer.position;
	}

	// wholeLookup asks the resolver for the first row of the table whose
	// column equals the value. The resolver may hand back the loaded cells
	// instead ({ cells, returns }) when the whole table is not searched.
	function wholeLookup(resolvers, column, value, returnColumn, sheet) {
		if (!resolvers.lookup) throw new Error("#VALUE!");
		const answer = resolvers.lookup({ column, value, returns: [returnColumn], ...(sheet ? { sheet } : {}) });
		if (answer.cells) {
			const index = firstEqual(answer.cells, value);
			return index < 0 ? { found: false } : { found: true, value: answer.returns[0][index] };
		}
		return answer.found ? { found: true, value: answer.values[0] } : { found: false };
	}

	// A MATCH over a whole column, standing by itself as INDEX's row, waits for
	// INDEX to say which column's value is wanted: the two together are the
	// lookup that XLOOKUP is, and the position alone is never worked out.
	const isMatched = (value) => Boolean(value && typeof value === "object" && value.matched);

	// wholeIndex is INDEX over whole columns too large to read as cells.
	function wholeIndex({ wholeColumns, sheet, sheetName }, row, columnNumber, resolvers) {
		const column = columnNumber === undefined ? 1 : Math.trunc(toNumber(columnNumber));
		if (!(column >= 1)) throw new Error("#VALUE!");
		const [first, last] = [wholeColumns.start, wholeColumns.end].map(columnIndex).sort((left, right) => left - right);
		if (first + column - 1 > last) throw new Error("#REF!");
		const letters = columnLetters(first + column - 1);
		if (isMatched(row)) {
			// Both columns are of one table: a row found in one has no place in another.
			if (row.matched.sheet !== sheet) refuse(resolvers, "matches a value on one sheet and reads the column of another; across whole columns both are of the same table.");
			const answer = wholeLookup(resolvers, row.matched.column, row.matched.value, letters, sheet);
			if (!answer.found) throw new Error("#N/A");
			return answer.value;
		}
		const number = Math.trunc(toNumber(row));
		if (!(number >= 1)) throw new Error("#VALUE!");
		if (!sheetName && resolvers.reference) return resolvers.reference(`${letters}${number}`);
		if (!sheetName || !resolvers.sheetReference) throw new Error("#REF!");
		return resolvers.sheetReference(sheetName, `${letters}${number}`);
	}

	// refuse is a #VALUE! for what a function does not do, said to the resolvers
	// where they keep why a formula failed.
	function refuse(resolvers, summary, detail = "") {
		resolvers.refused?.({ summary, detail });
		throw new Error("#VALUE!");
	}

	const severalColumns = (resolvers) => refuse(resolvers, "asks XLOOKUP to return several columns, and a cell holds one value.", "Typed as the whole formula on a blank sheet it fills the cells to its right, one column each; inside another formula return one column.");

	// lookupFunction is XLOOKUP, VLOOKUP, HLOOKUP, MATCH and XMATCH. Ranges
	// arrive as loaded values with their width, or as whole columns
	// ({ wholeColumns }), which the resolver looks up across the table: exact
	// matches only. Where MATCH stands as INDEX's row (`inIndex`), the two are
	// one lookup, and no position is worked out. Inside ISNUMBER or ISNA
	// (`exists`) only whether the value is there is asked.
	function lookupFunction(name, args, resolvers, { inIndex = false, exists = false } = {}) {
		if (name === "XLOOKUP") {
			if (args.length < 3 || args.length > 6) throw new Error("#FORMULA!");
			const [value, within, returned, notFound, matchMode = 0, searchMode = 1] = args;
			lookupError(value);
			if (toNumber(matchMode) !== 0) refuse(resolvers, "asks XLOOKUP for the next smaller or larger value, or for a wildcard; it finds exact matches only.", "Leave the match mode out, or make it 0.");
			const direction = toNumber(searchMode);
			if (direction !== 1 && direction !== -1) refuse(resolvers, "asks XLOOKUP for a binary search; it searches from the first row (1) or the last (-1).");
			const missing = () => { if (args.length >= 4) return notFound; throw new Error("#N/A"); };
			if (isWhole(within) || isWhole(returned)) {
				if (direction !== 1) refuse(resolvers, "searches whole columns from the last row up; across a whole table XLOOKUP finds the first match only.", "Sort the table the other way round, or use a range of rows.");
				if (!isWhole(within) || !isWhole(returned)) throw new Error("#VALUE!");
				if (returned.wholeColumns.start !== returned.wholeColumns.end) severalColumns(resolvers);
				if (within.wholeColumns.start !== within.wholeColumns.end) throw new Error("#VALUE!");
				// Both columns are of one table: a row found in one has no place in another.
				if (within.sheet !== returned.sheet) throw new Error("#VALUE!");
				const answer = wholeLookup(resolvers, within.wholeColumns.start, value, returned.wholeColumns.start, within.sheet);
				return answer.found ? answer.value : missing();
			}
			const cells = listOf(within);
			const values = listOf(returned);
			if ((returned.width ?? 1) > 1 && returned.width !== values.length && values.length === cells.length * returned.width) severalColumns(resolvers);
			if (values.length !== cells.length || (within.width ?? 1) !== 1 && within.width !== cells.length) throw new Error("#VALUE!");
			const index = firstEqual(cells, value, { last: direction === -1 });
			return index < 0 ? missing() : values[index];
		}
		if (name === "INDEX") {
			// INDEX(range, row, [column]): the cell at that row and column of the
			// range, counted from 1. A single row or column takes one number.
			if (args.length < 2 || args.length > 3) throw new Error("#FORMULA!");
			const [within, rowNumber, columnNumber] = args;
			if (isWhole(within)) return wholeIndex(within, rowNumber, columnNumber, resolvers);
			if (isMatched(rowNumber)) refuse(resolvers, "looks for the row in a whole column and reads it from a range.", "Use whole columns for both, or ranges of the same rows.");
			const cells = listOf(within);
			const width = within?.width ?? 1;
			const height = cells.length / width;
			let row = Math.trunc(toNumber(rowNumber));
			let column = columnNumber === undefined ? 1 : Math.trunc(toNumber(columnNumber));
			if (columnNumber === undefined && height === 1) [row, column] = [1, row];
			if (row < 1 || column < 1) throw new Error("#VALUE!");
			// Past the last part of a split text there is nothing, not a lost cell.
			if (row > height || column > width) throw new Error(within.parts ? "#N/A" : "#REF!");
			return cells[(row - 1) * width + column - 1];
		}
		if (name === "VLOOKUP") {
			if (args.length < 3 || args.length > 4) throw new Error("#FORMULA!");
			const [value, table, columnNumber, approximate = true] = args;
			lookupError(value);
			const offset = Math.trunc(toNumber(columnNumber)) - 1;
			if (offset < 0) throw new Error("#VALUE!");
			const exact = approximate === false || approximate === 0 || String(approximate).toUpperCase() === "FALSE";
			if (isWhole(table)) {
				const first = columnIndex(table.wholeColumns.start);
				if (first + offset > columnIndex(table.wholeColumns.end)) throw new Error("#REF!");
				// Across the whole table only an exact match can be looked for.
				if (!exact) refuse(resolvers, "looks for the nearest value in whole columns; across a whole table VLOOKUP finds exact matches only.", "Add FALSE as its last argument.");
				const answer = wholeLookup(resolvers, table.wholeColumns.start, value, columnLetters(first + offset), table.sheet);
				if (!answer.found) throw new Error("#N/A");
				return answer.value;
			}
			const cells = listOf(table);
			const width = table.width ?? 1;
			if (offset >= width) throw new Error("#REF!");
			const row = exact ? firstEqual(cells, value, { width }) : approximatePosition(cells.filter((_, index) => index % width === 0), value, 1);
			if (row < 0) throw new Error("#N/A");
			return cells[row * width + offset];
		}
		if (name === "HLOOKUP") {
			// VLOOKUP turned: the value is looked for along the first row, and the
			// answer is that many rows down its column.
			if (args.length < 3 || args.length > 4) throw new Error("#FORMULA!");
			const [value, table, rowNumber, approximate = true] = args;
			lookupError(value);
			if (isWhole(table)) refuse(resolvers, "looks along the first row of whole columns; a table's columns have no row of headings to look in.", "Use a range of rows, such as B1:M5, or XLOOKUP over whole columns.");
			const offset = Math.trunc(toNumber(rowNumber)) - 1;
			if (offset < 0) throw new Error("#VALUE!");
			const cells = listOf(table);
			const width = table.width ?? 1;
			if (offset >= cells.length / width) throw new Error("#REF!");
			const headings = cells.slice(0, width);
			const exact = approximate === false || approximate === 0 || String(approximate).toUpperCase() === "FALSE";
			const column = exact ? firstEqual(headings, value) : approximatePosition(headings, value, 1);
			if (column < 0) throw new Error("#N/A");
			return cells[offset * width + column];
		}
		// XMATCH is MATCH that matches exactly unless told otherwise.
		let [value, within, matchType = 1] = args;
		let last = false;
		if (name === "XMATCH") {
			if (args.length < 2 || args.length > 4) throw new Error("#FORMULA!");
			const [, , matchMode = 0, searchMode = 1] = args;
			if (toNumber(matchMode) !== 0) refuse(resolvers, "asks XMATCH for the next smaller or larger value, or for a wildcard; it finds exact matches only.", "Leave the match mode out, or make it 0.");
			if (Math.abs(toNumber(searchMode)) !== 1) refuse(resolvers, "asks XMATCH for a binary search; it searches from the first row (1) or the last (-1).");
			matchType = 0;
			last = toNumber(searchMode) === -1;
		} else if (args.length < 2 || args.length > 3) throw new Error("#FORMULA!");
		lookupError(value);
		if (isWhole(within)) {
			const exact = Math.sign(toNumber(matchType)) === 0 && within.wholeColumns.start === within.wholeColumns.end;
			if (inIndex && !last && exact) return { matched: { value, column: within.wholeColumns.start, sheet: within.sheet } };
			if (inIndex) refuse(resolvers, `asks ${name} for the nearest value in a whole column, or the last; across a whole table it finds the first exact match in one column only.`, name === "MATCH" ? "Make MATCH's last argument 0." : "Leave out XMATCH's match and search modes.");
			if (!exact) refuse(resolvers, `asks ${name} for the nearest value in a whole column; across a whole table it finds exact matches in one column only.`, "Make MATCH's last argument 0.");
			// Whether it is there needs no order, so no place is asked for.
			if (exists) {
				if (!wholeLookup(resolvers, within.wholeColumns.start, value, within.wholeColumns.start, within.sheet).found) throw new Error("#N/A");
				return 1;
			}
			return wholePosition(resolvers, within.wholeColumns.start, value, within.sheet, last);
		}
		const cells = listOf(within);
		if ((within.width ?? 1) !== 1 && within.width !== cells.length) throw new Error("#N/A");
		const type = Math.sign(toNumber(matchType));
		const position = type === 0 ? firstEqual(cells, value, { last }) : approximatePosition(cells, value, type);
		if (position < 0) throw new Error("#N/A");
		return position + 1;
	}

	// numbersOf is the numbers among values, ranges included; blanks and text are left out.
	function numbersOf(args) {
		return args.flat(Infinity).filter((value) => value !== null && value !== "" && typeof value !== "boolean" && Number.isFinite(Number(value))).map(Number);
	}

	// roundTo rounds a number to digits places: "up" away from zero, "down" toward it.
	// A scaled number within a few units of float error of a whole number counts as that
	// number, so 1.1 * 100 (110.00000000000001) rounds up to 110 and 0.1 + 0.2 counts as 0.3.
	function roundTo(number, digits, direction) {
		if (digits < -308) throw new Error("#NUM!");
		const places = Math.min(308, digits);
		const scale = (value) => (places >= 0 ? value * 10 ** places : value / 10 ** -places);
		const unscale = (value) => (places >= 0 ? value / 10 ** places : value * 10 ** -places);
		let scaled = scale(Math.abs(number));
		// Past 2^53 a double holds no digits at that place: the number is already rounded there.
		if (scaled >= Number.MAX_SAFE_INTEGER) return number;
		const nearest = Math.round(scaled);
		if (nearest !== 0 && Math.abs(scaled - nearest) <= 4 * Number.EPSILON * scaled) scaled = nearest;
		const result = Math.sign(number) * unscale(direction === "up" ? Math.ceil(scaled) : Math.floor(scaled));
		if (!Number.isFinite(result)) throw new Error("#NUM!");
		return result;
	}

	// toStep is FLOOR or CEILING to a multiple of a step, as a spreadsheet works
	// them out: a step of 0 has no multiples, and one below 0 is for numbers
	// below 0, turned round. How many steps there are is read to 9 decimals, so
	// that 0.3 is 3 steps of 0.1, as in the warehouse.
	function toStep(name, number, size) {
		if (size === 0) {
			if (name === "FLOOR" && number !== 0) throw new Error("#DIV/0!");
			return 0;
		}
		if (size < 0 && number > 0) throw new Error("#NUM!");
		const steps = number / size;
		const nearest = Math.round(steps);
		const whole = Math.abs(steps - nearest) < 5e-10 ? nearest : name === "FLOOR" ? Math.floor(steps) : Math.ceil(steps);
		return Number((whole * size).toPrecision(15)) + 0;
	}

	// weekdaysBefore counts the Mondays to Fridays from Monday 1970-01-05 up to a day (not counting it).
	function weekdaysBefore(stamp) {
		const days = Math.round((stamp - Date.UTC(1970, 0, 5)) / 86400000);
		const weeks = Math.floor(days / 7);
		return weeks * 5 + Math.min(days - weeks * 7, 5);
	}

	// The other names spreadsheets also accept for the same functions.
	const functionAliases = { "RANK.EQ": "RANK", "PERCENTILE.INC": "PERCENTILE", "QUARTILE.INC": "QUARTILE", "PERCENTRANK.INC": "PERCENTRANK", STDEV: "STDEV.S", STDEVP: "STDEV.P", VAR: "VAR.S", VARP: "VAR.P", REGEXTEST: "REGEXMATCH" };

	// sortedNumbers is the numbers of a range, smallest first; none is #NUM!.
	function sortedNumbers(values) {
		const numbers = numbersOf([values]).sort((a, b) => a - b);
		if (!numbers.length) throw new Error("#NUM!");
		return numbers;
	}

	// percentileOf interpolates between the two nearest values, as PERCENTILE.INC does.
	function percentileOf(numbers, fraction) {
		if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) throw new Error("#NUM!");
		const at = (numbers.length - 1) * fraction;
		const below = Math.floor(at);
		return below + 1 < numbers.length ? numbers[below] + (at - below) * (numbers[below + 1] - numbers[below]) : numbers[below];
	}

	// rankingFunction is RANK, LARGE, SMALL, PERCENTILE, QUARTILE and
	// PERCENTRANK over a range of cells, or undefined for another name.
	function rankingFunction(name, args) {
		if (name === "RANK") {
			if (args.length < 2 || args.length > 3) throw new Error("#FORMULA!");
			const value = toNumber(args[0]);
			const numbers = numbersOf([args[1]]);
			if (!numbers.includes(value)) throw new Error("#N/A");
			const ascending = args.length === 3 && toNumber(args[2]) !== 0;
			return 1 + numbers.filter((number) => (ascending ? number < value : number > value)).length;
		}
		if (name === "LARGE" || name === "SMALL") {
			if (args.length !== 2) throw new Error("#FORMULA!");
			const numbers = sortedNumbers(args[0]);
			const k = Math.ceil(toNumber(args[1]));
			if (!Number.isFinite(k) || k < 1 || k > numbers.length) throw new Error("#NUM!");
			return name === "SMALL" ? numbers[k - 1] : numbers[numbers.length - k];
		}
		if (name === "PERCENTILE") {
			if (args.length !== 2) throw new Error("#FORMULA!");
			return percentileOf(sortedNumbers(args[0]), toNumber(args[1]));
		}
		if (name === "QUARTILE") {
			if (args.length !== 2) throw new Error("#FORMULA!");
			const quart = Math.trunc(toNumber(args[1]));
			if (!(quart >= 0 && quart <= 4)) throw new Error("#NUM!");
			return percentileOf(sortedNumbers(args[0]), quart / 4);
		}
		if (name === "PERCENTRANK") {
			if (args.length < 2 || args.length > 3) throw new Error("#FORMULA!");
			const numbers = sortedNumbers(args[0]);
			const value = toNumber(args[1]);
			const digits = args.length === 3 ? Math.trunc(toNumber(args[2])) : 3;
			if (!(digits >= 1)) throw new Error("#NUM!");
			if (!Number.isFinite(value) || value < numbers[0] || value > numbers.at(-1)) throw new Error("#N/A");
			if (numbers.length === 1) return 1;
			const below = (number) => numbers.filter((other) => other < number).length;
			let rank;
			if (numbers.includes(value)) rank = below(value) / (numbers.length - 1);
			else {
				const upper = numbers.find((number) => number > value);
				const lower = numbers.filter((number) => number < value).at(-1);
				const lowerRank = below(lower) / (numbers.length - 1);
				const upperRank = below(upper) / (numbers.length - 1);
				rank = lowerRank + ((value - lower) / (upper - lower)) * (upperRank - lowerRank);
			}
			// Cut, not rounded, to the digits asked for, as a spreadsheet does.
			const scale = 10 ** digits;
			return Math.floor(rank * scale + 1e-9) / scale;
		}
		return undefined;
	}

	const takes = (args, least, most = least) => { if (args.length < least || args.length > most) throw new Error("#FORMULA!"); };
	const finite = (number) => { if (!Number.isFinite(number)) throw new Error("#NUM!"); return number; };
	const errorCode = (value) => (value instanceof Caught ? value.code : typeof value === "string" && /^#(DIV\/0!|VALUE!|REF!|N\/A|NUM!|NAME\?|CALC!|SPILL!|CYCLE!|LOOKUP!)$/.test(value) ? value : "");

	// pairedNumbers are the places where both ranges hold a number, as
	// CORREL, SLOPE and their kin take them.
	function pairedNumbers(first, second) {
		const [left, right] = [listOf(first), listOf(second)];
		if (left.length !== right.length) throw new Error("#N/A");
		const number = (value) => (value !== null && value !== "" && typeof value !== "boolean" && Number.isFinite(Number(value)) ? Number(value) : null);
		return left.map((value, index) => [number(value), number(right[index])]).filter(([a, b]) => a !== null && b !== null);
	}

	// fit is the least-squares line through pairs of (y, x).
	function fit(known, wanted) {
		const pairs = pairedNumbers(known, wanted);
		if (pairs.length < 2) throw new Error("#DIV/0!");
		const meanY = pairs.reduce((total, [y]) => total + y, 0) / pairs.length;
		const meanX = pairs.reduce((total, [, x]) => total + x, 0) / pairs.length;
		let xx = 0;
		let yy = 0;
		let xy = 0;
		for (const [y, x] of pairs) { xx += (x - meanX) ** 2; yy += (y - meanY) ** 2; xy += (x - meanX) * (y - meanY); }
		return { meanX, meanY, xx, yy, xy };
	}

	// cashFlows is the present value of numbers paid at the end of each period.
	const presentValue = (rate, flows) => flows.reduce((total, flow, index) => total + flow / (1 + rate) ** (index + 1), 0);

	// internalRate is the rate at which flows, the first one now, are worth
	// nothing: found by Newton's method from the guess, then by halving.
	function internalRate(flows, guess) {
		if (!flows.some((flow) => flow > 0) || !flows.some((flow) => flow < 0)) throw new Error("#NUM!");
		const worth = (rate) => flows.reduce((total, flow, index) => total + flow / (1 + rate) ** index, 0);
		let rate = guess;
		for (let step = 0; step < 50; step += 1) {
			const value = worth(rate);
			const slope = (worth(rate + 1e-7) - value) / 1e-7;
			const next = rate - value / slope;
			if (!Number.isFinite(next) || next <= -1) break;
			if (Math.abs(next - rate) < 1e-10) return next;
			rate = next;
		}
		let [low, high] = [-0.999999, 1e6];
		if (Math.sign(worth(low)) === Math.sign(worth(high))) throw new Error("#NUM!");
		for (let step = 0; step < 300; step += 1) {
			const middle = (low + high) / 2;
			if (Math.sign(worth(middle)) === Math.sign(worth(low))) low = middle;
			else high = middle;
		}
		return (low + high) / 2;
	}

	// The future value of a payment plan: the loan functions share it.
	function annuity(rate, periods, payment, present, type) {
		if (rate === 0) return -(present + payment * periods);
		const grown = (1 + rate) ** periods;
		return -(present * grown + payment * (1 + rate * type) * (grown - 1) / rate);
	}

	// moreFunctions are the cell functions below, or undefined for another name.
	function moreFunction(name, args) {
		const one = () => { takes(args, 1); return toNumber(args[0]); };
		switch (name) {
		case "SQRT": { const number = one(); if (number < 0) throw new Error("#NUM!"); return Math.sqrt(number); }
		case "EXP": return finite(Math.exp(one()));
		case "LN": { const number = one(); if (number <= 0) throw new Error("#NUM!"); return Math.log(number); }
		case "LOG10": { const number = one(); if (number <= 0) throw new Error("#NUM!"); return Math.log10(number); }
		case "LOG": {
			takes(args, 1, 2);
			const [number, base] = [toNumber(args[0]), args.length === 2 ? toNumber(args[1]) : 10];
			if (number <= 0 || base <= 0) throw new Error("#NUM!");
			if (base === 1) throw new Error("#DIV/0!");
			return Math.log(number) / Math.log(base);
		}
		case "PI": takes(args, 0); return Math.PI;
		case "NA": takes(args, 0); throw new Error("#N/A");
		case "TRUNC": takes(args, 1, 2); return roundTo(toNumber(args[0]), args.length === 2 ? Math.trunc(toNumber(args[1])) : 0, "down");
		case "MROUND": {
			takes(args, 2);
			const [number, step] = args.map(toNumber);
			if (number * step < 0) throw new Error("#NUM!");
			return step === 0 ? 0 : Number((Math.round(number / step + 1e-9) * step).toPrecision(15));
		}
		case "QUOTIENT": {
			takes(args, 2);
			const [number, by] = args.map(toNumber);
			if (by === 0) throw new Error("#DIV/0!");
			return Math.trunc(number / by);
		}
		case "PRODUCT": {
			const numbers = numbersOf(args);
			return numbers.length ? finite(numbers.reduce((total, number) => total * number, 1)) : 0;
		}
		case "GEOMEAN": {
			const numbers = numbersOf(args);
			if (!numbers.length || numbers.some((number) => number <= 0)) throw new Error("#NUM!");
			return Math.exp(numbers.reduce((total, number) => total + Math.log(number), 0) / numbers.length);
		}
		case "MODE": case "MODE.SNGL": {
			const counts = new Map();
			for (const number of numbersOf(args)) counts.set(number, (counts.get(number) || 0) + 1);
			const [best, times] = [...counts].reduce((found, each) => (each[1] > found[1] ? each : found), [0, 1]);
			if (times < 2) throw new Error("#N/A");
			return best;
		}
		case "RANK.AVG": {
			takes(args, 2, 3);
			const value = toNumber(args[0]);
			const numbers = numbersOf([args[1]]);
			if (!numbers.includes(value)) throw new Error("#N/A");
			const ascending = args.length === 3 && toNumber(args[2]) !== 0;
			const ahead = numbers.filter((number) => (ascending ? number < value : number > value)).length;
			return ahead + (numbers.filter((number) => number === value).length + 1) / 2;
		}
		case "CORREL": { takes(args, 2); const { xx, yy, xy } = fit(args[0], args[1]); if (!xx || !yy) throw new Error("#DIV/0!"); return xy / Math.sqrt(xx * yy); }
		case "SLOPE": { takes(args, 2); const { xx, xy } = fit(args[0], args[1]); if (!xx) throw new Error("#DIV/0!"); return xy / xx; }
		case "INTERCEPT": { takes(args, 2); const { meanX, meanY, xx, xy } = fit(args[0], args[1]); if (!xx) throw new Error("#DIV/0!"); return meanY - (xy / xx) * meanX; }
		case "FORECAST": case "FORECAST.LINEAR": {
			takes(args, 3);
			const { meanX, meanY, xx, xy } = fit(args[1], args[2]);
			if (!xx) throw new Error("#DIV/0!");
			return meanY + (xy / xx) * (toNumber(args[0]) - meanX);
		}
		case "NPV": {
			if (args.length < 2) throw new Error("#FORMULA!");
			const rate = toNumber(args[0]);
			if (rate === -1) throw new Error("#DIV/0!");
			return finite(presentValue(rate, numbersOf(args.slice(1))));
		}
		case "IRR": takes(args, 1, 2); return internalRate(numbersOf([args[0]]), args.length === 2 ? toNumber(args[1]) : 0.1);
		case "PMT": case "PV": case "FV": {
			takes(args, 3, 5);
			const [rate, periods, third, fourth = 0, type = 0] = args.map(toNumber);
			const due = type ? 1 : 0;
			if (!periods) throw new Error("#NUM!");
			if (name === "FV") return finite(annuity(rate, periods, third, fourth, due));
			const grown = (1 + rate) ** periods;
			const paid = rate === 0 ? periods : (1 + rate * due) * (grown - 1) / rate;
			if (name === "PV") return finite(rate === 0 ? -(fourth + third * periods) : -(fourth + third * paid) / grown);
			return finite(-(third * (rate === 0 ? 1 : grown) + fourth) / paid);
		}
		case "ISNA": takes(args, 1); return errorCode(args[0]) === "#N/A";
		case "ISERR": takes(args, 1); return errorCode(args[0]) !== "" && errorCode(args[0]) !== "#N/A";
		case "ISERROR": takes(args, 1); return errorCode(args[0]) !== "" || args[0] instanceof Caught;
		case "IFNA": {
			takes(args, 2);
			if (errorCode(args[0]) === "#N/A") return args[1];
			if (args[0] instanceof Caught) throw new Error(args[0].code);
			return args[0];
		}
		case "ISTEXT": takes(args, 1); return typeof args[0] === "string" && args[0] !== "" && !isDateText(args[0]) && !errorCode(args[0]);
		case "ISEVEN": case "ISODD": return (Math.abs(Math.trunc(one())) % 2 === 0) === (name === "ISEVEN");
		case "XOR": {
			if (!args.length) throw new Error("#FORMULA!");
			const values = args.flatMap((arg) => (Array.isArray(arg) ? arg.flat(Infinity).filter((value) => !isBlank(value)) : [arg]));
			return values.filter((value) => String(value).toUpperCase() !== "FALSE" && value !== "0" && Boolean(value)).length % 2 === 1;
		}
		case "EXACT": takes(args, 2); return String(args[0] ?? "") === String(args[1] ?? "");
		case "CONCATENATE": return args.map((value) => String(value ?? "")).join("");
		case "REPT": {
			takes(args, 2);
			const count = Math.trunc(toNumber(args[1]));
			const text = String(args[0] ?? "");
			if (count < 0 || text.length * count > 32767) throw new Error("#VALUE!");
			return text.repeat(count);
		}
		case "REPLACE": {
			takes(args, 4);
			const characters = Array.from(String(args[0] ?? ""));
			const [start, count] = [Math.trunc(toNumber(args[1])), Math.trunc(toNumber(args[2]))];
			if (start < 1 || count < 0) throw new Error("#VALUE!");
			return characters.slice(0, start - 1).join("") + String(args[3] ?? "") + characters.slice(start - 1 + count).join("");
		}
		case "SEARCH": {
			// As FIND, ignoring case, with * and ? as any characters and ~ before one for itself.
			takes(args, 2, 3);
			const within = String(args[1] ?? "");
			const from = args.length === 3 ? Math.trunc(toNumber(args[2])) : 1;
			if (from < 1 || from > within.length + 1) throw new Error("#VALUE!");
			const wanted = String(args[0] ?? "");
			let pattern = "";
			for (let index = 0; index < wanted.length; index += 1) {
				const character = wanted[index];
				const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
				if (character === "~" && "*?~".includes(wanted[index + 1] ?? "")) pattern += literal(wanted[++index]);
				else pattern += character === "*" ? "[\\s\\S]*?" : character === "?" ? "[\\s\\S]" : literal(character);
			}
			const found = new RegExp(pattern, "i").exec(within.slice(from - 1));
			if (!found) throw new Error("#VALUE!");
			return found.index + from;
		}
		case "WORKDAY": {
			takes(args, 2, 3);
			const stamp = (value) => { const { year, month, day } = isoDate(value); return Date.UTC(year, month - 1, day) / 86400000; };
			let day = stamp(args[0]);
			let left = Math.trunc(toNumber(args[1]));
			if (Math.abs(left) > 100_000) throw new Error("#NUM!");
			const holidays = new Set((args.length === 3 ? [args[2]].flat(Infinity) : []).filter((value) => !isBlank(value)).map(stamp));
			const step = Math.sign(left);
			while (left) {
				day += step;
				const weekday = new Date(day * 86400000).getUTCDay();
				if (weekday !== 0 && weekday !== 6 && !holidays.has(day)) left -= step;
			}
			return dateFromDays(day);
		}
		case "COLUMNS": {
			takes(args, 1);
			const [range] = args;
			if (!Array.isArray(range)) throw new Error("#VALUE!");
			return range.width ?? 1;
		}
		default: return undefined;
		}
	}

	function formulaFunction(name, args) {
		const ranked = rankingFunction(name, args);
		if (ranked !== undefined) return ranked;
		const more = moreFunction(name, args);
		if (more !== undefined) return more;
		if (name === "TODAY") {
			if (args.length) throw new Error("#FORMULA!");
			const now = new Date();
			return formatISODate(now.getFullYear(), now.getMonth() + 1, now.getDate());
		}
		if (name === "MID") {
			if (args.length !== 3) throw new Error("#FORMULA!");
			const start = Math.trunc(toNumber(args[1]));
			const count = Math.trunc(toNumber(args[2]));
			if (start < 1 || count < 0) throw new Error("#VALUE!");
			return Array.from(String(args[0] ?? "")).slice(start - 1, start - 1 + count).join("");
		}
		if (name === "PROPER") {
			if (args.length !== 1) throw new Error("#FORMULA!");
			return properCase(args[0]);
		}
		if (name === "ROUNDUP" || name === "ROUNDDOWN") {
			if (args.length < 1 || args.length > 2) throw new Error("#FORMULA!");
			return roundTo(toNumber(args[0]), args.length === 2 ? Math.trunc(toNumber(args[1])) : 0, name === "ROUNDUP" ? "up" : "down");
		}
		if (name === "INT") {
			if (args.length !== 1) throw new Error("#FORMULA!");
			return Math.floor(toNumber(args[0]));
		}
		if (name === "ISNUMBER") {
			if (args.length !== 1) throw new Error("#FORMULA!");
			return typeof args[0] === "number" && Number.isFinite(args[0]);
		}
		if (name === "CHOOSE") {
			if (args.length < 2) throw new Error("#FORMULA!");
			const index = Math.trunc(toNumber(args[0]));
			if (index < 1 || index >= args.length) throw new Error("#VALUE!");
			return args[index];
		}
		if (name === "TEXTJOIN") {
			if (args.length < 3) throw new Error("#FORMULA!");
			const delimiter = String(args[0] ?? "");
			const skipEmpty = Boolean(args[1]) && String(args[1]).toUpperCase() !== "FALSE";
			const pieces = args.slice(2).flat(Infinity).map((value) => String(value ?? ""));
			return (skipEmpty ? pieces.filter((piece) => piece !== "") : pieces).join(delimiter);
		}
		if (name === "MEDIAN") {
			if (!args.length) throw new Error("#FORMULA!");
			const numbers = numbersOf(args).sort((a, b) => a - b);
			if (!numbers.length) throw new Error("#NUM!");
			const middle = Math.floor(numbers.length / 2);
			return numbers.length % 2 ? numbers[middle] : (numbers[middle - 1] + numbers[middle]) / 2;
		}
		if (name === "SUMPRODUCT") {
			if (!args.length) throw new Error("#FORMULA!");
			const lists = args.map((arg) => [arg].flat(Infinity));
			const width = (arg) => (Array.isArray(arg) ? arg.width ?? 1 : 1);
			if (lists.some((list, index) => list.length !== lists[0].length || width(args[index]) !== width(args[0]))) throw new Error("#VALUE!");
			let total = 0;
			for (let index = 0; index < lists[0].length; index += 1) {
				let product = 1;
				for (const list of lists) {
					const value = list[index];
					if (typeof value === "string" && value.startsWith("#")) throw new Error(value);
					// Text and blanks count as zero.
					product *= typeof value === "number" ? value : typeof value === "boolean" || value === null || value === "" || !Number.isFinite(Number(value)) ? 0 : Number(value);
				}
				total += product;
			}
			return total;
		}
		if (name === "NETWORKDAYS") {
			if (args.length < 2 || args.length > 3) throw new Error("#FORMULA!");
			const stamp = (value) => { const { year, month, day } = isoDate(value); return Date.UTC(year, month - 1, day); };
			const start = stamp(args[0]);
			const end = stamp(args[1]);
			const [from, to, sign] = end >= start ? [start, end, 1] : [end, start, -1];
			let count = weekdaysBefore(to + 86400000) - weekdaysBefore(from);
			const holidays = new Set();
			for (const holiday of args.length === 3 ? [args[2]].flat(Infinity) : []) {
				if (isBlank(holiday)) continue;
				const day = stamp(holiday);
				const weekday = new Date(day).getUTCDay();
				if (day >= from && day <= to && weekday !== 0 && weekday !== 6) holidays.add(day);
			}
			count -= holidays.size;
			return sign * count;
		}
		if (name === "SWITCH") {
			if (args.length < 3) throw new Error("#FORMULA!");
			for (let index = 1; index + 1 < args.length; index += 2) if (compare(args[0], args[index], "=")) return args[index + 1];
			return args.length % 2 === 0 ? args.at(-1) : "";
		}
		if (name === "DATE") {
			if (args.length !== 3) throw new Error("#FORMULA!");
			const [year, month, day] = args.map((value) => Math.trunc(toNumber(value)));
			const date = new Date(Date.UTC(2000, 0, 1));
			date.setUTCFullYear(year, month - 1, day);
			return formatISODate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
		}
		if (name === "WEEKDAY") {
			if (args.length < 1 || args.length > 2) throw new Error("#FORMULA!");
			const type = args.length === 2 ? toNumber(args[1]) : 1;
			if (![1, 2, 3].includes(type)) throw new Error("#NUM!");
			const { year, month, day } = isoDate(args[0]);
			const sunday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
			return type === 1 ? sunday + 1 : type === 2 ? ((sunday + 6) % 7) + 1 : (sunday + 6) % 7;
		}
		if (name === "WEEKNUM" || name === "ISOWEEKNUM") {
			if (name === "ISOWEEKNUM" ? args.length !== 1 : args.length < 1 || args.length > 2) throw new Error("#FORMULA!");
			const type = name === "ISOWEEKNUM" ? 21 : args.length === 2 ? toNumber(args[1]) : 1;
			if (![1, 2, 21].includes(type)) throw new Error("#NUM!");
			const { year, month, day } = isoDate(args[0]);
			return weekNumber(year, month, day, type);
		}
		if (name === "DAYS") {
			if (args.length !== 2) throw new Error("#FORMULA!");
			const stamp = (value) => { const { year, month, day } = isoDate(value); return Date.UTC(year, month - 1, day); };
			return Math.round((stamp(args[0]) - stamp(args[1])) / 86400000);
		}
		if (name === "DATEDIF") {
			if (args.length !== 3) throw new Error("#FORMULA!");
			const unit = String(args[2] ?? "").trim().toUpperCase();
			if (!["D", "M", "Y"].includes(unit)) throw new Error("#NUM!");
			const start = isoDate(args[0]);
			const end = isoDate(args[1]);
			const stamp = (d) => Date.UTC(d.year, d.month - 1, d.day);
			if (stamp(end) < stamp(start)) throw new Error("#NUM!");
			if (unit === "D") return Math.round((stamp(end) - stamp(start)) / 86400000);
			const months = (end.year - start.year) * 12 + (end.month - start.month) - (end.day < start.day ? 1 : 0);
			return unit === "M" ? months : Math.floor(months / 12);
		}
		if (name === "FIND") {
			if (args.length < 2 || args.length > 3) throw new Error("#FORMULA!");
			const from = args.length === 3 ? Math.trunc(toNumber(args[2])) : 1;
			if (from < 1) throw new Error("#VALUE!");
			const position = String(args[1] ?? "").indexOf(String(args[0] ?? ""), from - 1);
			if (position < 0) throw new Error("#VALUE!");
			return position + 1;
		}
		if (name === "TEXTBEFORE" || name === "TEXTAFTER") {
			// The text before or after the instance-th delimiter; with match_end 1
			// the end of the text counts as one more delimiter. Case is respected.
			if (args.length < 2 || args.length > 5) throw new Error("#FORMULA!");
			const text = String(args[0] ?? "");
			const delimiter = String(args[1] ?? "");
			const instance = args.length > 2 && args[2] !== null && args[2] !== "" ? Math.trunc(toNumber(args[2])) : 1;
			const mode = args.length > 3 ? toNumber(args[3] || 0) : 0;
			const end = args.length > 4 ? toNumber(args[4] || 0) : 0;
			if (!delimiter || instance < 1 || mode !== 0 || ![0, 1].includes(end)) throw new Error("#VALUE!");
			const parts = text.split(delimiter);
			if (parts.length > instance) return name === "TEXTBEFORE" ? parts.slice(0, instance).join(delimiter) : parts.slice(instance).join(delimiter);
			if (end === 1 && parts.length === instance) return name === "TEXTBEFORE" ? text : "";
			throw new Error("#N/A");
		}
		if (name === "REGEXMATCH" || name === "REGEXEXTRACT") {
			if (args.length !== 2) throw new Error("#FORMULA!");
			if (name === "REGEXMATCH") return textPattern.matches(args[0], args[1]);
			const found = textPattern.extract(args[0], args[1]);
			if (found === null) throw new Error("#N/A");
			return found;
		}
		if (name === "REGEXREPLACE") {
			if (args.length !== 3) throw new Error("#FORMULA!");
			return textPattern.replace(args[0], args[1], args[2]);
		}
		if (name === "TEXTSPLIT") {
			// Its parts, side by side, for INDEX around it to pick one from.
			if (args.length !== 2) throw new Error("#FORMULA!");
			if (!String(args[1] ?? "")) throw new Error("#VALUE!");
			const parts = String(args[0] ?? "").split(String(args[1]));
			return Object.assign(parts, { width: parts.length, parts: true });
		}
		if (name === "TEXT") {
			if (args.length !== 2) throw new Error("#FORMULA!");
			return textFormat(args[0], args[1]);
		}
		if (name === "IFERROR") {
			if (args.length !== 2) throw new Error("#FORMULA!");
			return args[0] === errorValue || isBlank(args[0]) || /^#(DIV\/0!|VALUE!|REF!|N\/A|NUM!)$/.test(args[0]) ? args[1] : args[0];
		}
		if (name === "IFS") {
			if (args.length < 2 || args.length % 2 !== 0) throw new Error("#FORMULA!");
			for (let index = 0; index < args.length; index += 2) if (args[index]) return args[index + 1];
			return "";
		}
		if (name === "ISBLANK") return isBlank(args[0]);
		if (name === "MOD") {
			if (args.length !== 2) throw new Error("#FORMULA!");
			const divisor = toNumber(args[1]);
			if (divisor === 0) throw new Error("#DIV/0!");
			const dividend = toNumber(args[0]);
			return dividend - divisor * Math.floor(dividend / divisor);
		}
		if (name === "SIGN") return Math.sign(toNumber(args[0]));
		if (name === "FLOOR" || name === "CEILING") {
			if (args.length < 1 || args.length > 2) throw new Error("#FORMULA!");
			return toStep(name, toNumber(args[0]), args.length === 2 ? toNumber(args[1]) : 1);
		}
		if (name === "POWER") return toNumber(args[0]) ** toNumber(args[1]);
		if (name === "VALUE") {
			const text = String(args[0] ?? "").trim();
			const numeric = Number(text);
			if (!text || !Number.isFinite(numeric)) throw new Error("#VALUE!");
			return numeric;
		}
		if (name === "QUARTER") return Math.ceil(isoDate(args[0]).month / 3);
		if (name === "EOMONTH" || name === "EDATE") {
			if (args.length !== 2) throw new Error("#FORMULA!");
			return shiftMonths(args[0], args[1], name === "EOMONTH");
		}
		if (name === "CONTAINS") {
			if (args.length !== 2) throw new Error("#FORMULA!");
			return String(args[0] ?? "").toLocaleLowerCase().includes(String(args[1] ?? "").toLocaleLowerCase());
		}
		if (name === "LOOKUP") {
			// A lookup reads a second table, which only the warehouse can do.
			// Four arguments, then a value and its key column for each further key, up to four keys.
			if (args.length < 4 || args.length > 10 || args.length % 2 !== 0) throw new Error("#FORMULA!");
			throw new Error("#LOOKUP!");
		}
		if (name === "SUBSTITUTE") {
			if (args.length !== 3) throw new Error("#FORMULA!");
			const find = String(args[1] ?? "");
			return find ? String(args[0] ?? "").split(find).join(String(args[2] ?? "")) : String(args[0] ?? "");
		}
		if (name === "IF") {
			if (args.length < 2 || args.length > 3) throw new Error("#FORMULA!");
			return args[0] ? args[1] : (args[2] ?? false);
		}
		if (name === "ROUND") {
			if (args.length < 1 || args.length > 2) throw new Error("#FORMULA!");
			const digits = args.length === 2 ? Math.trunc(toNumber(args[1])) : 0;
			const factor = 10 ** digits;
			// Halves round away from zero, as the warehouse does (-2.5 gives -3).
			const number = toNumber(args[0]);
			return Math.sign(number) * Math.round((Math.abs(number) + Number.EPSILON) * factor) / factor;
		}
		if (name === "AND" || name === "OR") {
			if (!args.length) throw new Error("#FORMULA!");
			// A range or array counts value by value, its blank cells left out.
			const values = args.flatMap((arg) => (Array.isArray(arg) ? arg.flat(Infinity).filter((value) => !isBlank(value)).map((value) => String(value).toUpperCase() !== "FALSE" && value !== "0" && Boolean(value)) : [arg]));
			return name === "AND" ? values.every(Boolean) : values.some(Boolean);
		}
		if (name === "NOT") {
			if (args.length !== 1) throw new Error("#FORMULA!");
			return !args[0];
		}
		if (name === "ABS") return Math.abs(toNumber(args[0]));
		if (name === "COALESCE") return args.find((value) => value !== null && value !== undefined && value !== "") ?? "";
		if (["YEAR", "MONTH", "DAY"].includes(name)) return datePart(args[0], name);
		if (name === "UPPER") return String(args[0] ?? "").toUpperCase();
		if (name === "LOWER") return String(args[0] ?? "").toLowerCase();
		if (name === "TRIM") return String(args[0] ?? "").trim();
		if (name === "LEFT" || name === "RIGHT") {
			if (args.length < 1 || args.length > 2) throw new Error("#FORMULA!");
			const text = String(args[0] ?? "");
			const count = args.length === 2 ? Math.max(0, Math.trunc(toNumber(args[1]))) : 1;
			return name === "LEFT" ? text.slice(0, count) : text.slice(Math.max(0, text.length - count));
		}
		if (name === "LEN") return String(args[0] ?? "").length;
		if (name === "CONCAT") return args.flat(Infinity).map((value) => String(value ?? "")).join("");
		if (name === "ROWS") {
			if (args.length !== 1) throw new Error("#FORMULA!");
			const [range] = args;
			if (range?.totals) return range.totals.rows;
			if (!Array.isArray(range)) throw new Error("#VALUE!");
			return range.height ?? range.length / (range.width ?? 1);
		}
		if (!wholeAggregates.includes(name)) throw new Error("#NAME?");
		// Whole columns arrive already totalled: { totals: { numbers, sum, minimum, maximum } }.
		const totalled = args.filter((value) => value && typeof value === "object" && !Array.isArray(value) && value.totals).map((value) => value.totals);
		const cells = args.filter((value) => !(value && typeof value === "object" && !Array.isArray(value) && value.totals)).flat(Infinity);
		// COUNTA is every cell with something in it, text as well as numbers.
		if (name === "COUNTA") return cells.filter((value) => value !== null && value !== undefined && value !== "").length + totalled.reduce((total, part) => total + (part.count || 0), 0);
		const numbers = cells.map((value) => {
			if (value === null || value === "") return null;
			const numeric = Number(value);
			return Number.isFinite(numeric) ? numeric : null;
		}).filter((value) => value !== null);
		const count = numbers.length + totalled.reduce((total, part) => total + (part.numbers || 0), 0);
		if (name === "COUNTUNIQUE") {
			// Values of two columns totalled apart may be the same ones.
			if (totalled.length && args.length > 1) throw new Error("#VALUE!");
			if (totalled.length) {
				if (typeof totalled[0].distinct !== "number") throw new Error("#VALUE!");
				return totalled[0].distinct;
			}
			return new Set(cells.filter((value) => value !== null && value !== undefined && value !== "").map(distinctKey)).size;
		}
		const sum = numbers.reduce((total, value) => total + value, 0) + totalled.reduce((total, part) => total + (part.sum || 0), 0);
		if (name === "COUNT") return count;
		if (name === "SUM") return sum;
		if (spreadFunctions.includes(name)) return spreadOf(name, numbers, totalled, count, sum);
		if (!count) throw new Error(name === "AVERAGE" ? "#DIV/0!" : "#VALUE!");
		if (name === "AVERAGE") return sum / count;
		const extremes = [...numbers, ...totalled.filter((part) => part.numbers).map((part) => (name === "MIN" ? part.minimum : part.maximum))];
		// One at a time: a long range is more values than a call takes at once.
		return extremes.reduce((found, value) => (name === "MIN" ? Math.min(found, value) : Math.max(found, value)));
	}

	// distinctKey tells different values apart: 5 and "5.00" are one number, and
	// text differs by any character, so "007" is not 7, nor "west" "West".
	function distinctKey(value) {
		if (typeof value === "number") return value;
		const text = String(value);
		return text.length <= 16 && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text) ? Number(text) : text;
	}

	// spreadOf is STDEV.S, STDEV.P, VAR.S or VAR.P of numbers and of columns
	// already totalled, taken together as one list: each part's own squared
	// distances from its average, and its average's from that of them all.
	function spreadOf(name, numbers, totalled, count, sum) {
		const divisor = name.endsWith(".S") ? count - 1 : count;
		if (divisor < 1) throw new Error("#DIV/0!");
		const average = sum / count;
		let deviations = numbers.reduce((total, value) => total + (value - average) ** 2, 0);
		for (const part of totalled) {
			if (!part.numbers) continue;
			if (typeof part.deviations !== "number") throw new Error("#VALUE!");
			deviations += part.deviations + part.numbers * (part.sum / part.numbers - average) ** 2;
		}
		const variance = deviations / divisor;
		return name.startsWith("STDEV") ? Math.sqrt(variance) : variance;
	}

	// expandNames puts each defined name's reference in place of the name, so a
	// name works wherever its cells, range or columns would. A word that is not
	// a function call, TRUE or FALSE, or a known name is #NAME?.
	// A word given a value by LET is left for the evaluator, which knows where
	// the name holds.
	function expandNames(tokens, lookup) {
		const expanded = [];
		const bound = letNames(tokens);
		tokens.forEach((token, index) => {
			const next = tokens[index + 1];
			const call = next?.type === "punctuation" && next.value === "(";
			if (token.type !== "identifier" || call || ["TRUE", "FALSE"].includes(token.value.toUpperCase()) || bound.has(token.value.toUpperCase())) {
				expanded.push(token);
				return;
			}
			const reference = lookup?.(token.value);
			if (!reference) throw new Error("#NAME?");
			expanded.push(...tokenizeFormula(reference));
		});
		return expanded;
	}

	// letNames lists, in upper case, the words a formula's LETs give values to:
	// a word that starts a LET's first, third, fifth... argument and is followed
	// by a comma.
	function letNames(tokens) {
		const names = new Set();
		const frames = [];
		tokens.forEach((token, index) => {
			const previous = tokens[index - 1];
			if (token.type === "punctuation" && token.value === "(") {
				frames.push({ let: previous?.type === "identifier" && previous.value.toUpperCase() === "LET", argument: 0 });
				return;
			}
			if (token.type === "punctuation" && token.value === ")") { frames.pop(); return; }
			const frame = frames.at(-1);
			if (token.type === "punctuation" && token.value === ",") { if (frame) frame.argument += 1; return; }
			const next = tokens[index + 1];
			const startsArgument = previous?.type === "punctuation" && ["(", ","].includes(previous.value);
			if (frame?.let && frame.argument % 2 === 0 && token.type === "identifier" && startsArgument && next?.type === "punctuation" && next.value === ",") names.add(token.value.toUpperCase());
		});
		return names;
	}

	// properDelimiters are the characters after which PROPER starts a word, as
	// in the warehouse (properDelimiters in internal/snowflake/calculated_sql.go):
	// every ASCII character that is not a letter, and the common spaces, dashes,
	// quotes and punctuation beyond ASCII. After anything else, such as an
	// accent, a symbol or an emoji, the next letter stays small.
	const properDelimiters = new Set(Array.from(" \t\n\r\f\v!\"#$%&'()*+,-./0123456789:;<=>?@[\\]^_`{|}~" +
		"\u00a0\u2000\u2001\u2002\u2003\u2009\u200a\u202f\u3000" +
		"\u2010\u2011\u2012\u2013\u2014\u2015\u2018\u2019\u201a\u201c\u201d\u201e\u2026\u00ab\u00bb\u00b7\u2022\u00bf\u00a1"));

	// properCase is PROPER: small letters, with a capital at the start and after
	// each of properDelimiters.
	function properCase(value) {
		let after = true;
		return Array.from(String(value ?? "").toLowerCase(), (character) => {
			const start = after;
			after = properDelimiters.has(character);
			if (!start) return character;
			const capital = character.toUpperCase();
			return Array.from(capital).length === 1 ? capital : character;
		}).join("");
	}

	function evaluateFormulaExpression(expression, resolvers = {}) {
		try {
			const tokens = expandNames(tokenizeFormula(expression.startsWith("=") ? expression.slice(1) : expression), resolvers.name);
			let position = 0;
			const current = () => tokens[position];
			const at = (value) => current() !== undefined && current().type !== "string" && current().value === value;
			const consume = (type, value) => {
				const token = current();
				if (!token || token.type !== type || (value !== undefined && token.value !== value)) throw new Error("#FORMULA!");
				position += 1;
				return token;
			};
			// The names LET has given values to, innermost last.
			const scopes = [];
			const isCall = (offset = 0) => tokens[position + offset + 1]?.type === "punctuation" && tokens[position + offset + 1].value === "(";
			const boundName = (word) => {
				for (let index = scopes.length - 1; index >= 0; index -= 1) {
					if (scopes[index].has(word)) return scopes[index].get(word);
				}
				return null;
			};
			// spliceName writes a LET name that stands for cells, a range or whole
			// columns back as those, and a word that is not a LET name here (but
			// is a defined name) as its reference, so each is read as if typed.
			const spliceName = () => {
				const token = current();
				if (token?.type !== "identifier" || isCall() || ["TRUE", "FALSE"].includes(token.value.toUpperCase())) return;
				const bound = boundName(token.value.toUpperCase());
				if (bound?.tokens) tokens.splice(position, 1, ...bound.tokens);
				else if (!bound) {
					const reference = resolvers.name?.(token.value);
					if (!reference) throw new Error("#NAME?");
					tokens.splice(position, 1, ...tokenizeFormula(reference));
				}
			};
			// skipArgument moves past the rest of a function argument.
			const skipArgument = () => {
				let depth = 0;
				while (current() && !(depth === 0 && (at(",") || at(")")))) {
					if (at("(")) depth += 1;
					if (at(")")) depth -= 1;
					position += 1;
				}
			};
			// parseLet reads LET(name, value, [name, value, ...], calculation). A
			// value that is cells, a range or whole columns is kept as written; any
			// other is worked out once, and an error in it is only an error where
			// the name is used, so IFERROR can still catch it.
			const parseLet = () => {
				consume("punctuation", "(");
				const scope = new Map();
				scopes.push(scope);
				try {
					while (current()?.type === "identifier" && tokens[position + 1]?.type === "punctuation" && tokens[position + 1].value === ",") {
						const word = current().value.toUpperCase();
						if (["TRUE", "FALSE"].includes(word) || scope.has(word)) throw new Error("#VALUE!");
						position += 2;
						spliceName();
						const start = position;
						const plain = (count) => position + count === tokens.length || (tokens[position + count].type === "punctuation" && [",", ")"].includes(tokens[position + count].value));
						if (["columns", "cell", "sheetcell", "sheetrange"].includes(current()?.type) && plain(1)) position += 1;
						else if (current()?.type === "cell" && tokens[position + 1]?.type === "punctuation" && tokens[position + 1].value === ":" && tokens[position + 2]?.type === "cell" && plain(3)) position += 3;
						if (position > start) scope.set(word, { tokens: tokens.slice(start, position) });
						else {
							try {
								scope.set(word, { value: parseExpression() });
							} catch (error) {
								if (["#FORMULA!", "#NAME?"].includes(error.message)) throw error;
								skipArgument();
								scope.set(word, { error: error.message });
							}
						}
						if (!at(",")) throw new Error("#VALUE!");
						consume("punctuation", ",");
					}
					if (!scope.size) throw new Error("#VALUE!");
					const result = parseExpression();
					consume("punctuation", ")");
					return result;
				} finally {
					scopes.pop();
				}
			};
			const parseExpression = () => {
				let value = parseConcat();
				while (["=", "<>", "<", "<=", ">", ">="].some(at)) {
					const operator = consume("operator").value;
					value = compare(single(value, resolvers), single(parseConcat(), resolvers), operator);
				}
				return value;
			};
			const parseConcat = () => {
				let value = parseAdd();
				while (at("&")) {
					consume("operator", "&");
					value = String(single(value, resolvers) ?? "") + String(single(parseAdd(), resolvers) ?? "");
				}
				return value;
			};
			const parseAdd = () => {
				let value = parseTerm();
				while (at("+") || at("-")) {
					const operator = consume("operator").value;
					value = binary(single(value, resolvers), single(parseTerm(), resolvers), operator);
				}
				return value;
			};
			const parseTerm = () => {
				let value = parsePower();
				while (at("*") || at("/")) {
					const operator = consume("operator").value;
					value = binary(single(value, resolvers), single(parsePower(), resolvers), operator);
				}
				return value;
			};
			const parsePower = () => {
				let value = parseUnary();
				if (at("^")) { consume("operator", "^"); value = binary(single(value, resolvers), single(parsePower(), resolvers), "^"); }
				return value;
			};
			const parseUnary = () => {
				if (at("+")) { consume("operator", "+"); return toNumber(single(parseUnary(), resolvers)); }
				if (at("-")) { consume("operator", "-"); return -toNumber(single(parseUnary(), resolvers)); }
				return parsePrimary();
			};
			const parsePrimary = () => {
				const token = current();
				if (!token) throw new Error("#FORMULA!");
				if (token.type === "number" || token.type === "string") { position += 1; return token.value; }
				if (token.type === "punctuation" && token.value === "{") return parseArray();
				// A range or whole columns are not a value by themselves.
				if (token.type === "columns" || (token.type === "cell" && tokens[position + 1]?.value === ":")) throw new Error("#VALUE!");
				if (token.type === "cell") { position += 1; return resolvers.reference(token.value); }
				if (token.type === "sheetcell") {
					position += 1;
					if (!resolvers.sheetReference) throw new Error("#REF!");
					return resolvers.sheetReference(token.sheet, token.value);
				}
				// A range stands only as a function's argument.
				if (token.type === "sheetrange") throw new Error("#VALUE!");
				if (token.type === "identifier" && ["TRUE", "FALSE"].includes(token.value.toUpperCase())) {
					position += 1;
					return token.value.toUpperCase() === "TRUE";
				}
				if (token.type === "identifier" && !isCall()) {
					spliceName();
					if (current() !== token) return parsePrimary();
					const bound = boundName(token.value.toUpperCase());
					position += 1;
					if (bound.error) throw new Error(bound.error);
					return bound.value;
				}
				if (token.type === "identifier") return parseFunction();
				if (token.type === "punctuation" && token.value === "(") { consume("punctuation", "("); const value = parseExpression(); consume("punctuation", ")"); return value; }
				throw new Error("#FORMULA!");
			};
			// parseArray reads an array of constants, {"West","East"} or {1;2;3}.
			const parseArray = () => {
				consume("punctuation", "{");
				const values = [];
				// A comma goes across and a semicolon down.
				let width = 0;
				for (;;) {
					const minus = at("-") && Boolean(consume("operator", "-"));
					const token = current();
					const truth = token?.type === "identifier" && ["TRUE", "FALSE"].includes(token.value.toUpperCase());
					if (!(token?.type === "number" || (!minus && (token?.type === "string" || truth)))) throw new Error("#FORMULA!");
					position += 1;
					values.push(truth ? token.value.toUpperCase() === "TRUE" : minus ? -token.value : token.value);
					if (!at(",") && !at(";")) break;
					if (at(";")) width ||= values.length;
					position += 1;
				}
				consume("punctuation", "}");
				values.width = width || values.length;
				return values;
			};
			// parseGuarded evaluates an argument whose errors are the caller's to handle. After an
			// error it skips the rest of that argument so the next one still parses.
			const parseGuarded = (coded = false) => {
				// The error may come from deep inside a call in the argument, so the
				// rest of the argument is skipped from its start.
				const start = position;
				try {
					return parseExpression();
				} catch (error) {
					// A value still on its way is not an error to replace with another.
					if (["#FORMULA!", "#NAME?", "#BUSY!", "#STOPPED!", ...(coded ? ["#BLOCKED!"] : [])].includes(error.message) || error.several) throw error;
					position = start;
					skipArgument();
					return coded ? new Caught(error.message) : errorValue;
				}
			};
			// GETPIVOTDATA(value_name, Pivot!A1, [field1, item1, …]) reads a value of
			// the pivot on another sheet by its field items, not by where it sits.
			// Only the sheet of the second argument is used, as in other spreadsheets.
			const parsePivotData = () => {
				const valueName = single(parseExpression(), resolvers, "GETPIVOTDATA");
				consume("punctuation", ",");
				const token = current();
				if (token?.type !== "sheetcell" && token?.type !== "sheetrange") throw new Error("#REF!");
				position += 1;
				const items = [];
				while (at(",")) {
					consume("punctuation", ",");
					items.push(single(parseExpression(), resolvers, "GETPIVOTDATA"));
				}
				consume("punctuation", ")");
				if (items.length % 2) throw new Error("#VALUE!");
				if (!resolvers.pivotData) throw new Error("#REF!");
				const pairs = [];
				for (let index = 0; index < items.length; index += 2) pairs.push([items[index], items[index + 1]]);
				const value = resolvers.pivotData(token.sheet, valueName, pairs);
				if (value === "#REF!" || value === "#N/A") throw new Error(value);
				return value;
			};
			// rangeOperand reads a range written after & in a lookup, or null.
			const rangeOperand = () => {
				if (current()?.type === "sheetrange") {
					const token = consume("sheetrange");
					if (!resolvers.sheetRange) throw new Error("#REF!");
					return resolvers.sheetRange(token.sheet, token.start, token.end);
				}
				if (current()?.type === "cell" && tokens[position + 1]?.type === "punctuation" && tokens[position + 1].value === ":" && tokens[position + 2]?.type === "cell") {
					const start = consume("cell").value; consume("punctuation", ":"); const end = consume("cell").value;
					return resolvers.range(start, end);
				}
				return null;
			};
			const joinedRanges = (first) => {
				let values = first;
				while (at("&")) {
					consume("operator", "&");
					const range = rangeOperand();
					const next = Array.isArray(range) ? range : parseAdd();
					if (Array.isArray(next) && next.length !== values.length) throw new Error("#VALUE!");
					const text = (value) => String(value ?? "");
					values = values.map((value, index) => text(value) + text(Array.isArray(next) ? next[index] : next));
				}
				values.width = 1;
				return values;
			};
			// Where a TEXTSPLIT stands right inside an INDEX, the one place its
			// several values can go: a cell holds one.
			let splitAt = -1;
			// Where a MATCH stands as INDEX's row.
			let matchAt = -1;
			// Where a MATCH stands as all ISNUMBER or ISNA is given.
			let existsAt = -1;
			const parseFunction = () => {
				const startedAt = position;
				const typedName = consume("identifier").value.toUpperCase();
				let name = functionAliases[typedName] || typedName;
				if (name === "LET") return parseLet();
				consume("punctuation", "(");
				if (name === "GETPIVOTDATA") return parsePivotData();
				if (name === "ROW") return parseRow();
				if (name === "SUBTOTAL") {
					const code = Math.trunc(toNumber(parseExpression()));
					const measure = subtotalFunctions[code > 100 ? code - 100 : code];
					if (!measure) refuse(resolvers, "gives SUBTOTAL a function number it does not take.", "Use 9 to sum, 1 average, 2 count numbers, 3 count what is filled, 4 largest, 5 smallest, 7, 8, 10 or 11 for spread (101 to 111 are the same).");
					consume("punctuation", ",");
					const read = () => parseArguments(measure, startedAt);
					return resolvers.subtotal ? resolvers.subtotal(read) : read();
				}
				if (name === "SUMPRODUCT" && comparesColumns()) return parseSumProduct();
				if (name === "ALLROWS") {
					// Whole columns read inside it are every row, whatever the filters.
					const outside = resolvers;
					if (resolvers.everyRow) resolvers = resolvers.everyRow(resolvers);
					try {
						const value = parseExpression();
						consume("punctuation", ")");
						return value;
					} finally {
						resolvers = outside;
					}
				}
				// ISNUMBER of one cell asks the grid, which knows the columns that hold numbers.
				// A LET name for one cell, and brackets around the cell, are looked through.
				if (name === "ISNUMBER" && resolvers.isNumber) {
					spliceName();
					const isPunctuation = (token, value) => token?.type === "punctuation" && token.value === value;
					let depth = 0;
					while (isPunctuation(tokens[position + depth], "(")) depth += 1;
					const cell = tokens[position + depth];
					const closing = tokens.slice(position + depth + 1, position + 2 * depth + 2);
					if (cell?.type === "cell" && closing.length === depth + 1 && closing.every((token) => isPunctuation(token, ")"))) {
						position += 2 * depth + 2;
						return resolvers.isNumber(cell.value);
					}
				}
				if (name === "ISNUMBER" || name === "ISNA") existsAt = position;
				if (name === "COUNTBLANK") return parseArguments("COUNTIF", startedAt, false, [""]);
				if (name === "TEXTSPLIT" && splitAt !== startedAt) throw new Error("#VALUE!");
				// COUNTA(UNIQUE(range)) is how many different values there are. Of
				// a list (COUNTA(UNIQUE(FILTER(...)))) it counts that list's rows.
				const unique = name === "COUNTA" && current()?.type === "identifier" && current().value.toUpperCase() === "UNIQUE" && isCall() && !(tokens[position + 2]?.type === "identifier" && listNames.includes(tokens[position + 2].value.toUpperCase()));
				if (unique) {
					position += 2;
					name = "COUNTUNIQUE";
				}
				return parseArguments(name, startedAt, unique);
			};
			// listArgument is what reads a list standing as an argument, a list
			// function or A1#, or null. Its text goes to the resolver as written.
			const listArgument = () => {
				const token = current();
				let end = position + 1;
				if (token?.type !== "spill") {
					if (token?.type !== "identifier" || !listNames.includes(token.value.toUpperCase()) || !isCall()) return null;
					for (let depth = 0; end < tokens.length; end += 1) {
						if (tokens[end].value === "(" && tokens[end].type === "punctuation") depth += 1;
						else if (tokens[end].value === ")" && tokens[end].type === "punctuation" && !(depth -= 1)) { end += 1; break; }
					}
				}
				const written = tokens.slice(position, end);
				position = end;
				// A list is read whole: nothing is worked out from it on the way.
				if (!at(",") && !at(")")) throw new Error("#VALUE!");
				const argument = token.type === "spill" ? { spill: token.value } : { text: `=${writtenBack(written)}` };
				return (want) => resolvers.list(argument, want);
			};
			// spans are the arguments of the call whose first token is at `from`,
			// past its "(", as [first, past last] token places.
			const spans = (from) => {
				const found = [];
				let start = from;
				for (let index = from, depth = 0; index < tokens.length; index += 1) {
					const { type, value } = tokens[index];
					if (type !== "punctuation") continue;
					if (value === "(" || value === "{") depth += 1;
					else if (value === "}") depth -= 1;
					else if (depth === 0 && (value === "," || value === ")")) {
						found.push([start, index]);
						if (value === ")") return { found, end: index };
						start = index + 1;
					} else if (value === ")") depth -= 1;
				}
				return { found, end: -1 };
			};
			const both = (left, right) => {
				if (left.length !== right.length) throw new Error("#VALUE!");
				return left.map((value, index) => value && right[index]);
			};
			// rangeCellsAt reads a range standing at `position` as its cells, and
			// moves past it. Whole columns that are not cells to read are refused.
			const rangeCellsAt = (name) => {
				const token = current();
				const taken = rangeAt(position);
				if (!taken) refuse(resolvers, `gives ${name} a condition it does not work out.`, "A condition compares a range with a value, such as (A2:A20=\"West\"), and several are joined with *.");
				position += taken;
				if (token.type === "cell") return resolvers.range(token.value, tokens[position - 1].value);
				const whole = !/\d/.test(token.type === "columns" ? "" : token.start);
				const read = token.type === "columns" ? resolvers.columns : whole && resolvers.sheetColumns ? resolvers.sheetColumns : resolvers.sheetRange;
				if (!read) throw new Error("#REF!");
				const values = token.type === "columns" ? read(token.start, token.end) : read(token.sheet, token.start, token.end);
				if (!Array.isArray(values)) refuse(resolvers, `gives ${name} whole columns it cannot read cell by cell.`, "On a blank sheet, name the table's columns, such as 'Worksheet 1'!C:C.");
				return Object.assign(values, { open: whole });
			};
			// cellCondition is which places of its ranges a condition keeps, such
			// as (A2:A20="West")*(B2:B20>10).
			const cellCondition = (name) => {
				let keep = null;
				do {
					if (keep) consume("operator", "*");
					let factor;
					if (at("(")) {
						consume("punctuation", "(");
						factor = cellCondition(name);
						consume("punctuation", ")");
					} else {
						const cells = rangeCellsAt(name);
						if (!isComparison(current())) refuse(resolvers, `gives ${name} a condition it does not work out.`, "A condition compares a range with a value, such as A2:A20=\"West\".");
						const operator = consume("operator").value;
						const value = single(parseConcat(), resolvers, name);
						lookupError(value);
						factor = Object.assign(cells.map((cell) => { lookupError(cell); return compare(cell, value, operator); }), { open: cells.open });
					}
					keep = keep ? Object.assign(keep.length === factor.length || !(keep.open && factor.open) ? both(keep, factor) : both(padded(keep, factor.length), padded(factor, keep.length)), { open: keep.open && factor.open }) : factor;
				} while (at("*"));
				return keep;
			};
			// Whole columns of a blank sheet end at their own last used row.
			const padded = (list, length) => (list.length >= length ? list : [...list, ...Array(length - list.length).fill("")]);
			// keptRows reads IF(condition, range) or FILTER(range, condition)
			// standing where an aggregate takes a range, as MEDIAN(IF(C:C="West",
			// E:E)) does, and gives a reader of what it keeps, or null where this is
			// not one. Over a table's columns it is the FILTER of them, worked out
			// over every row; over cells it is worked out here.
			const keptRows = (name) => {
				const word = current()?.type === "identifier" && isCall() ? current().value.toUpperCase() : "";
				if (word !== "IF" && word !== "FILTER") return null;
				const call = spans(position + 2);
				if (call.end < 0 || call.found.length < 2 || call.found.length > 3) return null;
				const [condition, values] = word === "IF" ? call.found : [call.found[1], call.found[0]];
				const ranged = (from, to) => Array.from({ length: to - from }, (_, at) => from + at).filter((index) => rangeAt(index));
				const compared = ranged(...condition).some((index) => isComparison(tokens[index + rangeAt(index)]));
				if (!compared) return null;
				if (rangeAt(values[0]) !== values[1] - values[0]) refuse(resolvers, `gives ${name} an ${word} over something other than a range.`, "Name the range or column whose values are wanted, such as E2:E20.");
				const other = call.found[2] ? writtenBack(tokens.slice(...call.found[2])) : null;
				if (word === "IF" && other !== null && other !== "\"\"" && other.toUpperCase() !== "FALSE") refuse(resolvers, `gives ${name} an IF with a value for the rows that do not match.`, "Leave IF's third argument out, so those rows are not counted.");
				const table = [...ranged(...condition), values[0]].some((index) => tokens[index].type === "sheetrange" && !/\d/.test(tokens[index].start) && resolvers.isTable?.(tokens[index].sheet));
				if (table) {
					const kept = word === "IF" ? "\"\"" : other;
					const text = `=FILTER(${writtenBack(tokens.slice(...values))},${writtenBack(tokens.slice(...condition))}${kept === null ? "" : `,${kept}`})`;
					position = call.end + 1;
					return (want) => resolvers.list({ text }, want);
				}
				if (!resolvers.range) throw new Error("#REF!");
				position = condition[0];
				const keep = cellCondition(name);
				if (position !== condition[1]) refuse(resolvers, `gives ${name} a condition it does not work out.`, "Join conditions with *, each in brackets.");
				position = values[0];
				let cells = rangeCellsAt(name);
				if (cells.open && keep.open) cells = padded(cells, keep.length);
				if (cells.length !== keep.length && !(cells.open && keep.open)) throw new Error("#VALUE!");
				position = values[1];
				let empty = null;
				if (word === "FILTER" && call.found[2]) {
					position = call.found[2][0];
					empty = parseExpression();
				}
				position = call.end + 1;
				const found = cells.filter((_, index) => keep[index]);
				if (!found.length && word === "FILTER") {
					if (empty === null) refuse(resolvers, "reads a FILTER that found no rows.", "FILTER's third argument gives a value to use instead.");
					return () => [empty];
				}
				return () => found;
			};
			// parseArguments reads a function's arguments, past its "(", and works
			// the function out.
			const parseArguments = (name, startedAt, unique = false, extra = null) => {
				const args = [];
				if (name === "INDEX") splitAt = position;
				if (!at(")")) {
					while (true) {
						spliceName();
						if (name === "SUM" && !args.length && isWholeToken(position) && tokens[position + 1]?.value === "*") return parseWholeProduct();
						const placed = placeFunctions.includes(name);
						const kept = arrayAggregates.includes(name) && !(placed && args.length) ? keptRows(name) : null;
						if (kept && !at(",") && !at(")")) throw new Error("#VALUE!");
						const listed = kept || (listAggregates.includes(name) && resolvers.list && !(placed && args.length) ? listArgument() : null);
						if (listed) args.push(placed ? { at: (want) => listed(want), cells: () => listed() } : listed(...wantOf(name)));
						else if (conditionalFunctions.includes(name) && current()?.type === "spill" && resolvers.spillValues) args.push(resolvers.spillValues(consume("spill").value));
						else if (current()?.type === "columns") {
							// Whole columns are summed where the data lives; only the
							// aggregates, the conditional ones and lookups take them.
							const token = consume("columns");
							if (placeFunctions.includes(name) && resolvers.columns) {
								const read = (want) => resolvers.columns(token.start, token.end, want);
								args.push({ at: read, cells: () => { throw new Error("#VALUE!"); } });
							} else if (conditionalFunctions.includes(name) || lookupFunctions.includes(name)) args.push({ wholeColumns: { start: token.start, end: token.end } });
							else if (!wholeAggregates.includes(name) || !resolvers.columns) throw new Error("#VALUE!");
							else args.push(resolvers.columns(token.start, token.end, ...wantOf(name)));
						} else if (current()?.type === "cell" && (tokens[position + 1]?.type === "punctuation" && tokens[position + 1].value === ":") && tokens[position + 2]?.type === "cell") {
							const start = consume("cell").value; consume("punctuation", ":"); const end = consume("cell").value;
							// The aggregates may total a range past the loaded rows where the data lives.
							const values = resolvers.rows && placeFunctions.includes(name) ? { at: (want) => resolvers.rows(start, end, want), cells: () => resolvers.range(start, end) } : resolvers.rows && wholeAggregates.includes(name) ? resolvers.rows(start, end, ...wantOf(name)) : resolvers.range(start, end);
							// Lookups read a table row by row, so they keep its width.
							if ((lookupFunctions.includes(name) || conditionalFunctions.includes(name) || name === "SUMPRODUCT" || name === "ROWS" || name === "COLUMNS") && Array.isArray(values)) values.width = Math.abs(parseCellReference(end).column - parseCellReference(start).column) + 1;
							args.push(values);
						} else if (current()?.type === "sheetrange") {
							const token = consume("sheetrange");
							if (!resolvers.sheetRange) throw new Error("#REF!");
							// Whole columns of another sheet's table, in a conditional
							// aggregate, are totalled where that table lives.
							const wholeLetters = !/\d/.test(token.start) && !/\d/.test(token.end);
							const totalled = conditionalFunctions.includes(name) || wholeAggregates.includes(name);
							// So is a value looked up in more rows than are read as cells.
							const looked = wholeLetters && lookupFunctions.includes(name) && resolvers.sheetLookup;
							// The aggregates may total a long stretch of its rows there too.
							const read = looked || (wholeLetters && totalled && resolvers.sheetColumns ? resolvers.sheetColumns
								: !wholeLetters && wholeAggregates.includes(name) && resolvers.sheetRows ? (...range) => resolvers.sheetRows(...range, ...wantOf(name)) : resolvers.sheetRange);
							const placed = placeFunctions.includes(name) && (wholeLetters ? resolvers.sheetColumns : resolvers.sheetRows);
							let values = placed ? { at: (want) => placed(token.sheet, token.start, token.end, want), cells: () => read(token.sheet, token.start, token.end) } : read(token.sheet, token.start, token.end);
							if (looked && isWhole(values)) values = { ...values, sheetName: token.sheet };
							// A row number given to INDEX is an address: in a formula that keeps
							// that sheet's filter it is read as one, however few rows there are.
							else if (name === "INDEX" && !args.length && wholeLetters && resolvers.shownThen?.(token.sheet) && at(",") && tokens[position + 1]?.type === "number") values = { wholeColumns: { start: token.start, end: token.end }, sheetName: token.sheet };
							// Whole columns (Quotas!A:B) name no rows; their width comes from the letters.
							const columnOf = (reference) => (/\d/.test(reference) ? parseCellReference(reference).column : parseCellReference(`${reference}1`).column);
							if ((lookupFunctions.includes(name) || conditionalFunctions.includes(name) || name === "SUMPRODUCT" || name === "COLUMNS") && Array.isArray(values)) values.width = Math.abs(columnOf(token.end) - columnOf(token.start)) + 1;
							args.push(values);
						} else if (name === "IFERROR" || name === "ISNUMBER") args.push(parseGuarded());
						else if (["ISNA", "ISERR", "ISERROR"].includes(name) || (name === "IFNA" && !args.length)) args.push(parseGuarded(true));
						else args.push(parseExpression());
						// Arithmetic on columns or ranges is only the product SUM takes of whole columns.
						if (endsRange(position - 1) && current()?.type === "operator" && !(lookupFunctions.includes(name) && at("&"))) noWholeArithmetic(name);
						// Ranges joined with & in a lookup, such as
						// Targets!A2:A9&"|"&Targets!B2:B9, are joined cell by cell,
						// so it can match on two columns at once.
						if (lookupFunctions.includes(name) && Array.isArray(args.at(-1)) && at("&")) args.push(joinedRanges(args.pop()));
						if (!at(",")) break;
						consume("punctuation", ",");
						if (name === "INDEX" && args.length === 1) matchAt = position;
					}
				}
				consume("punctuation", ")");
				if (unique) {
					if (args.length !== 1) refuse(resolvers, "gives UNIQUE more than one range; COUNTA(UNIQUE(range)) counts the different values of one range.");
					consume("punctuation", ")");
				}
				if (extra) {
					if (args.length !== 1) throw new Error("#FORMULA!");
					args.push(...extra);
				}
				args.forEach((value, index) => { if (takesOne(name, index, args.length)) args[index] = single(value, resolvers, name); });
				if (conditionalFunctions.includes(name)) return conditionalEach(name, args, resolvers, Boolean(resolvers.spill) && startedAt === 0);
				if (lookupFunctions.includes(name)) return lookupFunction(name, args, resolvers, { inIndex: startedAt === matchAt && (at(",") || at(")")), exists: startedAt === existsAt && at(")") });
				if (placeFunctions.includes(name) && args.some(waiting)) return placeFunction(name, args, resolvers);
				if (wholeAggregates.includes(name) && args.some(isWhole)) return wholeSheetAggregate(name, args, resolvers);
				return formulaFunction(name, args);
			};
			const isWholeToken = (index) => tokens[index]?.type === "columns" || (tokens[index]?.type === "sheetrange" && !/\d/.test(tokens[index].start));
			const endsRange = (index) => isWholeToken(index) || tokens[index]?.type === "sheetrange" || (tokens[index]?.type === "cell" && tokens[index - 1]?.value === ":");
			const noWholeArithmetic = (name) => refuse(resolvers, `gives ${name} a calculation over whole columns or ranges that it does not work out.`, "To add up columns multiplied together use SUMPRODUCT(E:E, F:F). For any other calculation add a calculated column and total it.");
			// wholeRange is a whole column of this sheet or another, past its token.
			const wholeRange = (token) => {
				if (token.type === "columns") return { wholeColumns: { start: token.start, end: token.end } };
				if (!resolvers.sheetColumns) throw new Error("#REF!");
				return resolvers.sheetColumns(token.sheet, token.start, token.end);
			};
			// parseWholeProduct is SUM(E:E*F:F), past its "(".
			const parseWholeProduct = () => {
				const ranges = [];
				do {
					if (ranges.length) consume("operator", "*");
					spliceName();
					if (!isWholeToken(position)) noWholeArithmetic("SUM");
					ranges.push(wholeRange(tokens[position++]));
				} while (at("*"));
				if (!at(")")) noWholeArithmetic("SUM");
				consume("punctuation", ")");
				// A sheet read as its own cells (a blank one) multiplies them here.
				if (ranges.every(isWhole)) return wholeProduct(ranges, resolvers);
				return formulaFunction("SUMPRODUCT", ranges);
			};
			// ROW() is the row the formula is on, ROW(B7) that of a reference.
			const parseRow = () => {
				if (at(")")) {
					consume("punctuation", ")");
					const row = resolvers.row?.();
					if (!row) throw new Error("#VALUE!");
					return row;
				}
				const token = current();
				let reference = "";
				if (token?.type === "sheetcell") reference = token.value;
				else if (token?.type === "sheetrange") reference = token.start;
				else if (token?.type === "cell") reference = token.value;
				else {
					spliceName();
					if (current() === token || current()?.type !== "cell") throw new Error("#VALUE!");
					reference = current().value;
				}
				if (!/\d/.test(reference)) throw new Error("#VALUE!");
				position += 1;
				if (at(":")) { consume("punctuation", ":"); consume("cell"); }
				consume("punctuation", ")");
				return parseCellReference(reference).globalRow;
			};
			// A range as a token stands at \`index\`: how many tokens it takes, or 0.
			const rangeAt = (index) => {
				const token = tokens[index];
				if (token?.type === "columns" || token?.type === "sheetrange") return 1;
				return token?.type === "cell" && tokens[index + 1]?.value === ":" && tokens[index + 2]?.type === "cell" ? 3 : 0;
			};
			const comparisons = ["=", "<>", "<", "<=", ">", ">="];
			const isComparison = (token) => token?.type === "operator" && comparisons.includes(token.value);
			// comparesColumns says whether this SUMPRODUCT, past its "(", compares a
			// range with something, or multiplies whole columns.
			const comparesColumns = () => {
				for (let index = position, depth = 0; index < tokens.length && depth >= 0; index += 1) {
					const token = tokens[index];
					if (token.type === "punctuation" && token.value === "(") depth += 1;
					else if (token.type === "punctuation" && token.value === ")") depth -= 1;
					else if (token.type === "columns" || (token.type === "sheetrange" && !/\d/.test(token.start))) return true;
					else {
						const taken = rangeAt(index);
						if (taken && (isComparison(tokens[index + taken]) || isComparison(tokens[index - 1]))) return true;
					}
				}
				return false;
			};
			const useSumIfs = () => refuse(resolvers, "gives SUMPRODUCT a calculation over columns that it does not work out.", "To add one column where others meet conditions use SUMIFS, as in SUMIFS(E:E, C:C, \"West\"), or COUNTIFS to count them. To multiply columns, add a calculated column and sum it.");
			// parseSumProduct is SUMPRODUCT of conditions on columns and at most one
			// column of numbers, such as (C:C="West")*E:E, which is SUMIFS (or
			// COUNTIFS), and worked out as that where the data lives.
			const parseSumProduct = () => {
				const conditions = [];
				const values = [];
				const operand = () => {
					const token = current();
					const taken = rangeAt(position);
					if (!taken) useSumIfs();
					position += taken;
					if (token.type === "columns") return { wholeColumns: { start: token.start, end: token.end } };
					if (token.type === "cell") return resolvers.range(token.value, tokens[position - 1].value);
					const read = !/\d/.test(token.start) && resolvers.sheetColumns ? resolvers.sheetColumns : resolvers.sheetRange;
					if (!read) throw new Error("#REF!");
					return read(token.sheet, token.start, token.end);
				};
				// Conditions count as numbers once multiplied or turned by --.
				const product = () => {
					let factors = 0;
					let coerced = false;
					do {
						if (factors) consume("operator", "*");
						factors += 1;
						let minus = 0;
						while (at("-")) { consume("operator", "-"); minus += 1; }
						if (minus % 2) useSumIfs();
						coerced ||= minus > 0;
						if (!at("(")) { values.push(operand()); continue; }
						consume("punctuation", "(");
						const taken = rangeAt(position);
						if (taken && isComparison(tokens[position + taken])) {
							const range = operand();
							const operator = consume("operator").value;
							const value = parseConcat();
							if (Array.isArray(value)) useSumIfs();
							if (typeof value === "string" && value.startsWith("#")) throw new Error(value);
							conditions.push({ range, criterion: criterionFor(operator, value) });
						} else coerced = product() || coerced;
						consume("punctuation", ")");
					} while (at("*"));
					return coerced || factors > 1;
				};
				do {
					if (at(",")) consume("punctuation", ",");
					const found = conditions.length;
					if (!product() && conditions.length > found) refuse(resolvers, "gives SUMPRODUCT a condition by itself, which counts as nothing.", "Put -- before it, as in SUMPRODUCT(--(C:C=\"West\")), or use COUNTIFS.");
				} while (at(","));
				consume("punctuation", ")");
				const wholeValues = values.every(isWhole);
				if ((values.length > 1 && !wholeValues) || (!conditions.length && !values.length)) useSumIfs();
				const ranges = [...conditions.map((condition) => condition.range), ...values];
				const whole = ranges.filter(isWhole);
				if (whole.some((range) => range.wholeColumns.start !== range.wholeColumns.end || range.sheet !== whole[0].sheet) || (whole.length && whole.length !== ranges.length)) useSumIfs();
				if (!conditions.length && values.length > 1) return wholeProduct(values, resolvers);
				if (!conditions.length) return isWhole(values[0]) ? wholeSheetAggregate("SUM", values, resolvers) : formulaFunction("SUM", values);
				const pairs = conditions.flatMap((condition) => [condition.range, condition.criterion]);
				return conditionalAggregate(values.length ? "SUMIFS" : "COUNTIFS", values.length ? [values[0], ...pairs] : pairs, resolvers, values.slice(1).map((value) => value.wholeColumns.start));
			};
			const result = parseExpression();
			if (position !== tokens.length) throw new Error("#FORMULA!");
			if (!Array.isArray(result)) return result;
			// Where the answer goes into several cells (list-spill.js).
			if (resolvers.spill) return result;
			if (result.length === 1) return result[0];
			return severalValues(resolvers, "gives several values, one for each criterion or item, and a cell holds one.", "To total them put SUM( ) around it, as in =SUM(SUMIFS(…)). For each figure by itself, give one value or cell to a formula and fill it down.");
		} catch (error) {
			return error.message?.startsWith("#") ? error.message : "#FORMULA!";
		}
	}

	// writtenBack is tokens as the text of a formula again.
	function writtenBack(tokens) {
		const sheetName = (name) => `'${name.replaceAll("'", "''")}'`;
		return tokens.map((token) => {
			if (token.type === "string") return `"${token.value.replaceAll('"', '""')}"`;
			if (token.type === "sheetrange") return `${sheetName(token.sheet)}!${token.start}:${token.end}`;
			if (token.type === "sheetcell") return `${sheetName(token.sheet)}!${token.value}`;
			return token.type === "spill" ? `${token.value}#` : String(token.value);
		}).join("");
	}

	const api = { tokenizeFormula, expandNames, functionAliases, parseCellReference, evaluateFormulaExpression, properCase, textFormatSupported };
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.GridlineFormula = api;
})(globalThis);
