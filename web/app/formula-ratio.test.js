import assert from "node:assert/strict";
import { test } from "node:test";
import { ratioFormat } from "./formula-ratio.js";

test("money over money is a percentage, however the ratio is written", () => {
	for (const formula of [
		"=B2/C2", "=B4/B3-1", "=(B4-B3)/B3", "=1-B4/B3", "=-(B4-B3)/$B$3", "=B4/B3%", "=SUM(E:E)/SUM(F:F)", "=SUM(B2:B4)/SUM(C2:C4)-1",
		"='Q4 pack'!B2 / $C$2", "=ROUND(B4/B3-1,3)", "=IFERROR(B4/B3-1,0)", "=IF(B3=0,\"\",B4/B3-1)", "=B2/C2/(B3/C3)",
		"=A2/GETPIVOTDATA(\"Sum of Target sales\",Pivot!A1,\"Region\",\"West\")",
	]) assert.equal(ratioFormat(formula), "percent", formula);
});

test("a ratio multiplied up is a plain number, and an amount stays one", () => {
	for (const formula of ["=B4/B3*100", "=100*(B4-B3)/B3", "=B2/C2/D2"]) assert.equal(ratioFormat(formula), "number", formula);
	for (const formula of ["=A2/12", "=B2-C2", "=SUM(E:E)/COUNT(E:E)", "=B4/B3*B2", "=B2*1.1", "=B4+B3/B2", "=B4/B3&\"x\"", "=B4/B3>1", "=UNKNOWN(B4)/B3", "=B4/", "B4/B3"]) assert.equal(ratioFormat(formula), "", formula);
});

test("a lookup is measured by the cells it answers with", () => {
	const isMoney = ({ column }) => column === 4;
	assert.equal(ratioFormat("=XLOOKUP(A2,D:D,E:E)/XLOOKUP(A3,D:D,E:E)", isMoney), "percent");
	assert.equal(ratioFormat("=VLOOKUP(A2,C:G,3,FALSE)/E2-1", isMoney), "percent");
	assert.equal(ratioFormat("=XLOOKUP(E2,E:E,F:F)", isMoney), "", "no ratio");
	assert.equal(ratioFormat("=XLOOKUP(A2,D:D,E:E)/VLOOKUP(A2,C:G,4,FALSE)", isMoney), "", "money over a count");
});

test("money over a count keeps the money format", () => {
	const isMoney = ({ column, value }) => (value ? value !== "Orders" : column !== 2);
	assert.equal(ratioFormat("=B2/C2", isMoney), "");
	assert.equal(ratioFormat("=B2/D2", isMoney), "percent");
	assert.equal(ratioFormat("=A2/GETPIVOTDATA(\"Orders\",Pivot!A1)", isMoney), "");
});

test("a ratio worked out under LET names is a ratio too", () => {
	assert.equal(ratioFormat("=LET(x,SUMIFS('Worksheet 1'!E:E,'Worksheet 1'!C:C,\"West\"),x/A3)"), "percent");
	assert.equal(ratioFormat("=LET(a,B2,b,a*2,b)"), "", "no division");
	assert.equal(ratioFormat("=LET(a,B2,b,C2,a/b*100)"), "number");
	assert.equal(ratioFormat("=LET(a,B2,a/12)"), "", "money over a typed number stays money");
});

test("a weighted percentage is a percentage, and a weighted sum of money stays money", () => {
	const isMoney = ({ column }) => column === 4;
	assert.equal(ratioFormat("=SUMPRODUCT(E:E,G:G)/SUM(E:E)", isMoney), "percent");
	assert.equal(ratioFormat("=SUMPRODUCT('Worksheet 1'!E:E,'Worksheet 1'!G:G)/SUM('Worksheet 1'!E:E)", isMoney), "percent");
	assert.equal(ratioFormat("=SUMPRODUCT(E:E*G:G)/SUM(E:E)", isMoney), "percent");
	assert.equal(ratioFormat("=SUMPRODUCT(E2:E9,F2:F9)/SUM(F2:F9)", isMoney), "", "a price weighted by a count stays money");
	assert.equal(ratioFormat("=SUMPRODUCT(E:E,G:G)", isMoney), "");
});
