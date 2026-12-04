#!/usr/bin/env node
// Refuses to pass when a credential or account detail is about to be committed
// or released. It never prints the text it matched: only the file, line and the
// name of the rule, so the report itself cannot leak what it found.
//
//   node scripts/check-secrets.mjs                  tracked and not-ignored files
//   node scripts/check-secrets.mjs --staged         only what is staged (pre-commit)
//   node scripts/check-secrets.mjs --history        every commit on every branch
//   node scripts/check-secrets.mjs --dir DIR        loose files in DIR (e.g. a build folder)
//   node scripts/check-secrets.mjs --values FILE    also look for the literal values in FILE
//
// --values reads KEY=VALUE lines (for example the private live-test settings
// kept outside the repository) and fails if any account name, user name,
// password, token or key body from it appears anywhere that is scanned. That is
// the check that catches a real value pasted into a doc or a test, which no
// generic pattern can recognise.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const maxFileBytes = 4 * 1024 * 1024;

// Names that must never be tracked, whatever they contain.
const forbiddenNames = [
	[/(^|\/)\.env(\..+)?$/, "environment file"],
	[/\.(p8|pem|key|p12|pfx|jks|keystore|passphrase)$/i, "key or certificate file"],
	[/(^|\/)(id_rsa|id_ed25519|rsa_key)[^/]*$/i, "private key file"],
	[/\.tfstate(\.backup)?$/i, "infrastructure state file"],
	[/(^|\/)\.gridline-dev(\/|$)/, "private live-test folder"],
];
const allowedNames = new Set([".env.example"]);

const placeholderHosts = /^(organization-account|myorg[\w-]*|orgname[\w-]*|xy12345[\w-]*|example[\w-]*|your[\w-]*|account[\w-]*|<[^>]*>|\$\{?[\w]+\}?)$/i;
const placeholderValue = /^(|""|''|change-?me|changeme|<[^>]*>|\$\{?[\w]+\}?|%[^%]*%|\.{3}|x{3,}|\*{3,}|your[\w-]*|placeholder|example|secret|none|null|todo)$/i;

const rules = [
	{
		name: "Snowflake account host",
		test: (line) => [...line.matchAll(/([A-Za-z0-9][A-Za-z0-9_.-]*)\.snowflakecomputing\.com/gi)].some((m) => !placeholderHosts.test(m[1].split(".")[0]) && !placeholderHosts.test(m[1])),
	},
	{ name: "signed token (JWT)", test: (line) => /eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{8,}/.test(line) },
	{ name: "cloud access key", test: (line) => /\bAKIA[0-9A-Z]{16}\b/.test(line) || /\bgh[pousr]_[A-Za-z0-9]{30,}\b/.test(line) },
	{
		name: "secret assigned a literal value",
		test: (line) => {
			const match = line.match(/\b((?:SNOWFLAKE|GRIDLINE)_[A-Z_]*(?:PASSWORD|PASSCODE|PASSPHRASE|PAT|TOKEN|SECRET|PRIVATE_KEY))\s*[=:]\s*["']?([^\s"'#]*)/);
			return Boolean(match) && !placeholderValue.test(match[2]) && !/[\\/]/.test(match[2]);
		},
	},
];

// scanText returns [{line, rule}] for every line that trips a rule.
export function scanText(text) {
	const findings = [];
	// A key block spans lines, so it is found in the whole text. A header alone
	// (as in code that parses keys) is fine; a header followed by key material is not.
	for (const match of text.matchAll(/-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----(?:\\n|\s)*[A-Za-z0-9+/=]{40,}/g)) {
		findings.push({ line: text.slice(0, match.index).split("\n").length, rule: "private key block" });
	}
	text.split("\n").forEach((line, index) => {
		for (const rule of rules) {
			if (rule.test(line)) findings.push({ line: index + 1, rule: rule.name });
		}
	});
	return findings;
}

export function forbiddenName(file) {
	const normal = file.replace(/\\/g, "/");
	if (allowedNames.has(path.posix.basename(normal))) return null;
	for (const [pattern, label] of forbiddenNames) if (pattern.test(normal)) return label;
	return null;
}

// secretValues turns KEY=VALUE text into the literal strings that must never
// appear. Only keys that name an account detail or a secret are used, and key
// files are read so their bodies are searched for too. Returns {label, value}.
export function secretValues(envText, readFile = (file) => fs.readFileSync(file, "utf8")) {
	const sensitive = /(ACCOUNT|USER|PASSWORD|PASSCODE|PASSPHRASE|PAT|TOKEN|SECRET|HOST|ORG)/i;
	const found = [];
	for (const raw of envText.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || line.startsWith("#")) continue;
		const at = line.indexOf("=");
		if (at < 1) continue;
		const key = line.slice(0, at).trim();
		const value = line.slice(at + 1).trim().replace(/^["']|["']$/g, "");
		if (/KEY_FILE|KEY_PATH|PASSPHRASE_FILE/i.test(key) && value) {
			try {
				const body = readFile(value);
				for (const piece of body.split(/\r?\n/)) {
					const trimmed = piece.trim();
					if (trimmed.length >= 24 && !trimmed.startsWith("-----")) found.push({ label: key, value: trimmed });
				}
			} catch { /* a missing key file is not this tool's problem */ }
			continue;
		}
		if (sensitive.test(key) && value.length >= 4 && !placeholderValue.test(value)) found.push({ label: key, value });
	}
	return found;
}

export function scanForValues(buffer, values) {
	const haystack = buffer.toString("latin1").toLowerCase();
	return values.filter(({ value }) => haystack.includes(value.toLowerCase())).map(({ label }) => label);
}

function git(args, options = {}) {
	return execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 30, ...options });
}

function candidateFiles(mode, directory) {
	if (directory) {
		const out = [];
		const walk = (dir) => {
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				const full = path.join(dir, entry.name);
				if (entry.isDirectory()) walk(full);
				else out.push(full);
			}
		};
		walk(directory);
		return out;
	}
	if (mode === "staged") return git(["diff", "--cached", "--name-only", "--diff-filter=ACMR"]).split("\n").filter(Boolean);
	return [...new Set([...git(["ls-files"]).split("\n"), ...git(["ls-files", "-o", "--exclude-standard"]).split("\n")])].filter(Boolean);
}

