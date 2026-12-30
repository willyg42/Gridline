import assert from "node:assert/strict";
import test from "node:test";
import { readableSubject, shortPivotSubject, cutAtWord, recordNote, addressesProblem, endingQuestion, pivotSubject, ranText, ownerText, runLines, addSheetProblem, changedParts, changedText, definitionFingerprint, stableText, isAddress, cadenceText, emailProblem, emailToText, holdsShowing, nameTaken, parseRecipients, recipientsProblem, packSheetName, clockText, packSheets, pivotSheetName, uniqueSheetName, scheduleBody, timingBody, scheduleDetail, scheduleFormProblem, sourceText, columnsNote, hiddenBuiltLine, restrictedLines, typedNote, viewDifferences, suggestedScheduleName, automaticBase, runProblem, savedText, fixedDatesNote, chartFact, chartsText, scheduleFacts } from "./scheduled-exports-model.js";

const count = (value) => value.toLocaleString("en-US");

test("a schedule says when it runs in the reader's own clock", () => {
	assert.equal(clockText("07:30", "en-US"), "7:30 AM");
	assert.equal(clockText("17:05", "en-GB"), "17:05");
	assert.equal(cadenceText({ every: "day", at: "07:30" }, "en-US"), "Every day at 7:30 AM");
	assert.equal(cadenceText({ every: "weekday", at: "07:30" }, "en-US"), "Every weekday at 7:30 AM");
	assert.equal(cadenceText({ every: "week", weekday: 1, at: "06:00" }, "en-US"), "Every Monday at 6:00 AM");
	assert.equal(cadenceText({ every: "month", monthDay: 1, at: "08:00" }, "en-US"), "On the 1st of every month at 8:00 AM");
	assert.equal(cadenceText({ every: "month", monthDay: 22, at: "08:00" }, "en-US"), "On the 22nd of every month at 8:00 AM");
	assert.equal(cadenceText({ every: "month", monthDay: 31, at: "08:00" }, "en-US"), "On the 31st of every month (or the month's last day) at 8:00 AM");
	assert.equal(cadenceText({ every: "month", monthDay: -1, at: "18:00" }, "en-US"), "On the last day of every month at 6:00 PM");
});

test("a suggested name leaves out a field that does not fit, never half of one", () => {
	assert.equal(shortPivotSubject(["Net sales"], ["Region", "Business date"], [], 60), pivotSubject(["Net sales"], ["Region", "Business date"], []));
	assert.equal(shortPivotSubject(["Net sales"], ["Region", "Business date"], [], 30), "Net sales by Region");
	assert.equal(shortPivotSubject(["Net sales"], ["Region"], [], 12), "Net sales");
	assert.equal(shortPivotSubject(["25th percentile of Net sales", "90th percentile of Net sales"], [], [], 60), "25th percentile of Net sales and 1 more");
});

test("a monthly schedule sends its day", () => {
	assert.equal(scheduleBody({ name: "Close", every: "month", monthDay: "-1", at: "18:00" }, {}).monthDay, -1);
	assert.equal("monthDay" in scheduleBody({ name: "Daily", every: "day", monthDay: "5", at: "07:00" }, {}), false);
});

test("the list says what is next and how the last run went", () => {
	const fresh = { every: "day", at: "07:00", request: { format: "xlsx" }, next: "2026-12-28T07:00:00" };
	assert.equal(scheduleDetail(fresh, count, "en-US"), "Every day at 7:00 AM · XLSX, no chart · next Mon, Dec 28, 7:00 AM · not run yet");
	// While Run now is going, the line says so rather than "not run yet".
	assert.match(scheduleDetail(fresh, count, "en-US", { running: true }), /next Mon, Dec 28, 7:00 AM · running now: reading the table in Snowflake and writing the file$/);
	const ran = { ...fresh, lastRun: "2026-12-24T07:00:00", lastOutcome: "Written", lastFile: "Pack 2026-12-24 0700.xlsx", lastRows: 1250 };
	assert.match(scheduleDetail(ran, count, "en-US"), /last run Thu, Dec 24, 7:00 AM: File saved, 1,250 rows$/);
	assert.match(scheduleDetail({ ...ran, lastQueryId: "01b2-c3" }, count, "en-US"), /: File saved, 1,250 rows$/, "the query the run read is not in the line");
	assert.match(scheduleDetail({ ...ran, lastOutcome: "Written, cut short at the row limit (1,250 rows)" }, count, "en-US"), /: File saved, cut short at the row limit \(1,250 rows\)$/, "the count once");
	const skipped = { ...fresh, lastRun: "2026-12-24T07:00:00", lastOutcome: "Skipped: not connected to Snowflake" };
	assert.match(scheduleDetail(skipped, count, "en-US"), /: Skipped: not connected to Snowflake$/, "no row count when nothing was written");
	assert.match(scheduleDetail({ ...fresh, waiting: "Waiting for Gridline to connect to ACME as ANA" }, count, "en-US"), / · Waiting for Gridline to connect to ACME as ANA · not run yet$/);
});

test("a schedule names what it exports", () => {
	assert.equal(sourceText({ request: { source: "DB.S.ORDERS" } }), "ORDERS");
	assert.equal(sourceText({ request: { pivot: { source: "DB.S.ORDERS" } } }), "Pivot of ORDERS");
	assert.equal(sourceText({ request: { source: "DB.S.ORDERS" }, connection: "ACME as ANA" }), "ORDERS, on ACME as ANA");
});

test("the form sends a tidy schedule and says what is missing", () => {
	const definition = { source: "DB.S.T", format: "csv" };
	assert.deepEqual(scheduleBody({ name: "  Pack ", every: "week", weekday: "1", at: "07:00" }, definition), { name: "Pack", every: "week", weekday: 1, at: "07:00", export: definition });
	assert.equal(scheduleBody({ name: "Pack", every: "day", weekday: "3", at: "07:00" }, definition).weekday, 0, "the day only matters weekly");
	assert.equal(scheduleFormProblem({ name: " ", at: "07:00" }), "Name the scheduled export.");
	assert.equal(scheduleFormProblem({ name: "Pack", at: "" }), "Choose the time it runs.");
	assert.equal(scheduleFormProblem({ name: "Pack", at: "07:00" }), "");
});

