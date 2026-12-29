import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [labels, { state }, { registerActions }, { setCellContent }, { periodText }, { columnFormatKey }, { drillDetailFilters }] = await loadBrowserModules(["./number-labels.js", "./state.js", "./actions.js", "./grid-render.js", "./globals.js", "./cell-values.js", "./worksheet-names.js"]);

test("a number labels a pivot as its column shows it, a band by its edges, and a code stays as it is", (t) => {
	const before = { availableColumns: state.availableColumns, formats: state.formats };
	t.after(() => Object.assign(state, before));
	registerActions({ setCellContent });
	labels.registerNumberLabels();
	state.availableColumns = [{ key: "band", label: "Pay band", type: "currency", calculated: true }, { key: "store", label: "Store", type: "number" }, { key: "rate", label: "Rate", type: "number" }, { key: "region", label: "Region", type: "text" }];
	state.formats = { [columnFormatKey("rate")]: { numberFormat: "percent", decimals: 0 } };
	assert.equal(periodText(15000, "band"), "$15,000.00");
	assert.equal(periodText("15000", "band"), "$15,000.00", "a decimal the warehouse sent as text too");
	assert.equal(periodText(1001, "store"), null);
	assert.equal(periodText(0.25, "rate"), "25%");
	assert.equal(periodText("West", "region"), null);
	assert.equal(periodText(null, "band"), null);
	assert.equal(periodText("15000", "store@by5000"), "15,000 to under 20,000");
});

test("a band opens its own rows, and the blank band the rows without a number", () => {
	assert.deepEqual(drillDetailFilters([{ dimension: "pay@by5000from15000to22000$", value: "15000" }]), [{ column: "pay", operator: "greater_than_or_equal", value: "15000" }, { column: "pay", operator: "less_than", value: "20000" }]);
	assert.deepEqual(drillDetailFilters([{ dimension: "pay@by5000from15000to22000$", value: 10000 }]), [{ column: "pay", operator: "less_than", value: "15000" }]);
	assert.deepEqual(drillDetailFilters([{ dimension: "pay@by5000from15000to22000$", value: 22000 }]), [{ column: "pay", operator: "greater_than_or_equal", value: "22000" }]);
	assert.deepEqual(drillDetailFilters([{ dimension: "pay@by5000$", value: null }]), [{ column: "pay", operator: "is_blank", value: "" }]);
});
