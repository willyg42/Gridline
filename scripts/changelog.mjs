#!/usr/bin/env node
// changelog.mjs keeps the changelog's unreleased entries as one small file per
// change in changes/, so pull requests merged one after another never edit the
// same lines of CHANGELOG.md. A release folds them in.
//
//   node scripts/changelog.mjs --check   checks every file in changes/
//   node scripts/changelog.mjs --fold    moves them under ## Unreleased
//
// A change file holds one or more sections, each a heading and its entries:
//
//   ### Fixed
//
//   - What a user sees now, in a sentence or two.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const sections = ["Added", "Changed", "Fixed", "Removed"];

// parseChange reads a change file into its sections' entries, or throws a
// message naming what is wrong with it.
export function parseChange(text, name = "change") {
	const parsed = new Map();
	let current = null;
	let entry = null;
	const lines = text.replace(/\r\n/g, "\n").split("\n");
	for (const [index, line] of lines.entries()) {
		const where = `${name}:${index + 1}`;
		const heading = /^### (.+)$/.exec(line);
		if (heading) {
			if (!sections.includes(heading[1].trim())) throw new Error(`${where}: the section must be one of ${sections.join(", ")}, not "${heading[1]}"`);
			current = heading[1].trim();
			if (!parsed.has(current)) parsed.set(current, []);
			entry = null;
			continue;
		}
		if (line.trim() === "") {
			entry = null;
			continue;
		}
		if (line.startsWith("- ")) {
			if (!current) throw new Error(`${where}: an entry comes after a heading such as "### Fixed"`);
			entry = [line];
			parsed.get(current).push(entry);
			continue;
		}
		// A long entry may carry on over indented lines.
		if (/^\s+\S/.test(line) && entry) {
			entry.push(line);
			continue;
		}
		throw new Error(`${where}: expected "### Section", "- entry" or an indented continuation`);
	}
	const entries = [...parsed.values()].flat();
	if (!entries.length) throw new Error(`${name}: it has no entries`);
	return new Map([...parsed].map(([section, list]) => [section, list.map((lines) => lines.join("\n"))]));
}

// foldChanges puts the changes' entries at the top of their sections under
// ## Unreleased, making a section where there is none, in the usual order.
export function foldChanges(changelog, changes) {
	const eol = changelog.includes("\r\n") ? "\r\n" : "\n";
	const lines = changelog.replace(/\r\n/g, "\n").split("\n");
	const start = lines.indexOf("## Unreleased");
	if (start < 0) throw new Error("CHANGELOG.md has no ## Unreleased section");
	let end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
	if (end < 0) end = lines.length;
	for (const section of sections) {
		const entries = changes.flatMap((change) => change.get(section) ?? []);
		if (!entries.length) continue;
		const at = lines.findIndex((line, index) => index > start && index < end && line === `### ${section}`);
		const block = entries.flatMap((entry) => entry.split("\n"));
		if (at >= 0) {
			lines.splice(at + 2, 0, ...block);
			end += block.length;
			continue;
		}
		// The new section goes before the first section that follows it in order.
		const later = sections.slice(sections.indexOf(section) + 1);
		let before = lines.findIndex((line, index) => index > start && index < end && later.some((name) => line === `### ${name}`));
		if (before < 0) before = end;
		const added = [`### ${section}`, "", ...block, ""];
		lines.splice(before, 0, ...added);
		end += added.length;
	}
	return lines.join(eol);
}

function changeFiles(root) {
	const dir = path.join(root, "changes");
	if (!fs.existsSync(dir)) return [];
	return fs
		.readdirSync(dir)
		.filter((file) => file.endsWith(".md") && file !== "README.md")
		.sort()
		.map((file) => path.join(dir, file));
}

function main() {
	const args = process.argv.slice(2);
	const root = process.cwd();
	const files = changeFiles(root);
	let changes;
	try {
		changes = files.map((file) => parseChange(fs.readFileSync(file, "utf8"), path.relative(root, file)));
	} catch (error) {
		console.error(error.message);
		process.exit(1);
	}
	if (args.includes("--fold")) {
		const file = path.join(root, "CHANGELOG.md");
		fs.writeFileSync(file, foldChanges(fs.readFileSync(file, "utf8"), changes));
		for (const change of files) fs.unlinkSync(change);
		console.log(`Folded ${files.length} change file(s) into CHANGELOG.md`);
		return;
	}
	if (args.includes("--check")) {
		console.log(`${files.length} change file(s) are well formed`);
		return;
	}
	console.error("usage: node scripts/changelog.mjs --check | --fold");
	process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