// firstrun (round 32): one grey paragraph held it all, the chart in the middle.
test("the schedule form lists what is sent in a few lines, the chart first, and folds the rest away", () => {
	const chart = { type: "bar", title: "Sum of Net sales by Region" };
	const pivot = scheduleFacts({ pivot: true, format: "xlsx", chart, chartWritten: true, wholePeriods: true, latestPeriods: 2, plain: ["Running total", "% of row total"], notes: " The cell note is not in the file." });
	assert.deepEqual(pivot.facts, ["With its chart: bar chart, Sum of Net sales by Region.", "This pivot laid out as it is shown, with its filters, totals and order.", "Only the latest two whole periods in the data are kept, worked out again on each run."]);
	assert.deepEqual(pivot.more.slice(0, 2), ["Running total and % of row total are written as plain values; the headings say so.", "The cell note is not in the file."]);
	assert.match(pivot.more.at(-1), /^For several sheets in one file/);
	assert.match(scheduleFacts({ emails: true }).more.at(-2), /^Skip the email when there are no rows: .* an email is still sent, with a warning, when the table has no data at all/);
	const csv = scheduleFacts({ pivot: true, format: "csv", wholePeriods: true, leftOut: "Values from T are not in the file: T has no Status field.", typed: typedNote(1) });
	assert.deepEqual(csv.facts, ["No chart: only an Excel file has one.", "Every cell of this pivot, with its filters, one line per row and column, without total lines.", "Partial periods are left out, worked out again on each run.", "Values from T are not in the file: T has no Status field.", typedNote(1)], "what the file lacks is never folded away");
	assert.match(scheduleFacts({ pivot: true, format: "csv", other: true }).facts[1], /but not its Other row: only an Excel file has that\.$/);
	const view = scheduleFacts({ format: "csv", columns: "Column: Region.", size: "This view has 2,000,000 rows." });
	assert.deepEqual(view.facts, ["No chart: a chart goes with a pivot.", "Every row of this view, with its filters, search, sort and columns.", "Each run reads the table as it is then.", "Column: Region.", "This view has 2,000,000 rows."]);
	assert.deepEqual(view.more.map((line) => line.slice(0, 19)), ["A small text file b", "For several sheets "]);
});

test("an Excel schedule can hold more sheets, a pack named sheet by sheet", () => {
	const pack = { name: "Monday pack", sheet: "Region pivot", request: { format: "xlsx", pivot: { source: "DB.S.ORDERS" } }, sheets: [{ name: "Targets", request: { format: "xlsx" } }] };
	assert.deepEqual(packSheets(pack), [{ name: "Region pivot", index: -1 }, { name: "Targets", index: 0 }]);
	assert.deepEqual(packSheets({ name: "Rows", request: { format: "csv" } }), [{ name: "Rows", index: -1 }], "a schedule's own sheet is named for it when not named");
	assert.equal(sourceText(pack), "Pivot of ORDERS and 1 more sheet");
	assert.match(scheduleDetail({ ...pack, every: "day", at: "07:00" }, count, "en-US"), /XLSX, 2 sheets, no chart/);
	assert.equal(addSheetProblem(pack), "");
	assert.match(addSheetProblem({ name: "Rows", request: { format: "csv" } }), /Only an Excel/);
	const full = { ...pack, sheets: Array.from({ length: 9 }, (_, index) => ({ name: `S${index}` })) };
	assert.match(addSheetProblem(full), /at most 10 sheets/);
	assert.equal(scheduleBody({ name: "Pack", every: "day", at: "07:00" }, {}, " Region pivot ").sheet, "Region pivot");
});

test("an added sheet is named for what it shows, and named once in the pack", () => {
	assert.equal(pivotSheetName(["Region"], ["Month"]), "Region by Month");
	assert.equal(pivotSheetName(["Region", "Status"], []), "Region, Status");
	assert.equal(pivotSheetName([], ["Month"]), "By Month");
	assert.equal(pivotSheetName([], []), "Grand total");
	const pack = { name: "Monday pack", sheet: "Region", sheets: [{ name: "region (2)" }] };
	assert.equal(uniqueSheetName("Region", pack), "Region (3)");
	assert.equal(uniqueSheetName("Targets", pack), "Targets");
});

test("a pack's sheet is named as its worksheet tab, as a workbook's sheets are", () => {
	assert.equal(packSheetName("Monday sales", "Region by Month"), "Monday sales");
	assert.equal(packSheetName("Worksheet 2", "Region by Month"), "Worksheet 2", "a tab under its starting name keeps it, as a workbook does");
	assert.equal(packSheetName("Pivot", "Region by Month"), "Pivot");
	assert.equal(packSheetName("  ", "Orders"), "Orders");
});

test("typed recipients split as a mail program splits them, each once", () => {
	assert.deepEqual(parseRecipients("ana@example.com; ben@example.com\ncy@example.com, ana@example.com"), ["ana@example.com", "ben@example.com", "cy@example.com"]);
	assert.deepEqual(parseRecipients("  "), []);
	assert.equal(recipientsProblem([], false), "", "no one to email needs no mail server");
	assert.equal(recipientsProblem(["ana@example.com", "ben"], true), "ben is not an email address.");
	assert.match(recipientsProblem(["ana@example.com"], false), /Email settings/);
	assert.equal(recipientsProblem(Array.from({ length: 21 }, (_, i) => `p${i}@example.com`), true), "A schedule can email at most 20 people; this names 21.");
	assert.equal(recipientsProblem(["ben", "ana@example.com", "cy@", "dee@exa mple.com"], true), "ben, cy@ and dee@exa mple.com are not email addresses.", "every bad address is named at once");
	assert.deepEqual(parseRecipients("dm south@example.com; ana@example.com,\nben@example.com"), ["dm south@example.com", "ana@example.com", "ben@example.com"], "a space typo stays one entry");
	assert.equal(recipientsProblem(parseRecipients("dm south@example.com"), true), "dm south@example.com is not an email address.");
	// As the server checks them: no envelope parameters, brackets or quotes.
	for (const bad of ['"x NOTIFY=NEVER"@example.com', "x@example.com>", "a..b@example.com", "a@b@example.com", "ana@-example.com", "zoë@example.com"]) assert.equal(isAddress(bad), false, bad);
	for (const good of ["ana+tag@example.com", "o'brien@example.com", "Ana Silva <ana@example.com>", "ops@relay"]) assert.equal(isAddress(good), true, good);
});

