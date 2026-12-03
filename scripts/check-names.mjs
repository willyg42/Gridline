#!/usr/bin/env node
// Static check for ES-module refactors: every function or constant that a
// module uses must be defined in that module or imported into it. A missing
// import only fails at runtime, on the path that uses the name, so a refactor
// can pass a smoke test and still break a rarely used feature. This looks for
// that mistake without running anything.
//
//   node scripts/check-names.mjs web/app.js [--against OLD_FILE]
//
// Names come from `--against` (the file before the refactor) when given, which
// is the sharpest check; otherwise from the file's own function declarations.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const against = args.includes("--against") ? args[args.indexOf("--against") + 1] : null;
const target = args.find((arg) => !arg.startsWith("--") && arg !== against);
if (!target) {
	console.error("usage: node scripts/check-names.mjs FILE [--against OLD_FILE]");
	process.exit(2);
}

// Template literals keep only their ${...} expressions, since those are code.
const templateExpressions = (template) => [...template.matchAll(/\$\{((?:[^{}]|\{[^{}]*\})*)\}/g)].map((match) => match[1]).join("; ");

const stripNoise = (source) => source
	.replace(/\/\*[\s\S]*?\*\//g, " ")
	.replace(/(^|[^:\\])\/\/.*$/gm, "$1")
	.replace(/`(?:\\.|[^`\\])*`/gs, (template) => templateExpressions(template))
	.replace(/"(?:\\.|[^"\\\n])*"/g, '""')
	.replace(/'(?:\\.|[^'\\\n])*'/g, "''");

const read = (file) => stripNoise(fs.readFileSync(file, "utf8"));
const source = read(target);

function declared(text) {
	const names = new Set();
	for (const match of text.matchAll(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm)) names.add(match[1]);
	for (const match of text.matchAll(/^(?:export\s+)?(?:const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)) names.add(match[1]);
	for (const match of text.matchAll(/^(?:export\s+)?(?:const|let|var)\s+\{([^}]*)\}/gms)) {
		for (const part of match[1].split(",")) names.add(part.split(":").pop().split("=")[0].trim());
	}
	return names;
}

function imported(text) {
	const names = new Set();
	for (const match of text.matchAll(/import\s*\{([^}]*)\}\s*from/gs)) {
		for (const part of match[1].split(",")) {
			const piece = part.trim();
			if (piece) names.add(piece.split(/\s+as\s+/).pop().trim());
		}
	}
	for (const match of text.matchAll(/import\s+([A-Za-z_$][\w$]*)\s+from/g)) names.add(match[1]);
	return names;
}

const escapeName = (name) => name.replace(/\$/g, "\\$");
const occurrences = (name) => [...source.matchAll(new RegExp(`(?<=^|[^\\w$.]|\\.\\.\\.)${escapeName(name)}(?![\\w$])`, "g"))];

const known = new Set([...declared(source), ...imported(source)]);
const candidates = against ? declared(read(against)) : declared(source);

// Names the app modules export are also checked, by calls only (a local variable can
// share a name with a constant, but a call to an unimported function is a mistake).
const siblingDirectory = fileURLToPath(new URL("../web/app/", import.meta.url));
const siblingExports = new Set();
if (fs.existsSync(siblingDirectory)) {
	for (const file of fs.readdirSync(siblingDirectory).filter((name) => name.endsWith(".js") && !name.endsWith(".test.js"))) {
		if (path.resolve(siblingDirectory, file) === path.resolve(target)) continue;
		const text = read(path.join(siblingDirectory, file));
		for (const match of text.matchAll(/^export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm)) siblingExports.add(match[1]);
		for (const match of text.matchAll(/^export\s+(?:const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)) siblingExports.add(match[1]);
		for (const match of text.matchAll(/^export\s+const\s+\{([^}]*)\}/gms)) {
			for (const part of match[1].split(",")) siblingExports.add(part.split(":").pop().split("=")[0].trim());
		}
	}
}

const problems = [];
for (const name of siblingExports) {
	if (!name || known.has(name) || candidates.has(name)) continue;
	const calls = [...source.matchAll(new RegExp("(?<=^|[^\\w$.]|\\.\\.\\.)" + escapeName(name) + "\\s*\\(", "g"))];
	if (!calls.length) continue;
	const line = source.slice(0, calls[0].index).split("\n").length;
	problems.push(`${name} is called (${calls.length}x, first near line ${line}) but is neither defined nor imported in ${target}`);
}
for (const name of candidates) {
	if (known.has(name)) continue;
	// A use as an object key (`name:`) is not a reference to the function.
	const real = occurrences(name).filter((use) => !/^\s*:/.test(source.slice(use.index + name.length, use.index + name.length + 3)));
	if (real.length) {
		const line = source.slice(0, real[0].index).split("\n").length;
		problems.push(`${name} is used (${real.length}x, first near line ${line}) but is neither defined nor imported in ${target}`);
	}
}

const unused = [...imported(source)].filter((name) => occurrences(name).length <= 1);
if (unused.length) console.log(`note: imported but never used in ${target}: ${unused.join(", ")}`);
if (problems.length) {
	console.error(problems.join("\n"));
	process.exit(1);
}
console.log(`${target}: every name it used before is still defined or imported (${candidates.size} checked).`);
