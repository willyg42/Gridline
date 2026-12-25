import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ columnCommands }] = await loadBrowserModules(["./command-palette.js"]);

test("typing part of a column's name offers going to it", () => {
	const columns = [{ key: "order_id", label: "Order ID" }, { key: "net_sales", label: "Net sales" }, { key: "transactions", label: "Transactions" }];
	assert.deepEqual(columnCommands("transac", columns, false).map(({ name, group, letter }) => [name, group, letter]), [["Go to column Transactions", "Column C", "C"]]);
	assert.deepEqual(columnCommands("sales", columns, false).map((command) => command.letter), ["B"]);
	assert.deepEqual(columnCommands("s", columns, false), [], "one letter is too little to be a column");
	assert.deepEqual(columnCommands("sales", columns, true), [], "not on a pivot, which has no table columns");
	const many = Array.from({ length: 9 }, (_, index) => ({ key: `c${index}`, label: `Cost ${index}` }));
	assert.equal(columnCommands("cost", many, false).length, 5, "at most five");
});
