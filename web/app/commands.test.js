import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { commandById, commands, isPaletteKey, matchScore, rankCommands, recentLimit, shortcutText, withRecent, helpTopics } from "./commands.js";
import { glossary, startHere } from "./help-content.js";
import { loadBrowserModules } from "./test-env.js";

const [{ shortcutGroups }] = await loadBrowserModules(["./shortcuts.js"]);

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const runners = ["search", "goTo", "goToSpecial", "cellNote", "noteList", "pasteSpecial", "dataValidation", "circleInvalid", "clearCircles", "fillExamples", "protectSheet", "zoomIn", "zoomOut", "zoomReset", "groupColumns", "ungroupColumns", "clearOutline", "collapseGroup", "expandGroup", "collapsePivotGroup", "expandPivotGroup", "updatePivot", "blankSheet", "filterColumn", "tracePrecedents", "traceDependents", "traceRemove", "nameManager", "nextRegion", "previousRegion", "nextSheet", "previousSheet", "find", "shortcuts", "startHere", "glossary", "sortAscending", "sortDescending", "addCalculatedColumn", "copyAsShown", "copyAsShownWithHeaders"];

test("every command has a unique id, a name, a group, and either a control or a runner", () => {
	assert.equal(commandById.size, commands.length, "ids are unique");
	for (const command of commands) {
		assert.ok(command.name && command.group, command.id);
		assert.ok(Boolean(command.target) !== Boolean(command.runner), `${command.id} has exactly one of target and runner`);
		if (command.runner) assert.ok(runners.includes(command.runner), `${command.id} names a known runner`);
		if (command.target) assert.match(html, new RegExp(`id="${command.target.slice(1)}"`), `${command.id}'s control is on the page`);
	}
});

test("every page-wide shortcut in the sheet has a command, and every command shortcut is in the sheet", () => {
	const commandShortcuts = new Set(commands.flatMap((command) => [command.shortcut, ...(command.alternates || [])]).filter(Boolean));
	const pageWide = shortcutGroups.flatMap((group) => group.shortcuts).filter((shortcut) => ["document", "file", "sheet"].includes(shortcut.handler));
	for (const shortcut of pageWide) assert.ok(shortcut.combos.some((combo) => commandShortcuts.has(combo)), `"${shortcut.label}" has a command`);
	const listed = new Set(shortcutGroups.flatMap((group) => group.shortcuts).flatMap((shortcut) => shortcut.combos || []));
	for (const combo of commandShortcuts) assert.ok(listed.has(combo), `${combo} is in the shortcut sheet`);
});

test("a name, a synonym, or letters in order find a command; anything else finds nothing", () => {
	const first = (query, recent) => rankCommands(query, commands, recent)[0]?.id;
	assert.equal(first("pivot"), "pivot");
	assert.equal(first("summarise"), "pivot", "a synonym");
	assert.equal(first("save as"), "save-workbook-as");
	assert.equal(first("frz first"), "freeze-first-column", "letters in order");
	assert.equal(first("dark"), "theme");
	assert.equal(first("blank"), "blank-sheet", "not a new workbook");
	assert.equal(first("blank sheet"), "blank-sheet");
	assert.equal(first("update"), "update-pivot");
	assert.equal(first("refresh"), "refresh", "Refresh data still leads");
	assert.equal(first("columns", ["unfreeze"]), "columns", "a recent command does not outrank a better match");
	assert.equal(rankCommands("", commands, ["unfreeze"])[0].id, "unfreeze", "with no query the recent come first");
	assert.deepEqual(rankCommands("qqqzzz"), []);
	assert.ok(!rankCommands("fre").some((command) => command.id === "refresh"), "letters must fall in one word that starts with the first one");
	assert.ok(matchScore("filter", commandById.get("filter")) > matchScore("filter", commandById.get("clear-filters")), "a name that starts with the word ranks first");
});

test("with nothing typed, recent commands come first, most recent on top", () => {
	const ranked = rankCommands("", commands, ["chart", "refresh"]);
	assert.deepEqual(ranked.slice(0, 2).map((command) => command.id), ["chart", "refresh"]);
	assert.equal(ranked.length, commands.length);
	assert.deepEqual(withRecent(["a", "b", "c"], "b"), ["b", "a", "c"]);
	assert.equal(withRecent(["a", "b", "c", "d", "e"], "f").length, recentLimit);
});

test("shortcuts show with the platform's key names, and the palette key is Ctrl or Command with Shift and P", () => {
	assert.equal(shortcutText("Ctrl+Shift+S"), "Ctrl+Shift+S");
	assert.equal(shortcutText("Ctrl+Shift+S", true), "⌘⇧S");
	assert.equal(isPaletteKey({ ctrlKey: true, shiftKey: true, key: "P" }), true);
	assert.equal(isPaletteKey({ metaKey: true, shiftKey: true, key: "p" }), true);
	assert.equal(isPaletteKey({ ctrlKey: true, key: "p" }), false, "Ctrl+P stays the browser's print");
	assert.equal(isPaletteKey({ ctrlKey: true, shiftKey: true, altKey: true, key: "P" }), false);
});

test("typing a toolbar button's name finds that button's command first", () => {
	assert.equal(rankCommands("columns")[0].id, "columns");
	assert.equal(rankCommands("Columns")[0].id, "columns");
});

// firstrun (round 30): "last month" found nothing, though Help answers it.
test("words that name no command find the answer in Help", () => {
	const find = (query) => helpTopics(query, { questions: startHere, terms: glossary, deep: !rankCommands(query).length }).map((topic) => topic.name);
	assert.deepEqual(find("last month"), ["How do I compare this month with last month?", "Last calendar month"]);
	assert.deepEqual(find("credits"), ["Credits"]);
	assert.deepEqual(find("mail server"), ["How do I send a report every week?"], "in an answer's own words, when no command matches");
	assert.deepEqual(find("xyzzy"), []);
	assert.deepEqual(find("mo"), [], "two letters are too few");
	assert.deepEqual(helpTopics("credits", { questions: startHere, terms: glossary })[0].help, { tab: "words", title: "Credits" });
});
