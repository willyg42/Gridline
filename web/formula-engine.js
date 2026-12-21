(function attachFormulaEngine(root) {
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
			const cellMatch = remaining.match(/^\$?[A-Za-z]+\$?\d+/);
			if (cellMatch && !/^[A-Za-z0-9_]/.test(remaining[cellMatch[0].length] || "")) {
				tokens.push({ type: "cell", value: cellMatch[0] });
				index += cellMatch[0].length;
				continue;
			}
			const identifierMatch = remaining.match(/^[A-Za-z_][A-Za-z0-9_]*/);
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
			else if ("(),:".includes(character)) tokens.push({ type: "punctuation", value: character });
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

	function binary(left, right, operator) {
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

	function isBlank(value) {
		return value === null || value === undefined || value === "";
	}

	function isoDate(value) {
		const match = String(value ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
		if (!match) throw new Error("#VALUE!");
		return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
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

	function formulaFunction(name, args) {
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
		if (name === "FLOOR") return Math.floor(toNumber(args[0]));
		if (name === "CEILING") return Math.ceil(toNumber(args[0]));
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
			if (args.length !== 4) throw new Error("#FORMULA!");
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
			return Math.round((toNumber(args[0]) + Number.EPSILON) * factor) / factor;
		}
		if (name === "AND" || name === "OR") {
			if (!args.length) throw new Error("#FORMULA!");
			return name === "AND" ? args.every(Boolean) : args.some(Boolean);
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
		if (!["SUM", "AVERAGE", "MIN", "MAX", "COUNT"].includes(name)) throw new Error("#NAME?");
		const numbers = args.flat(Infinity).map((value) => {
			if (value === null || value === "") return null;
			const numeric = Number(value);
			return Number.isFinite(numeric) ? numeric : null;
		}).filter((value) => value !== null);
		if (name === "COUNT") return numbers.length;
		if (name === "SUM") return numbers.reduce((total, value) => total + value, 0);
		if (!numbers.length) throw new Error(name === "AVERAGE" ? "#DIV/0!" : "#VALUE!");
		if (name === "AVERAGE") return numbers.reduce((total, value) => total + value, 0) / numbers.length;
		if (name === "MIN") return Math.min(...numbers);
		return Math.max(...numbers);
	}

	function evaluateFormulaExpression(expression, resolvers = {}) {
		try {
			const tokens = tokenizeFormula(expression.startsWith("=") ? expression.slice(1) : expression);
			let position = 0;
			const current = () => tokens[position];
			const at = (value) => current() !== undefined && current().type !== "string" && current().value === value;
			const consume = (type, value) => {
				const token = current();
				if (!token || token.type !== type || (value !== undefined && token.value !== value)) throw new Error("#FORMULA!");
				position += 1;
				return token;
			};
			const parseExpression = () => {
				let value = parseConcat();
				while (["=", "<>", "<", "<=", ">", ">="].some(at)) {
					const operator = consume("operator").value;
					value = compare(value, parseConcat(), operator);
				}
				return value;
			};
			const parseConcat = () => {
				let value = parseAdd();
				while (at("&")) {
					consume("operator", "&");
					value = String(value ?? "") + String(parseAdd() ?? "");
				}
				return value;
			};
			const parseAdd = () => {
				let value = parseTerm();
				while (at("+") || at("-")) {
					const operator = consume("operator").value;
					value = binary(value, parseTerm(), operator);
				}
				return value;
			};
			const parseTerm = () => {
				let value = parsePower();
				while (at("*") || at("/")) {
					const operator = consume("operator").value;
					value = binary(value, parsePower(), operator);
				}
				return value;
			};
			const parsePower = () => {
				let value = parseUnary();
				if (at("^")) { consume("operator", "^"); value = binary(value, parsePower(), "^"); }
				return value;
			};
			const parseUnary = () => {
				if (at("+")) { consume("operator", "+"); return toNumber(parseUnary()); }
				if (at("-")) { consume("operator", "-"); return -toNumber(parseUnary()); }
				return parsePrimary();
			};
			const parsePrimary = () => {
				const token = current();
				if (!token) throw new Error("#FORMULA!");
				if (token.type === "number" || token.type === "string") { position += 1; return token.value; }
				if (token.type === "cell") { position += 1; return resolvers.reference(token.value); }
				if (token.type === "identifier" && ["TRUE", "FALSE"].includes(token.value.toUpperCase())) {
					position += 1;
					return token.value.toUpperCase() === "TRUE";
				}
				if (token.type === "identifier") return parseFunction();
				if (token.type === "punctuation" && token.value === "(") { consume("punctuation", "("); const value = parseExpression(); consume("punctuation", ")"); return value; }
				throw new Error("#FORMULA!");
			};
			// parseGuarded evaluates an argument whose errors are the caller's to handle. After an
			// error it skips the rest of that argument so the next one still parses.
			const parseGuarded = () => {
				try {
					return parseExpression();
				} catch (error) {
					if (["#FORMULA!", "#NAME?"].includes(error.message)) throw error;
					let depth = 0;
					while (current() && !(depth === 0 && (at(",") || at(")")))) {
						if (at("(")) depth += 1;
						if (at(")")) depth -= 1;
						position += 1;
					}
					return errorValue;
				}
			};
			const parseFunction = () => {
				const name = consume("identifier").value.toUpperCase();
				consume("punctuation", "(");
				const args = [];
				if (!at(")")) {
					while (true) {
						if (current()?.type === "cell" && (tokens[position + 1]?.type === "punctuation" && tokens[position + 1].value === ":") && tokens[position + 2]?.type === "cell") {
							const start = consume("cell").value; consume("punctuation", ":"); const end = consume("cell").value;
							args.push(resolvers.range(start, end));
						} else if (name === "IFERROR") args.push(parseGuarded());
						else args.push(parseExpression());
						if (!at(",")) break;
						consume("punctuation", ",");
					}
				}
				consume("punctuation", ")");
				return formulaFunction(name, args);
			};
			const result = parseExpression();
			if (position !== tokens.length) throw new Error("#FORMULA!");
			return result;
		} catch (error) {
			return error.message?.startsWith("#") ? error.message : "#FORMULA!";
		}
	}

	const api = { tokenizeFormula, parseCellReference, evaluateFormulaExpression };
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.GridlineFormula = api;
})(globalThis);
