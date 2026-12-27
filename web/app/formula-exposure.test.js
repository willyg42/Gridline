import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ restrictedExposure }] = await loadBrowserModules(["./formula-exposure.js"]);
const columns = [
	{ key: "pay", label: "Pay", type: "currency" }, { key: "dept", label: "Dept", type: "text" },
	{ key: "name", label: "Name", type: "text" }, { key: "born", label: "Born", type: "date" },
	{ key: "calc_copy", label: "Copy", type: "number", calculated: true }, { key: "calc_band", label: "Band", type: "number", calculated: true },
];
const calculated = [{ key: "calc_copy", expression: "=[Pay]*1" }, { key: "calc_band", expression: "=NTILE(4,[Pay])" }];
const shows = (formula, restricted = ["pay"]) => restrictedExposure(formula, columns, calculated, new Set(restricted));

test("a formula that gives back a restricted column's own values is told from one that can be worked back, and from a rank or band", () => {
	for (const formula of ["=[Pay]", "=[Pay]*1", "=[Pay]+0", '=IF([Dept]="x",[Pay],[Pay])']) assert.equal(shows(formula), "own", formula);
	for (const formula of ["=[Pay]*2", "=[Pay]/SUM([Pay])", "=100-[Pay]"]) assert.equal(shows(formula), "near", formula);
	for (const formula of ["=NTILE(4,[Pay])", "=RANK([Pay])", '=IF([Pay]>5000,"High","Low")', "=SUM([Pay])"]) assert.equal(shows(formula), "result", formula);
	assert.equal(shows('=[Dept]&"x"'), "none");
});

test("it is told through another calculated column, and for text and dates", () => {
	assert.equal(shows("=[Copy]+0"), "own");
	assert.equal(shows("=[Band]+0"), "result", "a copy of a band is still a band");
	assert.equal(shows('="Name: "&[Name]', ["name"]), "own");
	assert.equal(shows("=LEFT([Name],1)", ["name"]), "result");
	assert.equal(shows("=[Born]", ["born"]), "own");
	assert.equal(shows("=YEAR([Born])", ["born"]), "result");
});
