import test from "node:test";
import assert from "node:assert/strict";
import { glossary, startHere } from "./help-content.js";

test("Start here answers the first questions in a few steps each", () => {
	assert.ok(startHere.length >= 6);
	for (const topic of startHere) {
		assert.match(topic.question, /\?$/, `${topic.question} reads as a question`);
		assert.ok(topic.steps.length >= 1 && topic.steps.length <= 4, `${topic.question} stays short`);
		for (const step of topic.steps) assert.ok(step.length < 240, `a step of "${topic.question}" is one or two sentences`);
	}
	const asked = startHere.map((topic) => topic.question).join(" ");
	for (const task of ["chart", "every week", "total", "come from"]) assert.match(asked, new RegExp(task), `a newcomer finds "${task}"`);
});

test("the words used here are explained in alphabetical order, once each", () => {
	const terms = glossary.map((entry) => entry.term);
	assert.deepEqual([...terms].sort((a, b) => a.localeCompare(b)), terms);
	assert.equal(new Set(terms).size, terms.length);
	for (const word of ["Account", "Role", "Warehouse", "Credits", "Schema", "Better / worse", "Partial period", "Snapshot all tables at this moment", "Query details", "Key pair", "Programmatic access token", "MFA passcode", "Single sign-on", "STARTTLS", "Latest whole month", "Last calendar month"]) assert.ok(terms.includes(word), `${word} is explained`);
	for (const entry of glossary) assert.match(entry.meaning, /\.$/, `${entry.term} is a sentence`);
});
