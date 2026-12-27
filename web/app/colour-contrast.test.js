// Every text colour reads at 4.5:1 against the surfaces it sits on, and every
// focus, selection and state cue at 3:1, in the light, dark and system-dark
// themes. The values are read from the token blocks in styles.css.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");

function tokens(selector) {
	const start = css.indexOf(selector);
	assert.ok(start >= 0, `no ${selector} block`);
	const open = css.indexOf("{", start);
	const close = css.indexOf("\n}", open);
	const map = new Map();
	for (const match of css.slice(open + 1, close).matchAll(/(--[\w-]+):\s*([^;]+);/g)) map.set(match[1], match[2].trim());
	return map;
}

const light = tokens(":root {");
const themes = {
	light,
	dark: new Map([...light, ...tokens(':root[data-theme="dark"] {')]),
	"system dark": new Map([...light, ...tokens(':root:not([data-theme="light"]) {')]),
};

function parse(value, theme, depth = 0) {
	const reference = /^var\((--[\w-]+)\)$/.exec(value);
	if (reference) {
		assert.ok(depth < 5 && theme.has(reference[1]), `unknown token ${reference[1]}`);
		return parse(theme.get(reference[1]), theme, depth + 1);
	}
	let match = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value);
	if (match) return [0, 2, 4].map((at) => parseInt(match[1].slice(at, at + 2), 16)).concat(match[2] ? parseInt(match[2], 16) / 255 : 1);
	match = /^rgba?\(([^)]+)\)$/.exec(value);
	if (match) {
		const [r, g, b, a = 1] = match[1].split(",").map(Number);
		return [r, g, b, a];
	}
	throw new Error(`cannot read colour ${value}`);
}

function over(top, bottom) {
	const alpha = top[3];
	return [0, 1, 2].map((at) => top[at] * alpha + bottom[at] * (1 - alpha)).concat(1);
}

function luminance([r, g, b]) {
	const linear = (channel) => {
		const value = channel / 255;
		return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function contrast(foreground, background, theme) {
	const back = parse(theme.get(background), theme);
	const front = over(parse(theme.get(foreground), theme), back);
	const [high, low] = [luminance(front), luminance(back)].sort((a, b) => b - a);
	return (high + 0.05) / (low + 0.05);
}

const textPairs = [
	...["--ink", "--muted", "--text-muted", "--blue-text", "--positive", "--negative"].flatMap((text) => [[text, "--surface"], [text, "--canvas"]]),
	["--on-accent", "--blue"], ["--on-accent", "--danger-fill"], ["--on-accent", "--toast-fill"], ["--on-accent", "--hero-start"],
	["--blue-text", "--blue-soft"], ["--ink", "--blue-soft"],
	// The bars above a pivot and their links, and the calculated column panel's mark.
	["--purple-33-2", "--grey-96"], ["--purple-40", "--grey-96"], ["--purple-42", "--purple-94"], ["--purple-42", "--surface"],
];
const cuePairs = [
	["--blue", "--surface"], ["--selection-edge", "--surface"], ["--focus-soft", "--surface"], ["--warning", "--surface"],
	["--positive", "--surface"], ["--negative", "--surface"],
	...[0, 1, 2, 3, 4, 5].map((index) => [`--ref-${index}`, "--surface"]),
	...["cool", "warm", "blues"].flatMap((palette) => Array.from({ length: 8 }, (_, index) => [`--${palette}-${index + 1}`, "--surface"])),
];

for (const [name, theme] of Object.entries(themes)) {
	test(`text reads at 4.5:1 in the ${name} theme`, () => {
		const failures = textPairs.map(([text, back]) => [text, back, contrast(text, back, theme)]).filter(([, , ratio]) => ratio < 4.5);
		assert.deepEqual(failures.map(([text, back, ratio]) => `${text} on ${back}: ${ratio.toFixed(2)}`), []);
	});
	test(`focus, selection and state cues stand out at 3:1 in the ${name} theme`, () => {
		const failures = cuePairs.map(([cue, back]) => [cue, back, contrast(cue, back, theme)]).filter(([, , ratio]) => ratio < 3);
		assert.deepEqual(failures.map(([cue, back, ratio]) => `${cue} on ${back}: ${ratio.toFixed(2)}`), []);
	});
}

// Rules whose colour is not text to read at 4.5:1 on the page's surfaces: a
// control that is switched off, an icon (3:1, in cuePairs), text on a coloured
// fill set by another rule, and the printed page, which is always white.
const notOnSurface = [/:disabled/, /\.source-star/, /\.primary-metric/, /\.toast button/, /\.on-pale-fill/, /^#printView/];
// Shown on a dialog's surface only, never on the page behind it.
const onSurfaceOnly = [/\.sql-dialog-actions/];

// Every rule that names a text colour, with the background it sets itself or
// else the page's two surfaces, so a token used in a new place is covered too.
for (const [name, theme] of Object.entries(themes)) {
	test(`every text colour in the style sheet reads at 4.5:1 in the ${name} theme`, () => {
		const body = css.slice(css.indexOf("\n}\n", css.indexOf(':root:not([data-theme="light"]) {'))).replace(/\/\*[\s\S]*?\*\//g, "");
		const failures = [];
		let read = 0;
		for (const [, selector, rules] of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
			const text = /(?:^|[;\s])color:\s*var\((--[\w-]+)\)/.exec(rules)?.[1];
			const own = /(?:^|[;\s])background(?:-color)?:\s*([^;]+)/.exec(rules)?.[1].trim();
			const back = /^var\((--[\w-]+)\)$/.exec(own || "")?.[1];
			// A colour given by the script (a cell's bar) is no theme's token.
			if (!text || ![text, back || text].every((token) => theme.has(token)) || notOnSurface.some((each) => each.test(selector.trim()))) continue;
			for (const surface of back ? [back] : onSurfaceOnly.some((each) => each.test(selector)) ? ["--surface"] : ["--surface", "--canvas"]) {
				read += 1;
				const ratio = contrast(text, surface, theme);
				if (ratio < 4.5) failures.push(`${selector.trim().slice(0, 60)}: ${text} on ${surface} ${ratio.toFixed(2)}`);
			}
		}
		assert.ok(read > 300, `the rules were read: ${read}`);
		assert.deepEqual(failures, []);
	});
}

test("no literal colour is written outside the token blocks", () => {
	const body = css.slice(css.indexOf("\n}\n", css.indexOf(':root:not([data-theme="light"]) {')));
	const literals = [...body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|\b(?:white|black)\b(?!-)/gi)].map((match) => {
		const line = body.slice(0, match.index).split("\n").length;
		return `${match[0]} (${body.split("\n")[line - 1].trim().slice(0, 60)})`;
	});
	assert.deepEqual(literals, []);
});