test("a schedule's row names whom it emails, and its last run whether it did", () => {
	assert.equal(emailToText({}), "");
	// supply (round 23): a line of the schedule's own opens each message.
	assert.equal(emailToText({ emailTo: ["ana@example.com"], intro: "Please comment by Wednesday" }), "Emails ana@example.com, opening “Please comment by Wednesday”");
	assert.equal(scheduleBody({ name: "Pack", every: "day", at: "07:00", emailTo: ["ana@example.com"], intro: "  Please comment  " }, {}).intro, "Please comment");
	assert.equal("intro" in scheduleBody({ name: "Pack", every: "day", at: "07:00", intro: "No one to send it to" }, {}), false, "only with people to email");
	assert.equal(emailToText({ emailTo: ["a@x.io", "b@x.io"] }), "Emails a@x.io, b@x.io");
	assert.equal(emailToText({ emailTo: ["a@x.io", "b@x.io", "c@x.io", "d@x.io"] }), "Emails a@x.io, b@x.io and 2 more");
	const detail = scheduleDetail({ every: "day", at: "07:00", lastRun: "2026-12-28T07:00:00Z", lastOutcome: "Written", lastFile: "x.csv", lastRows: 3, lastEmailed: "Emailed to a@x.io" }, count, "en-US");
	assert.match(detail, /File saved, 3 rows · Emailed to a@x\.io$/);
	// To the people its row already names: said once.
	const same = scheduleDetail({ every: "day", at: "07:00", emailTo: ["a@x.io"], lastRun: "2026-12-28T07:00:00Z", lastOutcome: "Written", lastFile: "x.csv", lastRows: 3, lastEmailed: "Emailed to a@x.io" }, count, "en-US");
	assert.match(same, /File saved, 3 rows · emailed$/);
	assert.deepEqual(scheduleBody({ name: "N", every: "day", at: "07:00", emailTo: ["a@x.io"] }, {}).emailTo, ["a@x.io"]);
	assert.equal("emailTo" in scheduleBody({ name: "N", every: "day", at: "07:00" }, {}), false);
});

test("a file not emailed is named on its own line, not lost in the detail", () => {
	const schedule = { every: "day", at: "07:00", lastRun: "2026-12-28T07:00:00Z", lastOutcome: "Written", lastFile: "x.csv", lastRows: 3, lastEmailed: "Not emailed: 127.0.0.1 on port 2599 refused the connection. Check the port. The settings are in File › Scheduled exports › Email settings" };
	assert.match(emailProblem(schedule), /^Not emailed: .*Email settings$/);
	assert.doesNotMatch(scheduleDetail(schedule, count, "en-US"), /Not emailed/);
	assert.equal(emailProblem({ lastEmailed: "Emailed to a@x.io" }), "");
	assert.equal(emailProblem({}), "");
	const skipped = { ...schedule, lastRows: 0, lastEmailed: "Not emailed: no rows this time, as asked" };
	assert.equal(emailProblem(skipped), "", "skipping an empty file is what was asked, not a problem");
	assert.match(scheduleDetail(skipped, count, "en-US"), /Not emailed: no rows this time, as asked/);
});

test("a definition reads the same whatever its key order or file name", () => {
	const a = { format: "csv", fileName: "Region", pivot: { rows: ["region"], measures: [{ column: "net_sales", function: "sum" }] } };
	const b = { pivot: { measures: [{ function: "sum", column: "net_sales" }], rows: ["region"] }, fileName: "Renamed tab", format: "csv" };
	assert.equal(stableText(a), stableText(b));
	assert.notEqual(stableText(a), stableText({ ...a, pivot: { ...a.pivot, rows: ["month"] } }));
	const charted = (chart) => ({ ...a, format: "xlsx", pivotOptions: { chart: { type: "bar", title: "Net sales by Region", ...chart } } });
	assert.deepEqual(viewDifferences(charted({}), charted({ titlePeriods: true })), [], "a schedule made before titles named their periods is not said to have changed");
	assert.deepEqual(viewDifferences(charted({}), charted({ title: "Sales" })), ["its chart was changed"]);
});

test("a fingerprint is a short hash, and empty without hashing", async () => {
	const definition = { format: "csv", pivot: { rows: ["region"] } };
	const print = await definitionFingerprint(definition);
	assert.match(print, /^[0-9a-f]{32}$/);
	assert.equal(print, await definitionFingerprint({ ...definition, fileName: "x" }));
	assert.equal(await definitionFingerprint(definition, null), "");
});

test("only parts scheduled from the sheet showing that changed since are flagged", () => {
	const schedule = { name: "Monday pack", sheet: "Region", origin: "s1", fingerprint: "aaa", request: { format: "xlsx", pivot: {} }, sheets: [{ name: "Targets", origin: "s1", fingerprint: "bbb", request: { pivot: {} } }, { name: "Other", origin: "s2", fingerprint: "ccc", request: { pivot: {} } }, { name: "Old", request: { pivot: {} } }] };
	const showing = (now) => ({ origin: "s1", pivot: true, fingerprint: () => now });
	assert.deepEqual(changedParts(schedule, { ...showing("zzz"), pivot: false }), [], "rows showing where a pivot was scheduled: no swap offered");
	assert.deepEqual(changedParts(schedule, showing("aaa")).map((part) => part.sheet), [0]);
	assert.deepEqual(changedParts(schedule, showing("bbb")).map((part) => part.sheet), [null]);
	assert.deepEqual(changedParts(schedule, { origin: "s3", fingerprint: () => "zzz" }), []);
	assert.deepEqual(changedParts(schedule, showing("")), [], "no fingerprint now means no hint");
	assert.match(changedText({ sheet: null }, schedule, true), /^The pivot on this sheet has changed since Monday pack was scheduled; runs still send it as it was then\.$/);
	assert.match(changedText({ sheet: 0, name: "Targets" }, schedule, false), /view .* Monday pack \(its sheet Targets\)/);
});

test("the schedule form says whether the file has the pivot's chart, and why not", () => {
	assert.equal(chartFact({ format: "xlsx", chart: { type: "line", title: "" }, written: true }), "With its chart: line chart.");
	assert.equal(chartFact({ format: "xlsx", chart: null, written: false }), "No chart: this pivot has none.");
	assert.equal(chartFact({ format: "csv", chart: { type: "bar" }, written: false }), "No chart: only an Excel file has one.");
	assert.equal(chartFact({ format: "xlsx", chart: { type: "scatter", title: "x" }, written: false }), "No chart: a scatter chart stays on screen. Bar, line, pie and donut charts are sent.");
	assert.equal(chartFact({ format: "xlsx", chart: { type: "bar" }, written: false }), "No chart: the file does not have the value its bar chart plots.");
});

test("a schedule's row says whether its file has a chart", () => {
	const charted = { format: "xlsx", pivot: {}, pivotOptions: { chart: { type: "bar" } } };
	assert.equal(chartsText({ request: charted }), "with a chart");
	assert.equal(chartsText({ request: { format: "xlsx", pivot: {} } }), "no chart");
	assert.equal(chartsText({ request: { ...charted, format: "csv" } }), "no chart", "only an Excel file has one");
	assert.equal(chartsText({ request: { format: "xlsx" }, sheets: [{ name: "A", request: charted }] }), "1 chart");
	assert.equal(chartsText({ request: charted, sheets: [{ name: "A", request: charted }] }), "2 charts");
});

