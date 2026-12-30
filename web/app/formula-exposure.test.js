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
	assert.equal(shows("=LEFT([Name],1)", ["name"]), "some", "a one-letter code comes back whole");
	assert.equal(shows("=[Born]", ["born"]), "own");
	assert.equal(shows("=YEAR([Born])", ["born"]), "result");
});

test("a formula that can leave a value as it is does not say otherwise", () => {
	const some = [
		'=TEXT([Pay],"0")', '=TEXT([Pay],"$#,##0")', "=FLOOR([Pay])", "=FLOOR([Pay],100000000)", "=CEILING([Pay])", "=ROUND([Pay],-6)", "=ROUNDUP([Pay],-3)", "=ROUNDDOWN([Pay])", "=INT([Pay])",
		'=IF([Dept]="x",[Pay],0)', '=IFS([Dept]="x",[Pay],TRUE,0)', '=SWITCH([Dept],"x",[Pay],0)', '=IF([Dept]="x",LET(p,[Pay],p),0)', "=LEFT([Pay],3)", "=RIGHT([Pay],2)", "=MID([Pay],1,2)",
		"=WITHIN(SUM([Pay]),[Dept])", "=WITHIN(AVERAGE([Pay]),[Dept])", "=SUMIF([Dept],[Dept],[Pay])", '=LEN(LEFT("xxxxxxxxxxxx",[Pay]))', "=MONTH(DATE(2020,[Pay],1))",
	];
	for (const formula of some) assert.ok(["some", "near", "own"].includes(shows(formula)), `${formula}: ${shows(formula)}`);
	for (const formula of ["=VALUE([Pay])", "=CONCAT([Pay])", "=TRIM([Pay])", "=MAX([Pay],0)", "=ABS([Pay])", '=COALESCE([Pay],0)', '=TEXT([Pay],"0.00")', "=ROUND([Pay],2)", "=IFERROR([Pay],0)", "=LET(p,[Pay],p)"]) assert.equal(shows(formula), "own", formula);
	for (const formula of ["=UPPER([Name])", "=LOWER([Name])", "=TRIM([Name])", "=CONCAT([Name])", '=SUBSTITUTE([Name],"q","z")', "=LEFT([Name],20)"]) assert.equal(shows(formula, ["name"]), "own", formula);
	assert.notEqual(shows('=TEXTBEFORE([Name]," ")', ["name"]), "result");
	assert.notEqual(shows('=TEXT([Born],"mmm d, yyyy")', ["born"]), "result");
	assert.notEqual(shows("=EOMONTH([Born],0)", ["born"]), "result", "a date at a month's end comes back");
});

test("only what cannot give the value back is said to show a result", () => {
	for (const formula of ["=PERCENTRANK([Pay])", "=RANK.EQ([Pay])", "=WITHIN(RANK([Pay]),[Dept])", "=AVERAGE([Pay])", "=SIGN([Pay])", "=ISBLANK([Pay])", "=LEN([Pay])", "=AND([Pay]>1,[Pay]<9)", '=IFS([Pay]>9000,"A",[Pay]>4000,"B",TRUE,"C")', '=LET(high,[Pay]>5000,IF(high,"High","Low"))', "=NOT([Pay]>5)"]) assert.equal(shows(formula), "result", formula);
	for (const formula of ["=MONTH([Born])", "=QUARTER([Born])", "=WEEKDAY([Born])"]) assert.equal(shows(formula, ["born"]), "result", formula);
});

test("a value put together again from calculated columns is seen whole", () => {
	const parts = [["y", "=YEAR([Born])"], ["m", "=MONTH([Born])"], ["d", "=DAY([Born])"]];
	const more = [...columns, ...parts.map(([key]) => ({ key, label: key, type: "number", calculated: true }))];
	const calculatedParts = parts.map(([key, expression]) => ({ key, expression }));
	assert.equal(restrictedExposure("=DATE([y],[m],[d])", more, calculatedParts, new Set(["born"])), "own");
	assert.equal(restrictedExposure("=[y]", more, calculatedParts, new Set(["born"])), "result");
	const circle = [{ key: "y", expression: "=[m]" }, { key: "m", expression: "=[y]" }];
	assert.equal(restrictedExposure("=[y]", more, circle, new Set(["born"])), "some", "what cannot be told is not reassured about");
});

test("every function a calculated column accepts warns unless it is known to lose the value", async () => {
	const { formulaFunctions } = await import("./globals.js");
	const safe = new Set(["AND", "OR", "NOT", "ISBLANK", "ISNUMBER", "CONTAINS", "REGEXMATCH", "REGEXTEST", "SIGN", "LEN", "COUNT", "COUNTIF", "COUNTIFS", "RANK", "RANK.EQ", "PERCENTRANK", "PERCENTRANK.INC", "NTILE", "SUM", "AVERAGE", "MEDIAN", "PERCENTILE", "PERCENTILE.INC", "QUARTILE", "QUARTILE.INC", "IF", "IFS", "CHOOSE", "SWITCH", "LET", "WITHIN"]); // the last six as far as what they pick or hold
	const names = formulaFunctions("calculated").map((each) => each.name);
	assert.ok(names.length > 50);
	const reassured = [];
	for (const name of names) for (const args of ["[Pay]", "[Pay],2", "2,[Pay]", '[Pay],"0"', "[Pay],1,1"]) {
		const formula = `=${name}(${args})`;
		if (shows(formula) === "result") reassured.push(name);
	}
	assert.deepEqual([...new Set(reassured)].filter((name) => !safe.has(name)), []);
});

test("functions the app does not have are refused, so no column can be saved with them", async () => {
	const { compileCalculatedExpression } = await import("./globals.js");
	for (const formula of ["=SQRT([Pay])", '=LEN(REPT("x",[Pay]))']) assert.throws(() => compileCalculatedExpression(formula, columns), /#NAME\?|not available in a calculated column/, formula);
});
