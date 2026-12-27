// A name a module uses but never imports fails only when that line runs, as
// an error the person sees ("number is not defined"). This reads every module
// and looks for names other modules share that are used without an import.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const folder = new URL("./", import.meta.url);
const files = fs.readdirSync(folder).filter((name) => name.endsWith(".js") && !name.endsWith(".test.js"));

// codeOnly leaves out comments, the words of strings and templates, and
// patterns; the ${...} parts of a template are code, so they stay.
function codeOnly(source) {
	let out = "";
	// Each open template's depth of braces inside its ${...}.
	const braces = [];
	const skipTemplate = (at) => {
		for (; at < source.length; at += 1) {
			if (source[at] === "\\") at += 1;
			else if (source[at] === "`") return at + 1;
			else if (source.startsWith("${", at)) {
				braces.push(0);
				out += "(";
				return at + 2;
			}
		}
		return at;
	};
	for (let at = 0; at < source.length;) {
		const rest = source.slice(at, at + 2);
		const char = source[at];
		if (rest === "//") at = source.indexOf("\n", at) < 0 ? source.length : source.indexOf("\n", at);
		else if (rest === "/*") at = source.indexOf("*/", at) + 2;
		else if (char === "`") {
			out += ' "" ';
			at = skipTemplate(at + 1);
		} else if (char === '"' || char === "'" || (char === "/" && /(?:^|[(,=:[!&|?{};>+]|\breturn)\s*$/.test(out.slice(-40)))) {
			let inClass = false;
			for (at += 1; at < source.length && (source[at] !== char || inClass); at += 1) {
				if (source[at] === "\\") at += 1;
				else if (char === "/" && source[at] === "[") inClass = true;
				else if (source[at] === "]") inClass = false;
			}
			at += 1;
			out += '""';
		} else if (char === "}" && braces.at(-1) === 0) {
			braces.pop();
			out += ")";
			at = skipTemplate(at + 1);
		} else {
			if (braces.length && char === "{") braces[braces.length - 1] += 1;
			if (braces.length && char === "}") braces[braces.length - 1] -= 1;
			out += char;
			at += 1;
		}
	}
	return out;
}

const exportsOf = (code) => [...code.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)].map((match) => match[1]);

// unimported lists the shared names `code` calls or reads a member of, with
// nothing of that name imported or declared anywhere in it.
function unimported(code, shared) {
	return [...shared].filter((name) => {
		const word = name.replace(/\$/g, "\\$");
		const uses = [...code.matchAll(new RegExp(`(?<![\\w$.]|\\.\\.\\.)${word}(?=\\s*\\(|\\??\\.[A-Za-z_$])`, "g"))];
		if (!uses.length) return false;
		// A mention that is no call and reads no member may be an import, a
		// parameter or a declaration; one before a colon is an object's key.
		const mentions = [...code.matchAll(new RegExp(`(?<![\\w$.])${word}(?![\\w$]|\\s*:)`, "g"))].length;
		const declared = new RegExp(`(?:function\\*?|const|let|var|class)\\s+${word}(?![\\w$])`).test(code);
		return !declared && mentions === uses.length;
	});
}

test("every shared name a module uses is imported into it", () => {
	const sources = new Map(files.map((name) => [name, codeOnly(fs.readFileSync(new URL(name, folder), "utf8"))]));
	const shared = new Set([...sources.values()].flatMap(exportsOf));
	assert.ok(shared.size > 500 && shared.has("number"), "the shared names were read");
	const problems = [...sources].flatMap(([name, code]) => unimported(code, shared).map((missing) => `${name} uses ${missing}`));
	assert.deepEqual(problems, []);
});

test("a use inside a template with no import is found", () => {
	const shared = new Set(["number"]);
	const missing = "// A number\nannounce(`is a number field, ${number.format(3)} values`);";
	assert.deepEqual(unimported(codeOnly(missing), shared), ["number"]);
	assert.deepEqual(unimported(codeOnly(`import { number } from "./format.js";\n${missing}`), shared), []);
	assert.deepEqual(unimported("const f = (number) => number.toFixed(2);", shared), []);
	assert.deepEqual(unimported(codeOnly('// number.format is elsewhere\\nconst quote = /["`]/; say("number.format")'), shared), []);
});