// firstrun (round 32): "has changed" did not say that only its chart was gone.
test("a changed pivot says what changed, once for each thing", () => {
	const chart = { type: "bar", value: 0, title: "Sales by Region", titlePeriods: true };
	const now = { fileName: "Pivot", format: "xlsx", pivot: { source: "S", search: "", filters: [], calculatedColumns: [], rows: ["region"], columns: [], measures: [{ function: "sum", column: "sales", format: "automatic", showAs: "normal", decimals: null }], limit: 500 }, pivotOptions: { values: [{ measure: 0, compareTo: 0 }], layout: { order: { value: 0, direction: "desc" } }, chart } };
	// As the server keeps it: without its empty parts and zeros.
	const kept = { source: "S", limit: 0, sort: "", filters: null, columns: null, fileName: "Pivot", format: "xlsx", pivot: { source: "S", search: "", filters: null, rows: ["region"], columns: null, measures: [{ function: "sum", column: "sales", format: "automatic" }], limit: 500 }, pivotOptions: { values: [{ measure: 0 }], layout: { order: { value: 0, direction: "desc" } }, chart } };
	const after = (pivot, options = {}, rest = {}) => ({ ...now, ...rest, pivot: { ...now.pivot, ...pivot }, pivotOptions: { ...now.pivotOptions, ...options } });
	const filters = [{ column: "region", operator: "equals", value: "West" }];
	assert.deepEqual(viewDifferences({ ...kept, pivotOptions: { ...now.pivotOptions } }, now), [], "nothing sent differs");
	assert.deepEqual(viewDifferences(kept, after({}, { chart: undefined })), ["its chart was removed"]);
	assert.deepEqual(viewDifferences(kept, after({ columns: ["status"] })), ["its column fields"]);
	assert.deepEqual(viewDifferences({ ...kept, pivotOptions: { ...kept.pivotOptions, chart: undefined } }, now), ["a chart was added"]);
	assert.deepEqual(viewDifferences(kept, after({}, { chart: { ...chart, type: "line" } })), ["its chart was changed"]);
	assert.deepEqual(viewDifferences(kept, after({ filters })), ["its filters"]);
	assert.deepEqual(viewDifferences(kept, after({ search: "18500" })), ["its search"]);
	assert.deepEqual(viewDifferences(kept, after({}, { wholePeriods: true, latestPeriods: 2 })), ["which periods it keeps"]);
	assert.deepEqual(viewDifferences(kept, after({}, { layout: { order: { value: 0, direction: "asc" } } })), ["its sort"]);
	assert.deepEqual(viewDifferences(kept, after({}, { layout: { order: { value: 0, direction: "desc", limit: 10 } } })), ["its Top N or value filter"]);
	assert.deepEqual(viewDifferences(kept, after({}, { layout: { order: { value: 0, direction: "desc" }, hideSubtotals: true } })), ["its subtotals"]);
	assert.deepEqual(viewDifferences(kept, after({ rows: ["store"] }, { chart: { ...chart, title: "Sales by Store" } })), ["its row fields"], "the chart's own title follows the fields");
	assert.deepEqual(viewDifferences(kept, after({ measures: [{ function: "avg", column: "sales" }] }, { chart: { ...chart, title: "Average" }, layout: { order: { value: 1, direction: "desc" } } })), ["its values"]);
	assert.deepEqual(viewDifferences(kept, after({ filters }, { chart: undefined })), ["its filters", "its chart was removed"]);
	assert.deepEqual(viewDifferences(kept, after({ limit: 5000, filters })), ["its filters", "its cell limit"]);
	assert.deepEqual(viewDifferences(kept, after({}, { emptyCells: "zero" })), ["its empty cells"], "a setting without a name here is still named");
	assert.match(changedText({ sheet: null }, { name: "Pack" }, true, ["its chart was removed"]), /since Pack was scheduled \(its chart was removed\); runs still send/);
});

test("the schedule dialog names the columns a view sends and the hidden ones it leaves out", () => {
	const all = [{ key: "region", label: "Region" }, { key: "month", label: "Month" }, { key: "pay", label: "Target sales" }, { key: "band", label: "Pay band" }];
	assert.equal(columnsNote(all.slice(0, 2), all), "2 columns: Region, Month. Left out, as they are hidden: Target sales, Pay band.");
	assert.equal(columnsNote(all, all), "4 columns: Region, Month, Target sales, Pay band.");
	assert.equal(columnsNote([all[0]], [all[0]]), "Column: Region.");
	const many = Array.from({ length: 11 }, (_, index) => ({ key: `c${index}`, label: `C${index}` }));
	assert.equal(columnsNote(many, many, 3), "11 columns: C0, C1, C2 and 8 more.");
	assert.equal(columnsNote([], all), "");
});

test("the schedule dialog says typed values are not in a scheduled file", () => {
	assert.equal(typedNote(1), "The value typed on this sheet is not in the file: each run reads Snowflake's.");
	assert.equal(typedNote(3), "The 3 values typed on this sheet are not in the file: each run reads Snowflake's.");
	assert.equal(typedNote(0), "");
});

test("an exceptions report can email only when it has rows", () => {
	const body = scheduleBody({ name: "Late stores", every: "day", at: "07:00", emailTo: ["ana@example.com"], onlyWithRows: true }, {});
	assert.equal(body.onlyWithRows, true);
	assert.equal("onlyWithRows" in scheduleBody({ name: "Late stores", every: "day", at: "07:00", onlyWithRows: true }, {}), false, "no one to email, nothing to hold back");
	assert.equal(emailToText({ emailTo: ["ana@example.com"], onlyWithRows: true }), "Emails ana@example.com, but skips a run with no rows");
	assert.equal(emailToText({ emailTo: ["ana@example.com"] }), "Emails ana@example.com");
});

test("a restricted column is named as restricted, and one built from it is pointed out", () => {
	const all = [{ key: "region", label: "Region" }, { key: "pay", label: "Net sales" }, { key: "band", label: "Pay band" }, { key: "notes", label: "Notes" }];
	const shown = [all[0], all[2]];
	const known = { restricted: new Set(["pay"]), derived: [all[2]] };
	// Each fact about restricted columns on a line of its own (hr, round 30).
	assert.equal(columnsNote(shown, all, 8, known), "2 columns: Region, Pay band. Left out, as they are hidden: Notes.");
	assert.deepEqual(restrictedLines(shown, all, 8, known), ["Left out, as it is restricted: Net sales.", "Pay band is built from a restricted column and is in the file."]);
	assert.deepEqual(restrictedLines([all[0]], all.slice(0, 2), 8, known), ["Left out, as it is restricted: Net sales."], "a derived column left out is not named");
	assert.deepEqual(restrictedLines(shown, all), []);
});

