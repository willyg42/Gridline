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

	function formulaFunction(name, args) {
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
			const consume = (type, value) => {
				const token = current();
				if (!token || token.type !== type || (value !== undefined && token.value !== value)) throw new Error("#FORMULA!");
				position += 1;
				return token;
			};
			const parseExpression = () => {
				let value = parseConcat();
				while (["=", "<>", "<", "<=", ">", ">="].includes(current()?.value)) {
					const operator = consume("operator").value;
					value = compare(value, parseConcat(), operator);
				}
				return value;
			};
			const parseConcat = () => {
				let value = parseAdd();
				while (current()?.value === "&") {
					consume("operator", "&");
					value = String(value ?? "") + String(parseAdd() ?? "");
				}
				return value;
			};
			const parseAdd = () => {
				let value = parseTerm();
				while (current()?.value === "+" || current()?.value === "-") {
					const operator = consume("operator").value;
					value = binary(value, parseTerm(), operator);
				}
				return value;
			};
			const parseTerm = () => {
				let value = parsePower();
				while (current()?.value === "*" || current()?.value === "/") {
					const operator = consume("operator").value;
					value = binary(value, parsePower(), operator);
				}
				return value;
			};
			const parsePower = () => {
				let value = parseUnary();
				if (current()?.value === "^") { consume("operator", "^"); value = binary(value, parsePower(), "^"); }
				return value;
			};
			const parseUnary = () => {
				if (current()?.value === "+") { consume("operator", "+"); return toNumber(parseUnary()); }
				if (current()?.value === "-") { consume("operator", "-"); return -toNumber(parseUnary()); }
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
				if (token.value === "(") { consume("punctuation", "("); const value = parseExpression(); consume("punctuation", ")"); return value; }
				throw new Error("#FORMULA!");
			};
			const parseFunction = () => {
				const name = consume("identifier").value.toUpperCase();
				consume("punctuation", "(");
				const args = [];
				if (current()?.value !== ")") {
					while (true) {
						if (current()?.type === "cell" && tokens[position + 1]?.value === ":" && tokens[position + 2]?.type === "cell") {
							const start = consume("cell").value; consume("punctuation", ":"); const end = consume("cell").value;
							args.push(resolvers.range(start, end));
						} else args.push(parseExpression());
						if (current()?.value !== ",") break;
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
