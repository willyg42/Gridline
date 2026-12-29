// The text patterns of REGEXMATCH, REGEXEXTRACT and REGEXREPLACE, as cells
// work them out. A pattern is read into a small program and run over the text
// one character at a time, following every way it could match at once, so the
// time it takes grows with the text and never with the number of ways to
// match: the browser's own matcher tries them one after another, and a pattern
// such as (a+)+b can hold it up for hours. The patterns are the ones the
// warehouse matches too; internal/formula/pattern.go checks the same rules.
(function attachTextPattern(root) {
	// How long a pattern and what replaces a match may be, how many steps a
	// pattern's program and how many groups, the longest text, and how much work
	// one cell may take, whatever the pattern and text.
	const limits = { pattern: 200, replacement: 500, program: 500, groups: 9, repeat: 100, text: 32767, work: 5_000_000 };

	const word = (code) => (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || code === 95 || (code >= 97 && code <= 122);
	const classes = {
		d: (code) => code >= 48 && code <= 57,
		w: word,
		s: (code) => code === 32 || code === 9 || code === 10 || code === 12 || code === 13,
	};
	const controls = { t: 9, n: 10, r: 13 };
	const invalid = () => new Error("#VALUE!");
	const punctuation = (character) => /^[ -/:-@[-^`{-~]$/.test(character);

	function parse(pattern) {
		const source = [...pattern];
		if (source.length > limits.pattern) throw invalid();
		let at = 0;
		let groups = 0;
		// escaped reads what follows a backslash: a test for a class, or a code.
		const escaped = () => {
			at += 1;
			const character = source[at];
			at += 1;
			if (character === undefined) throw invalid();
			if (Object.hasOwn(classes, character)) return { test: classes[character] };
			const lower = character.toLowerCase();
			if (character !== lower && Object.hasOwn(classes, lower)) return { test: (code) => !classes[lower](code) };
			if (Object.hasOwn(controls, character)) return { code: controls[character] };
			if (!punctuation(character)) throw invalid();
			return { code: character.codePointAt(0) };
		};
		const readClass = () => {
			at += 1;
			const negated = source[at] === "^";
			if (negated) at += 1;
			const tests = [];
			let first = true;
			while (source[at] !== "]") {
				if (source[at] === undefined || source[at] === "[") throw invalid();
				// A dash is itself only first, last or escaped.
				if (source[at] === "-" && !first && source[at + 1] !== "]") throw invalid();
				first = false;
				const from = source[at] === "\\" ? escaped() : { code: source[at++].codePointAt(0) };
				if (from.test) { tests.push(from.test); continue; }
				let to = from.code;
				if (source[at] === "-" && source[at + 1] !== undefined && source[at + 1] !== "]") {
					at += 1;
					if (source[at] === "[") throw invalid();
					const end = source[at] === "\\" ? escaped() : { code: source[at++].codePointAt(0) };
					if (end.test || end.code < from.code) throw invalid();
					to = end.code;
				}
				tests.push((code) => code >= from.code && code <= to);
			}
			if (first) throw invalid();
			at += 1;
			return { kind: "one", size: 1, test: (code) => tests.some((test) => test(code)) !== negated };
		};
		const assertion = (test) => ({ kind: "assert", size: 1, test });
		const atom = () => {
			const character = source[at];
			if (character === "(") {
				at += 1;
				if (source[at] === "?") throw invalid();
				groups += 1;
				if (groups > limits.groups) throw invalid();
				const index = groups;
				const inner = alternation();
				if (source[at] !== ")") throw invalid();
				at += 1;
				return { kind: "group", index, inner, size: inner.size + 2 };
			}
			if (character === "[") return readClass();
			if (character === "\\") {
				if (source[at + 1] === "b") {
					at += 2;
					return assertion((codes, place) => word(codes[place - 1] ?? -1) !== word(codes[place] ?? -1));
				}
				const { test, code } = escaped();
				return { kind: "one", size: 1, test: test || ((candidate) => candidate === code) };
			}
			if ("*+?{".includes(character)) throw invalid();
			at += 1;
			if (character === ".") return { kind: "one", size: 1, test: (code) => code !== 10 };
			if (character === "^") return assertion((codes, place) => place === 0);
			if (character === "$") return assertion((codes, place) => place === codes.length);
			const code = character.codePointAt(0);
			return { kind: "one", size: 1, test: (candidate) => candidate === code };
		};
		const quantifier = () => {
			const character = source[at];
			const simple = { "*": [0, Infinity], "+": [1, Infinity], "?": [0, 1] }[character];
			if (simple) { at += 1; return simple; }
			if (character !== "{") return null;
			const written = /^\{(\d{1,3})(?:(,)(\d{1,3})?)?\}/.exec(source.slice(at, at + 9).join(""));
			if (!written) throw invalid();
			at += written[0].length;
			const least = Number(written[1]);
			const most = written[3] !== undefined ? Number(written[3]) : written[2] ? Infinity : least;
			if (least > limits.repeat || (most !== Infinity && most > limits.repeat) || most < least) throw invalid();
			return [least, most];
		};
		const sequence = () => {
			const items = [];
			while (at < source.length && source[at] !== "|" && source[at] !== ")") {
				let item = atom();
				const range = quantifier();
				if (range) {
					if (item.kind === "assert" || (source[at] && "*+?{".includes(source[at]))) throw invalid();
					const [least, most] = range;
					const size = most === Infinity ? (least ? least * item.size + 1 : item.size + 2) : least * item.size + (most - least) * (item.size + 1);
					item = { kind: "repeat", inner: item, least, most, size };
				}
				items.push(item);
			}
			return { kind: "sequence", items, size: items.reduce((total, item) => total + item.size, 0) };
		};
		const alternation = () => {
			const choices = [sequence()];
			while (source[at] === "|") { at += 1; choices.push(sequence()); }
			return choices.length === 1 ? choices[0] : { kind: "choice", choices, size: choices.reduce((total, choice) => total + choice.size, 2 * (choices.length - 1)) };
		};
		const tree = alternation();
		if (at < source.length || !source.length || tree.size > limits.program) throw invalid();
		return { tree, groups };
	}

	// nullable is whether a part of a pattern can match without a character.
	const nullable = (node) => node.kind === "assert" || (node.kind === "group" && nullable(node.inner)) || (node.kind === "sequence" && node.items.every(nullable))
		|| (node.kind === "choice" && node.choices.some(nullable)) || (node.kind === "repeat" && (!node.least || nullable(node.inner)));

	// compile writes the steps a pattern takes: match one character, hold at a
	// place, note where a group starts or ends, or go two ways, the first
	// preferred.
	function compile(pattern) {
		const { tree, groups } = parse(pattern);
		const steps = [];
		const add = (step) => steps.push(step) - 1;
		const optional = (write) => {
			const fork = add({ op: "fork" });
			steps[fork].first = steps.length;
			write();
			steps[fork].second = steps.length;
			return fork;
		};
		const write = (node) => {
			if (node.kind === "one" || node.kind === "assert") add({ op: node.kind, test: node.test });
			else if (node.kind === "sequence") node.items.forEach(write);
			else if (node.kind === "group") {
				add({ op: "save", slot: node.index * 2 });
				write(node.inner);
				add({ op: "save", slot: node.index * 2 + 1 });
			} else if (node.kind === "choice") {
				const ends = [];
				node.choices.forEach((choice, index) => {
					if (index === node.choices.length - 1) { write(choice); return; }
					optional(() => { write(choice); ends.push(add({ op: "jump" })); });
				});
				for (const end of ends) steps[end].first = steps.length;
			} else {
				for (let count = 0; count < node.least - (node.most === Infinity ? 1 : 0); count += 1) write(node.inner);
				if (node.most !== Infinity) {
					// One more, and only then another: each is skipped to the end.
					const forks = [];
					for (let count = node.least; count < node.most; count += 1) forks.push(optional(() => write(node.inner)));
					for (const fork of forks) steps[fork].second = steps.length;
				} else if (node.least) {
					const start = steps.length;
					write(node.inner);
					add({ op: "fork", first: start, second: steps.length + 1 });
				} else if (nullable(node.inner)) {
					// What can match nothing is tried once or more, or not at all:
					// going round again on nothing would prefer an empty match.
					optional(() => {
						const start = steps.length;
						write(node.inner);
						add({ op: "fork", first: start, second: steps.length + 1 });
					});
				} else {
					const fork = optional(() => { write(node.inner); add({ op: "jump" }); });
					steps[steps.length - 1].first = fork;
				}
			}
		};
		write(tree);
		add({ op: "done" });
		return { steps, groups };
	}

	const compiled = new Map();
	function program(pattern) {
		const known = compiled.get(pattern);
		if (known) return known;
		const made = compile(pattern);
		if (compiled.size >= 50) compiled.delete(compiled.keys().next().value);
		compiled.set(pattern, made);
		return made;
	}

	// find is the first match at or after `from`: where it and its groups start
	// and end, or null. `budget` counts the work left for the cell.
	function find({ steps, groups }, codes, from, budget) {
		const seen = new Int32Array(steps.length).fill(-1);
		let found = null;
		let running = [];
		const follow = (into, start, place, places) => {
			const waiting = [[start, places]];
			while (waiting.length) {
				const [at, slots] = waiting.pop();
				if (seen[at] === place) continue;
				seen[at] = place;
				if ((budget.left -= 1) < 0) throw invalid();
				const step = steps[at];
				if (step.op === "jump") waiting.push([step.first, slots]);
				else if (step.op === "fork") waiting.push([step.second, slots], [step.first, slots]);
				else if (step.op === "assert") { if (step.test(codes, place)) waiting.push([at + 1, slots]); }
				else if (step.op === "save") {
					const noted = slots.slice();
					noted[step.slot] = place;
					waiting.push([at + 1, noted]);
				} else into.push([at, slots]);
			}
		};
		for (let place = from; place <= codes.length; place += 1) {
			// Later places are tried only until something matches: the first match wins.
			if (!found) {
				const slots = new Array(groups * 2 + 2).fill(-1);
				slots[0] = place;
				follow(running, 0, place, slots);
			}
			if (!running.length) {
				if (found) break;
				continue;
			}
			const next = [];
			for (const [at, slots] of running) {
				if ((budget.left -= 1) < 0) throw invalid();
				const step = steps[at];
				if (step.op === "done") {
					found = slots.slice();
					found[1] = place;
					// The ways after this one are less preferred.
					break;
				}
				if (place < codes.length && step.test(codes[place])) follow(next, at + 1, place + 1, slots);
			}
			running = next;
		}
		return found;
	}

	function reader(text, pattern) {
		const codes = Array.from(String(text ?? ""), (character) => character.codePointAt(0));
		if (codes.length > limits.text) throw invalid();
		const made = program(String(pattern ?? ""));
		const budget = { left: limits.work };
		const between = (start, end) => {
			let part = "";
			for (let at = start; at < end; at += 1) part += String.fromCodePoint(codes[at]);
			return part;
		};
		return { made, codes, between, find: (from) => find(made, codes, from, budget) };
	}

	const matches = (text, pattern) => reader(text, pattern).find(0) !== null;

	// extract is the first match, or its first group when the pattern has one;
	// null when nothing matches.
	function extract(text, pattern) {
		const { made, between, find: next } = reader(text, pattern);
		const found = next(0);
		if (!found) return null;
		const at = made.groups ? 2 : 0;
		return found[at + 1] < 0 ? "" : between(found[at], found[at + 1]);
	}

	// replacementParts reads what replaces a match: text, $1 to $9 for a group,
	// and $$ for a dollar sign.
	function replacementParts(replacement, groups) {
		const text = String(replacement ?? "");
		if ([...text].length > limits.replacement) throw invalid();
		return text.split(/(\$[$0-9])/).filter(Boolean).map((part) => {
			if (part === "$$") return "$";
			if (!/^\$\d$/.test(part)) return part;
			const group = Number(part[1]);
			if (!group || group > groups) throw invalid();
			return group;
		});
	}

	// replace puts the replacement in place of every match. An empty match right
	// after another match is passed over.
	function replace(text, pattern, replacement) {
		const { made, codes, between, find: next } = reader(text, pattern);
		const parts = replacementParts(replacement, made.groups);
		let result = "";
		let last = 0;
		let from = 0;
		while (from <= codes.length) {
			const found = next(from);
			if (!found) break;
			const [start, end] = found;
			result += between(last, start);
			if (end > last || start === 0) result += parts.map((part) => (typeof part === "number" ? between(found[part * 2], found[part * 2 + 1]) : part)).join("");
			if (result.length > limits.text) throw invalid();
			last = end;
			from = end > from ? end : from + 1;
		}
		return result + between(last, codes.length);
	}

	// check throws when a pattern, or what replaces its matches, cannot be used.
	function check(pattern, replacement = "") {
		replacementParts(replacement, program(String(pattern)).groups);
	}

	const api = { check, extract, limits, matches, replace };
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.GridlineTextPattern = api;
})(globalThis);