test("a second schedule cannot take an existing one's name", () => {
	const existing = [{ name: "Weekly sales by region" }];
	assert.match(nameTaken(" weekly SALES by region ", existing), /A schedule named Weekly sales by region already exists/);
	assert.equal(nameTaken("Monthly sales", existing), "");
	assert.equal(nameTaken("", existing), "", "an empty name is left to the form's own check");
});

test("a file's chart switches rows and columns as on screen, except a combo chart", () => {
	const more = (chart) => scheduleFacts({ pivot: true, format: "xlsx", chart, chartWritten: true }).more.join(" ");
	assert.doesNotMatch(more({ type: "line", switched: true }), /switched/);
	assert.match(more({ type: "bar", switched: true, lineMeasures: [1] }), /rows and columns are switched only on screen/);
	assert.doesNotMatch(more({ type: "bar" }), /switched/);
});

test("a schedule names the columns built from a restricted one as the sheet does", async () => {
	const { restrictedLines, pivotRestrictedNote } = await import("./scheduled-exports-model.js");
	const shown = [{ key: "region", label: "Region" }, { key: "__calculated__be12", label: "Pay band" }, { key: "__calculated__c491", label: "Share of dept" }];
	const derived = [{ key: "__calculated__be12", name: "Pay band" }, { key: "__calculated__c491", name: "Share of dept" }];
	assert.match(restrictedLines(shown, shown, 8, { restricted: new Set(["net_sales"]), derived })[0], /^Pay band, Share of dept are built from a restricted column/);
	const pivot = { rows: ["region"], columns: ["__calculated__be12"], measures: [{ function: "sum", column: "__calculated__c491" }] };
	assert.equal(pivotRestrictedNote(pivot, shown, { restricted: new Set(["net_sales"]), derived }), "Pay band and Share of dept are restricted or built from a restricted column, and the file has what they show in this pivot.");
	assert.equal(pivotRestrictedNote({ rows: ["region"], measures: [{ function: "count" }] }, shown, { derived }), "", "a pivot that uses none says nothing");
});

// steward (round 23): no schedule owner, and only the last run in the dialog.
test("a schedule says who made it and lists its runs", () => {
	const created = new Date(2026, 11, 1, 9, 0).toISOString();
	assert.equal(ownerText({ created, createdBy: "ANA" }, "en-US"), "Made by ANA on Dec 1, 2026");
	assert.equal(ownerText({ created }, "en-US"), "Made Dec 1, 2026", "demo data names no one");
	assert.equal(ownerText({}, "en-US"), "");
	const at = new Date(2026, 11, 7, 7, 0).toISOString();
	const lines = runLines({ runs: [{ at, outcome: "complete", file: "a.csv", rows: 1, runNow: true, emailed: "Emailed to ana@example.com" }, { at, outcome: "failed" }] }, String, "en-US");
	assert.equal(lines.length, 2);
	assert.match(lines[0], /: complete · 1 row · Run now · Emailed to ana@example\.com$/);
	assert.match(lines[1], /: failed$/);
	assert.deepEqual(runLines({}, String), []);
	// steward (round 24): a run's log did not say which columns it sent.
	assert.match(runLines({ runs: [{ at, outcome: "Written", rows: 2, queryId: "01b2-c3", columns: ["Region", "Net sales"] }] }, String, "en-US")[0], /: File saved · Snowflake query ID: 01b2-c3 · Columns: Region, Net sales$/);
	assert.match(runLines({ runs: [{ at, outcome: "Written, cut short at the row limit (5000 rows)", file: "a.csv", rows: 5000 }] }, String, "en-US")[0], /\(5000 rows\)$/, "the count once");
});

// firstrun (round 25): a daily CSV of the 1.2 billion-row sheet was offered
// with no word of its size.
test("a schedule of a view past a spreadsheet's size says so, and how to keep it small", async () => {
	const { viewSizeNote } = await import("./scheduled-exports-model.js");
	const format = (value) => value.toLocaleString("en-US");
	assert.match(viewSizeNote(1_248_395_172, { formatNumber: format }), /^This view has 1,248,395,172 rows: every run writes as many as the export limit allows.+Filter the view, or schedule a pivot of it/);
	assert.match(viewSizeNote(2_000_000, { estimated: true, formatNumber: format }), /^This view has about 2,000,000 rows/);
	assert.equal(viewSizeNote(86), "");
	assert.equal(viewSizeNote(null), "");
});

// steward (round 25): after a restricted column was taken out of a schedule
// it still said "the view has changed", as the server keeps the request
// without its empty parts; when something else differs it now says what.
test("a view that differs only as the server keeps it, or not at all, has no differences", () => {
	const scheduled = { source: "S", columns: ["order_id", "region"], direction: "asc", filters: [], limit: 250, search: "", sort: "", format: "csv" };
	const current = { source: "S", columns: ["order_id", "region"], direction: "asc", filters: [], search: "", sort: "", calculatedColumns: [], thenBy: [], searchColumns: ["order_id", "region"], format: "csv" };
	assert.deepEqual(viewDifferences(scheduled, current), []);
	const label = (key) => ({ net_sales: "Net sales", pay: "Pay" })[key] || key;
	assert.deepEqual(viewDifferences(scheduled, { ...current, columns: ["order_id", "region", "net_sales"] }, label), ["now shows Net sales"]);
	assert.deepEqual(viewDifferences({ ...scheduled, columns: ["order_id", "region", "pay"] }, current, label), ["no longer shows Pay"]);
	assert.deepEqual(viewDifferences(scheduled, { ...current, columns: ["region", "order_id"] }), ["column order"]);
	assert.deepEqual(viewDifferences(scheduled, { ...current, sort: "region", direction: "desc", filters: [{ column: "region", operator: "equals", value: "West" }], search: "R1" }), ["sort", "filters", "search"]);
	const calc = { key: "c1", name: "Band", formula: "=[Pay]>1" };
	assert.deepEqual(viewDifferences({ ...scheduled, calculatedColumns: [calc] }, { ...current, calculatedColumns: [{ ...calc, formulaLeftOut: true }] }), [], "a formula marked as left out is no change");
	assert.deepEqual(viewDifferences({ ...scheduled, calculatedColumns: [calc] }, { ...current, calculatedColumns: [{ ...calc, formula: "=[Pay]>2" }] }), ["calculated columns"]);
	assert.equal(viewDifferences({ ...scheduled, pivot: { rows: [] } }, current), null, "rows and a pivot are not compared");
	assert.equal(changedText({ sheet: null }, { name: "Daily" }, false, ["now shows Net sales", "sort"]), "The view on this sheet has changed since Daily was scheduled (now shows Net sales; sort); runs still send it as it was then.");
});

