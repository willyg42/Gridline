import assert from "node:assert/strict";
import test from "node:test";
import { foldChanges, parseChange } from "./changelog.mjs";

test("a change file reads as its sections' entries", () => {
	const change = parseChange("### Fixed\n\n- One fix.\n- A longer fix\n  that carries on.\n\n### Added\n\n- A feature.\n");
	assert.deepEqual([...change.keys()], ["Fixed", "Added"]);
	assert.deepEqual(change.get("Fixed"), ["- One fix.", "- A longer fix\n  that carries on."]);
	assert.deepEqual(change.get("Added"), ["- A feature."]);
});

test("a malformed change file names what is wrong", () => {
	assert.throws(() => parseChange("- No heading.\n", "changes/a.md"), /changes\/a\.md:1: an entry comes after a heading/);
	assert.throws(() => parseChange("### Fixes\n\n- A fix.\n"), /must be one of Added, Changed, Fixed, Removed/);
	assert.throws(() => parseChange("### Fixed\n\nA paragraph.\n"), /expected "### Section"/);
	assert.throws(() => parseChange("### Fixed\n"), /no entries/);
});

test("folding puts entries at the top of their sections under Unreleased", () => {
	const changelog = ["# Changelog", "", "## Unreleased", "", "### Added", "", "- Old feature.", "", "### Fixed", "", "- Old fix.", "", "## 0.1.0 - 2026-01-01", "", "### Fixed", "", "- Released fix.", ""].join("\n");
	const folded = foldChanges(changelog, [parseChange("### Fixed\n\n- New fix.\n"), parseChange("### Fixed\n\n- Second fix.\n\n### Changed\n\n- A change.\n")]);
	assert.equal(
		folded,
		["# Changelog", "", "## Unreleased", "", "### Added", "", "- Old feature.", "", "### Changed", "", "- A change.", "", "### Fixed", "", "- New fix.", "- Second fix.", "- Old fix.", "", "## 0.1.0 - 2026-01-01", "", "### Fixed", "", "- Released fix.", ""].join("\n"),
	);
});

test("folding into an empty Unreleased section makes the sections", () => {
	const folded = foldChanges("## Unreleased\n\n## 0.1.0\n", [parseChange("### Removed\n\n- Gone.\n"), parseChange("### Added\n\n- New.\n")]);
	assert.equal(folded, "## Unreleased\n\n### Added\n\n- New.\n\n### Removed\n\n- Gone.\n\n## 0.1.0\n");
});

test("folding keeps Windows line endings", () => {
	const folded = foldChanges("## Unreleased\r\n\r\n### Fixed\r\n\r\n- Old.\r\n", [parseChange("### Fixed\r\n\r\n- New.\r\n")]);
	assert.equal(folded, "## Unreleased\r\n\r\n### Fixed\r\n\r\n- New.\r\n- Old.\r\n");
});
