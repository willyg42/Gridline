import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ applyTheme, nextTheme, readTheme, themeKey }] = await loadBrowserModules(["./theme.js"]);

const storage = (value, fails = false) => ({ getItem: (key) => { if (fails) throw new Error("no storage"); return key === themeKey ? value : null; } });
const fakeRoot = () => ({ attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, removeAttribute(name) { delete this.attributes[name]; } });
const fakeButton = () => ({ attributes: {}, setAttribute(name, value) { this.attributes[name] = value; } });

test("an unknown or unreadable choice means follow the system", () => {
	assert.equal(readTheme(storage("dark")), "dark");
	assert.equal(readTheme(storage("purple")), "auto");
	assert.equal(readTheme(storage(null)), "auto");
	assert.equal(readTheme(storage("dark", true)), "auto");
});

test("the button cycles system, light, dark", () => {
	assert.deepEqual(["auto", "light", "dark"].map(nextTheme), ["light", "dark", "auto"]);
});

test("light and dark are set on the page; the system choice removes the attribute", () => {
	const root = fakeRoot();
	const button = fakeButton();
	applyTheme("dark", root, button);
	assert.equal(root.attributes["data-theme"], "dark");
	assert.match(button.title, /dark/);
	assert.equal(button.attributes["aria-label"], "Theme: dark");
	applyTheme("auto", root, button);
	assert.equal(root.attributes["data-theme"], undefined);
});