// hr (round 25): two schedules of one sheet were both named for the table.
test("a new schedule is named for its sheet and how often it runs", () => {
	assert.equal(suggestedScheduleName("Worksheet 1", "day"), "Worksheet 1 - Daily");
	assert.equal(suggestedScheduleName("Pay review", "weekday"), "Pay review - Weekdays");
	assert.equal(suggestedScheduleName("Pay review", "week"), "Pay review - Weekly");
	assert.equal(suggestedScheduleName("Pay review", "month"), "Pay review - Monthly");
	assert.equal(suggestedScheduleName(" ", undefined), "Export");
});

// first-time (round 25): after Schedule the form started afresh and it looked as if nothing was saved.
test("a saved schedule is named with when it next runs", () => {
	const next = new Date(2026, 11, 27, 7, 0).toISOString();
	const text = savedText({ name: "Worksheet 1 - Daily", next, emailTo: ["ana@example.com"], onlyWithRows: true }, "Scheduled exports", "en-US");
	assert.match(text, /^Scheduled: Worksheet 1 - Daily, next run Sun, Dec 27, 7:00\sAM\. Files go to the Scheduled exports folder\. Each one is emailed to ana@example\.com, except when there are no rows\.$/);
	assert.equal(savedText({ name: "A" }, "X"), "Scheduled: A. Files go to the X folder.");
});

// first-time (round 26): Add this pivot stayed on for a schedule already sending it.
test("a schedule holds the sheet showing when a part came from it unchanged", () => {
	const showing = { origin: "sheet-1", pivot: true, fingerprint: (format) => (format === "xlsx" ? "f-now" : "") };
	const pivotRequest = { format: "xlsx", pivot: { rows: ["region"] } };
	assert.equal(holdsShowing({ origin: "sheet-1", fingerprint: "f-now", request: pivotRequest }, showing), true);
	assert.equal(holdsShowing({ origin: "sheet-1", fingerprint: "f-old", request: pivotRequest }, showing), false, "changed since: adding it is how to send both");
	assert.equal(holdsShowing({ origin: "sheet-2", fingerprint: "f-now", request: pivotRequest }, showing), false, "from another worksheet");
	assert.equal(holdsShowing({ origin: "sheet-9", fingerprint: "x", request: { format: "xlsx" }, sheets: [{ origin: "sheet-1", fingerprint: "f-now", request: { pivot: {} } }] }, showing), true, "as an added sheet");
	assert.equal(holdsShowing({ origin: "sheet-1", fingerprint: "f-now", request: { format: "xlsx" } }, showing), false, "a view from the sheet is not the pivot");
	assert.equal(holdsShowing({ origin: "sheet-1", fingerprint: "f-now", request: pivotRequest }, null), false);
	// firstrun (round 36): a schedule an earlier version made has another fingerprint for the same pivot.
	const sends = { ...showing, sends: (request) => request === pivotRequest };
	const earlier = { origin: "sheet-1", fingerprint: "f-old", request: pivotRequest };
	assert.deepEqual([changedParts(earlier, showing).length, changedParts(earlier, sends).length, holdsShowing(earlier, sends)], [1, 0, true]);
});

test("editing a schedule sends its name and times, not what it exports or whom it emails", () => {
	const form = { name: " Monday pack ", every: "week", weekday: "1", monthDay: "4", at: "06:30", emailTo: ["ana@example.com"], onlyWithRows: true, intro: "Hello" };
	assert.deepEqual(timingBody(form), { name: "Monday pack", every: "week", weekday: 1, at: "06:30" });
	assert.deepEqual(timingBody({ ...form, every: "month" }), { name: "Monday pack", every: "month", weekday: 0, monthDay: 4, at: "06:30" });
});

test("a schedule over fixed dates says every run covers the same ones", () => {
	const columns = [{ key: "day", label: "Business date", type: "date" }, { key: "region", label: "Region", type: "text" }];
	const note = fixedDatesNote([{ column: "day", operator: "between", value: "2026-09-01", valueTo: "2026-09-30" }, { column: "region", operator: "equals", value: "West" }], columns);
	assert.match(note, /^Every run covers the same dates: Business date Between /);
	assert.match(note, /Last N days, weeks or months/);
	assert.ok(!note.includes("West"));
	assert.equal(fixedDatesNote([{ column: "day", operator: "last_n_months", value: "2" }, { column: "region", operator: "equals", value: "West" }], columns), "");
	assert.equal(fixedDatesNote([], columns), "");
});

// supply (round 28): "... - Monthly" stayed the name of a weekly schedule.
test("a schedule's suggested name is told from one a person gave", () => {
	assert.equal(automaticBase("Region by month - Monthly", "month"), "Region by month");
	assert.equal(automaticBase("Region by month - Monthly (2)", "month"), "Region by month");
	assert.equal(automaticBase("Region by month - Monthly", "week"), "", "it does not say how often it runs");
	assert.equal(automaticBase("Exceptions", "week"), "");
});

test("a last run that wrote no file is a problem to notice", () => {
	assert.equal(runProblem({ lastOutcome: "Failed: the folder is not there" }), "The last run wrote no file. Run now tries it again.");
	assert.equal(runProblem({ lastOutcome: "Written", lastFile: "a.xlsx" }), "");
	assert.equal(runProblem({}), "", "not run yet");
});

test("a scheduled pivot says it keeps only the latest periods, and fixed dates point to them", () => {
	assert.match(scheduleFacts({ pivot: true, wholePeriods: true, latestPeriods: 2 }).facts[2], /^Only the latest two whole periods in the data are kept/);
	const fixed = [{ column: "day", operator: "between", value: "2026-09-01", valueTo: "2026-09-30" }];
	const columns = [{ key: "day", label: "Day", type: "date" }];
	assert.match(fixedDatesNote(fixed, columns, true), /Keep only the latest 1 whole period/);
	assert.doesNotMatch(fixedDatesNote(fixed, columns), /Keep only/);
});

// firstrun (round 29): me@example was scheduled without a word.
test("an address without an ending is asked about once, and localhost needs none", () => {
	assert.equal(endingQuestion(["a@example.com", "me@example"], "choose Schedule"), "me@example has no ending, such as .com, after the @. Check the address. If it is right, choose Schedule again.");
	assert.equal(endingQuestion(["a@example.com", "me@example"], "choose Schedule"), "", "a name on a company network can be used");
	assert.match(endingQuestion(["me@example", "Ana <ana@example>"], "choose Save"), /^Ana <ana@example> has no ending/);
	assert.equal(endingQuestion(["ops@localhost", "Ana <ana@mail.example.com>"], "choose Save"), "");
	assert.equal(addressesProblem(["me@example"]), "", "it is not refused");
	assert.equal(addressesProblem(["me@"]), "me@ is not an email address.");
});