// The scanner's own source and tests have to describe what they look for.
const scannerFiles = /(^|\/)scripts\/check-secrets(\.test)?\.mjs$/;
const isScannerFile = (file) => scannerFiles.test(file.replace(/\\/g, "/"));

function looksBinary(buffer) {
	return buffer.subarray(0, 8000).includes(0);
}

function scanHistory(report) {
	const log = git(["log", "--all", "--no-color", "-p", "--no-ext-diff", "--format=commit %H"]);
	let commit = "";
	let file = "";
	let lineNumber = 0;
	for (const line of log.split("\n")) {
		if (line.startsWith("commit ")) { commit = line.slice(7, 19); continue; }
		if (line.startsWith("+++ b/")) { file = line.slice(6); continue; }
		if (isScannerFile(file) && !line.startsWith("diff --git ")) continue;
		const name = line.startsWith("diff --git ") ? forbiddenName(line.split(" b/").pop()) : null;
		if (name) report(`commit ${commit}: ${line.split(" b/").pop()}`, 0, name);
		if (!line.startsWith("+") || line.startsWith("+++")) continue;
		lineNumber += 1;
		for (const finding of scanText(line.slice(1))) report(`commit ${commit}: ${file}`, 0, finding.rule);
	}
	void lineNumber;
}

function main() {
	const args = process.argv.slice(2);
	const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
	const mode = args.includes("--staged") ? "staged" : "tree";
	const directory = option("--dir");
	const valuesFile = option("--values");
	let values = [];
	if (valuesFile) {
		if (!fs.existsSync(valuesFile)) {
			console.error("check-secrets: the --values file does not exist");
			process.exit(2);
		}
		values = secretValues(fs.readFileSync(valuesFile, "utf8"));
	}
	const problems = [];
	const report = (where, line, rule) => problems.push(`${where}${line ? `:${line}` : ""}  ${rule}`);

	if (args.includes("--history")) {
		scanHistory(report);
	} else {
		for (const file of candidateFiles(mode, directory)) {
			const label = forbiddenName(file);
			if (label && !directory) report(file, 0, label);
			let buffer;
			try {
				const stat = fs.statSync(file);
				if (!stat.isFile() || stat.size > maxFileBytes && !directory) continue;
				buffer = fs.readFileSync(file);
			} catch { continue; }
			const binary = looksBinary(buffer);
			if (!binary && !isScannerFile(file)) {
				for (const finding of scanText(buffer.toString("utf8"))) report(file, finding.line, finding.rule);
			}
			for (const label of scanForValues(buffer, values)) report(file, 0, `contains the value of ${label}`);
		}
	}
	if (problems.length) {
		console.error(`check-secrets: ${problems.length} problem(s). Nothing below shows the matched text.`);
		for (const problem of problems) console.error(`  ${problem}`);
		process.exit(1);
	}
	console.log(`check-secrets: clean${valuesFile ? " (including the private values)" : ""}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
