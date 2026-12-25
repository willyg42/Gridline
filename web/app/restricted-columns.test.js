import test from "node:test";
import assert from "node:assert/strict";
import { derivedFromRestricted, derivedNote, offeredColumns, restrictedKeys, searchScopeWithout } from "./restricted-columns.js";

const columns = [
	{ key: "name", label: "Name", type: "text" },
	{ key: "dept", label: "Department", type: "text" },
	{ key: "pay", label: "Pay", type: "currency" },
	{ key: "band", label: "Pay band", type: "text" },
];

test("lists offer every column but the restricted ones", () => {
	assert.deepEqual(offeredColumns(columns, { restricted: ["pay"] }).map((column) => column.key), ["name", "dept", "band"]);
	assert.equal(offeredColumns(columns, { hidden: ["pay"] }), columns, "a hidden column is still offered");
	assert.deepEqual([...restrictedKeys({})], []);
});

test("calculated columns built from a restricted column are named, through others too", () => {
	const calculated = [
		{ key: "calc:ratio", label: "Compa-ratio", dependencies: ["pay", "dept"] },
		{ key: "calc:flag", label: "Above range", dependencies: ["calc:ratio"] },
		{ key: "calc:loop", label: "Loop", dependencies: ["calc:loop2"] },
		{ key: "calc:loop2", label: "Loop 2", dependencies: ["calc:loop"] },
		{ key: "calc:upper", label: "Upper name", dependencies: ["name"] },
	];
	const derived = derivedFromRestricted(calculated, { restricted: ["pay"] });
	assert.deepEqual(derived.map((column) => column.label), ["Compa-ratio", "Above range"]);
	assert.equal(derivedNote(derived), "Compa-ratio and Above range are built from a restricted column.");
	assert.equal(derivedNote(derived.slice(0, 1)), "Compa-ratio is built from a restricted column.");
	assert.equal(derivedNote([]), "");
	assert.deepEqual(derivedFromRestricted(calculated, {}), []);
});

test("restricting a column takes it out of the search", () => {
	const options = { textTypes: new Set(["text"]), limit: 8 };
	assert.deepEqual(searchScopeWithout(["band", "name"], columns, "band", options), ["name"], "a chosen scope drops it");
	assert.deepEqual(searchScopeWithout([], columns, "band", options), ["name", "dept"], "the table's own search becomes its other text columns");
	assert.deepEqual(searchScopeWithout([], columns, "pay", options), ["name", "dept", "band"], "a number column: the search still names its columns, so a table searching every column cannot match pay");
	assert.deepEqual(searchScopeWithout(["pay"], columns, "pay", options), ["name", "dept", "band"], "a search of only the restricted column becomes the other text columns, not the table's own");
	assert.deepEqual(searchScopeWithout([], columns, "dept", { ...options, restricted: new Set(["band"]) }), ["name"], "columns restricted before stay out");
});