// firstrun (round 36): "Net sales by Region and Business date (month)" named the fields, not the report.
test("a pivot's own name reads as a person would say it", () => {
	const labels = { region: "Region", sku: "SKU", store: "Store name" };
	const name = (keys, most = 60, values = ["Net sales"]) => readableSubject(values, keys, (key) => labels[key] || "Business date (x)", most);
	assert.equal(name(["region", "date@month"]), "Net sales by region, monthly");
	assert.equal(name(["date@year", "date@quarter", "sku"]), "Net sales by SKU, quarterly");
	assert.equal(name(["date@week"]), "Net sales, weekly");
	assert.equal(name(["region", "date@fq4"]), "Net sales by region, by fiscal quarter");
	assert.equal(name(["date@fy4"]), "Net sales by fiscal year");
	assert.equal(name(["region", "date@weekday"]), "Net sales by region and business date (x)", "Mondays together are no period");
	assert.equal(name(["ordered@month", "shipped@month"]), "Net sales by business date (x) and business date (x)", "two dates are both named");
	assert.equal(name(["region", "store", "date@month"], 32), "Net sales by region, monthly", "a field that does not fit is left out");
	assert.equal(name(["region", "date"], 60, ["Net sales", "Labor %"]), "Net sales and Labor % by region and business date (x)");
});

test("a schedule is named by its values, and Run now says whom it went to", () => {
	assert.equal(pivotSubject(["Net sales"], ["Region"], ["Business date (month)"]), "Net sales by Region and Business date (month)");
	assert.equal(pivotSubject(["Net sales", "Net sales", "Labor %"], ["Region"], []), "Net sales and Labor % by Region");
	assert.equal(pivotSubject(["A", "B", "C"], ["Region", "Status"], ["Day"]), "3 values by Region, Status and Day");
	assert.equal(pivotSubject([], ["Region"], ["Month"]), "Region by Month");
	const run = { name: "Sales", lastOutcome: "Written", lastFile: "sales.xlsx" };
	assert.equal(ranText({ ...run, lastEmailed: "Emailed to me@example.com" }), "Sales: Sent to me@example.com. File saved — sales.xlsx");
	assert.equal(ranText({ ...run, lastEmailed: "Not emailed: no server" }), "Sales: File saved — sales.xlsx");
	assert.equal(ranText(run), "Sales: File saved — sales.xlsx");
});

// steward (round 30): a pack's run did not say which columns were on which
// sheet, nor what a pivot was filtered by.
test("a run says what each sheet held and was filtered by", () => {
	const at = new Date(2026, 11, 7, 7, 0).toISOString();
	const [pack] = runLines({ runs: [{ at, outcome: "Written, 2 sheets", rows: 9, columns: ["Region", "Net sales", "Month"], sheets: [{ name: "Pivot", columns: ["Region", "Net sales"], filteredBy: ["Status"] }, { name: "Targets", columns: ["Region", "Month"] }] }] }, String, "en-US");
	assert.match(pack, / · Pivot: Region, Net sales; filtered by Status · Targets: Region, Month$/);
	const [one] = runLines({ runs: [{ at, outcome: "Written", rows: 9, columns: ["Region"], filteredBy: ["Status", "Region"] }] }, String, "en-US");
	assert.match(one, / · Columns: Region · Filtered by: Status, Region$/);
});

test("conditional formatting changes only an Excel schedule", async () => {
	const { stableText: text } = await import("./scheduled-exports-model.js");
	const rules = [{ column: "region", condition: "not_blank", style: "yellow" }];
	assert.equal(text({ format: "csv", conditionalFormats: rules }), text({ format: "csv" }));
	assert.notEqual(text({ format: "xlsx", conditionalFormats: rules }), text({ format: "xlsx" }));
	assert.deepEqual(viewDifferences({ format: "xlsx" }, { format: "xlsx", conditionalFormats: rules }), ["conditional formatting"]);
	assert.deepEqual(viewDifferences({ format: "csv" }, { format: "csv", conditionalFormats: rules }), []);
});

// steward (round 31): nothing on the form or the card said so.
test("the form warns of a filter, sort or search by a restricted column, and a card says what it uses", async () => {
	const { queryRestrictedNote, restrictedUses, viewDifferences } = await import("./scheduled-exports-model.js");
	const known = { restricted: new Set(["pay"]), derived: [{ key: "band" }] };
	const label = (key) => ({ pay: "Pay", band: "Pay band" })[key] || key;
	assert.equal(queryRestrictedNote({ filters: [{ column: "pay" }], sort: "band" }, known, label), "The file is filtered by Pay and sorted by Pay band, restricted or built from a restricted column: which rows it has, and their order, can tell of those values. The email and Provenance leave out a filter's value.");
	assert.equal(queryRestrictedNote({ filters: [{ column: "region" }], sort: "region", searchColumns: ["pay"] }, known, label), "");
	const schedule = { request: { source: "S" }, sheets: [{ name: "By region", request: { pivot: { source: "S" } } }], restricted: [{ uses: [{ column: "pay", filtered: true, sorted: true }] }, { sheet: "By region", uses: [{ column: "pay", shownAs: ["Sum of Pay"] }] }] };
	assert.deepEqual(restrictedUses(schedule, label), ["Uses restricted columns: Pay (filters its rows; sorts its rows).", "Its sheet By region uses restricted columns: Pay (shown as Sum of Pay)."]);
	assert.deepEqual(restrictedUses({ request: {} }), []);
	const pivot = { pivot: { source: "S", rows: ["region"] } };
	assert.deepEqual(viewDifferences({ ...pivot, restrictedColumns: ["pay"], restrictedLeftOut: 1 }, pivot), [], "only the restriction's record differs");
	assert.deepEqual(viewDifferences(pivot, { pivot: { source: "S", rows: ["day"] } }), ["its row fields"]);
});

// steward (round 32): a JSON Lines file away from its email said nothing of itself.
test("the form says that a file of rows only gets a record beside it", () => {
	for (const format of ["csv", "tsv", "jsonl"]) assert.match(recordNote(format), /-record\.txt.*where it came from.*An email attaches both/);
	for (const format of ["xlsx", "parquet", ""]) assert.equal(recordNote(format), "");
	assert.ok(scheduleFacts({ format: "jsonl" }).more.includes(recordNote("jsonl")));
});

