// Padding, margins and gaps come from the spacing scale in styles.css, so the
// interface keeps one rhythm. Placement offsets (top, left and the like),
// sizes and borders are not spacing and are not checked.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const spacing = /(?<![-\w])((?:padding|margin)(?:-[a-z-]+)?|gap|row-gap|column-gap)\s*:\s*([^;}]+)/g;
const lineOf = (index) => css.slice(0, index).split("\n").length;

test("the spacing scale steps by 4 px, with a 2 px half step", () => {
	const scale = [...css.matchAll(/(--space-[\w]+):\s*(\d+)px;/g)].map(([, name, px]) => [name, Number(px)]);
	assert.ok(scale.length >= 8, "the scale is defined");
	for (const [name, px] of scale) assert.ok(px === 2 || px % 4 === 0, `${name} is ${px}px`);
});

test("every padding, margin and gap uses the spacing scale", () => {
	const loose = [];
	for (const match of css.matchAll(spacing)) {
		const literal = match[2].match(/(?<![\w.-])-?\d*\.?\d+px/g);
		if (literal) loose.push(`line ${lineOf(match.index)}: ${match[1]}: ${match[2].trim().slice(0, 50)}`);
	}
	assert.deepEqual(loose, []);
});

test("every spacing token used is defined", () => {
	const defined = new Set([...css.matchAll(/(--space-[\w]+):/g)].map((match) => match[1]));
	const unknown = [...css.matchAll(/var\((--space-[\w]+)\)/g)].map((match) => match[1]).filter((name) => !defined.has(name));
	assert.deepEqual([...new Set(unknown)], []);
});