// hr (round 33): a pivot shown as a % of its column total was said to have
// changed once a restriction had been lifted.
test("what the server drops of a pivot, and what a search would read, is no change", () => {
	const pivot = { source: "S", rows: ["band"], columns: ["region"], measures: [{ function: "count", column: "" }], search: "", searchColumns: ["region"] };
	const value = { measure: 0, kind: "percentOfColumn", name: "%" };
	const kept = { format: "xlsx", pivot: { ...pivot, searchColumns: undefined }, pivotOptions: { values: [value] } };
	assert.deepEqual(viewDifferences(kept, { format: "xlsx", pivot, pivotOptions: { values: [{ ...value, compareTo: 0 }] } }), []);
	assert.deepEqual(viewDifferences(kept, { format: "xlsx", pivot, pivotOptions: { values: [{ ...value, compareTo: 1 }] } }), ["its values"]);
});

test("a long suggested name ends at a whole word", () => {
	assert.equal(cutAtWord("Net sales and Transactions by Region and Business date (month)", 60), "Net sales and Transactions by Region and Business date");
	assert.equal(cutAtWord("Net sales and Transactions by Region and Business", 41), "Net sales and Transactions by Region");
	assert.equal(cutAtWord("Net sales by Region", 60), "Net sales by Region");
	assert.equal(cutAtWord("x".repeat(70), 60), "x".repeat(60));
});

test("a run says which rows its pivot's rule kept", () => {
	const at = "2026-12-01T14:00:00Z";
	const lines = runLines({ runs: [{ at, outcome: "Written", file: "a.csv", rows: 10, kept: "Top 10 Restaurant by Sales" }, { at, outcome: "Written", file: "a.xlsx", rows: 10, sheets: [{ name: "Best", columns: ["Restaurant"], kept: "Top 10 Restaurant by Sales" }] }] }, String, "en-US");
	assert.match(lines[0], / · Rows kept: Top 10 Restaurant by Sales$/);
	assert.match(lines[1], / · Best: Restaurant; rows kept: Top 10 Restaurant by Sales$/);
});

test("a column only one side has is not also called a changed formula", () => {
	const share = { key: "calc:share", label: "Share", formula: "=1" };
	const request = { source: "T", columns: ["a"], calculatedColumns: [] };
	assert.deepEqual(viewDifferences(request, { ...request, columns: ["a", "calc:share"], calculatedColumns: [share] }), ["now shows calc:share"]);
	assert.deepEqual(viewDifferences({ ...request, calculatedColumns: [share] }, { ...request, calculatedColumns: [{ ...share, formula: "=2" }] }), ["calculated columns"]);
});

test("a sheet added to a pack is named by its view when its tab says nothing", async () => {
	const { addedSheetName } = await import("./scheduled-exports-model.js");
	const pack = { name: "Pack", sheet: "Leaders tab", sheets: [] };
	assert.equal(addedSheetName("Worksheet 2", "West", pack), "West");
	assert.equal(addedSheetName("Leaders tab", "West", pack), "West", "a name already taken");
	assert.equal(addedSheetName("Regions", "West", pack), "Regions");
	assert.equal(addedSheetName("Worksheet 2", "", pack), "Worksheet 2");
	assert.equal(addedSheetName("Worksheet 2", "Leaders"), "Leaders", "the first sheet of a pack to be, too");
	assert.equal(addedSheetName("Regions", "Leaders"), "Regions");
});

test("a schedule a reviewer paused says who and why, and asks before it runs again", async () => {
	const { resumeQuestion, scheduleDetail } = await import("./scheduled-exports-model.js");
	const schedule = { name: "Vendor feed", every: "day", at: "07:30", paused: true, pausedBy: "CARLA_DIAZ", pauseReason: "The vendor left", request: { format: "csv" } };
	assert.match(scheduleDetail(schedule, String, "en-US"), /paused by CARLA_DIAZ, who reviews the audit log \(“The vendor left”\): it does not run until you resume it/);
	assert.equal(resumeQuestion(schedule), "CARLA_DIAZ, who reviews the audit log, paused this schedule, giving this reason: “The vendor left”. Resume it? The audit log records that you did.");
	assert.match(resumeQuestion({ ...schedule, pauseReason: "" }), /paused this schedule and gave no reason\. Resume it\?/);
});

test("a compared table that lacks a field is not in the file, and was not removed", () => {
	const pivot = { source: "T", rows: ["region"], columns: [], measures: [{ function: "sum", column: "net_sales" }] };
	const compare = { source: "D.P.SALES_TARGETS", rows: ["region"], columns: [], measures: [{ function: "sum", column: "target_sales" }] };
	const scheduled = { format: "xlsx", pivot, pivotOptions: { compare } };
	const comparedLeftOut = { table: "SALES_TARGETS", reason: "SALES_TARGETS has no Status field" };
	const now = { format: "xlsx", pivot: { ...pivot, rows: ["region", "status"] }, pivotOptions: {}, comparedLeftOut };
	assert.deepEqual(viewDifferences(scheduled, now), ["its row fields", "values from SALES_TARGETS are no longer in the file (SALES_TARGETS has no Status field)"]);
	assert.ok(viewDifferences(scheduled, { ...now, comparedLeftOut: undefined }).includes("its compared table was removed"));
	// One made before the reason was kept is no different for it.
	const { comparedLeftOut: _, ...before } = now;
	assert.equal(stableText(before), stableText(now));
	assert.deepEqual(viewDifferences(before, now), []);
	const facts = scheduleFacts({ pivot: true, format: "xlsx", leftOut: "Values from SALES_TARGETS are not in the file: SALES_TARGETS has no Status field." }).facts;
	assert.ok(facts.includes("This pivot laid out as it is shown, but for the values named below, with its filters, totals and order."));
});

test("a title that says how its date is grouped does not read against how often it runs", () => {
	assert.equal(suggestedScheduleName("Net sales by region, monthly", "week"), "Net sales by region, by month - Weekly");
	assert.equal(suggestedScheduleName("Net sales by region, by month", "month"), "Net sales by region, by month - Monthly");
	assert.equal(suggestedScheduleName("Weekly", "day"), "Weekly - Daily");
});

test("a text file laid out as the pivot is says it holds the totals", () => {
	const { facts } = scheduleFacts({ pivot: true, format: "csv", asShown: true });
	assert.ok(facts.includes("This pivot laid out as it is shown, with its filters, totals and order."), facts.join("|"));
});

test("columns worked out from hidden ones are said to be in the file", () => {
	const shown = [{ key: "region", label: "Region" }, { key: "c1", label: "Double pay" }];
	const from = (column) => (column.key === "c1" ? ["Target sales"] : []);
	assert.equal(hiddenBuiltLine(shown, from), "Double pay is built from a hidden column (Target sales) and is in the file.");
	assert.equal(hiddenBuiltLine(shown, () => []), "");
});
