(function initializeFormulaReference(root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlineFormulaReference = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function formulaReferenceFactory() {
	"use strict";

	// What each function does with blanks, text, dates, case and rounding, and where it runs.
	// "cells" are loaded cells in the grid, calculated in the browser. "columns" are calculated
	// columns, computed in the warehouse over every row. A function marked cells only never
	// leaves the browser; one marked columns only needs the warehouse.
	const notes = {
		SUM: "Blanks and text are ignored. A range covers loaded cells; a whole column such as F:F covers every row. In a calculated column, SUM([Pay]) reads the whole table: the column's total, so =[Pay] / SUM([Pay]) is each row's share. Wrap it in WITHIN to work it out within each group.",
		AVERAGE: "Blanks and text are ignored. With no numbers it is #DIV/0!. A range covers loaded cells; a whole column such as F:F covers every row. In a calculated column, AVERAGE([Pay]) reads the whole table: the column's average. Wrap it in WITHIN to work it out within each group.",
		COUNT: "Counts numbers only; blanks and text are not counted. A range covers loaded cells; a whole column such as F:F covers every row. In a calculated column, COUNT([Pay]) reads the whole table: how many rows have a value. Wrap it in WITHIN to work it out within each group.",
		COUNTIF: "The condition is text to match (\"West\", ignoring case, with * and ? as wildcards), a comparison (\">1000\", \"<>Closed\"), \"\" for blank or \"<>\" for not blank. With whole columns (C:C) it counts every row of the table. In a calculated column, COUNTIF([Status], \"Active\") counts the whole table's rows, whatever the sheet's filters; the criterion matches a whole value (no wildcards), and WITHIN(COUNTIF(…), [Department]) counts within each department. COUNTIF([Department], [Department]) counts the rows of each row's own department; SUMIF and AVERAGEIF take their column twice the same way, as in AVERAGEIF([Department], [Department], [Pay]).",
		SUMIF: "Rows whose range cell meets the condition add their sum_range value. With whole columns (C:C, E:E) it covers every row of the table; each must be a single column. In a calculated column, SUMIF([Status], \"Active\", [Pay]) adds up the whole table's matching rows, whatever the sheet's filters, and is 0 when none match; =[Pay] / SUMIF(…) is a row's share among them.",
		AVERAGEIF: "As SUMIF, divided by how many of those values are numbers; with none it is #DIV/0!. In a calculated column it averages the whole table's matching rows, and is blank when none match.",
		MAXIFS: "The values to compare come first, then range and condition pairs, as for SUMIFS. With no number meeting the conditions it is 0. Whole columns cover every row of the table.",
		MINIFS: "As MAXIFS, for the smallest value.",
		INDEX: "Rows and columns count from 1 within the range; past its edge it is #REF!. A range of one row takes the column as its only number. With whole columns, INDEX(E:E, MATCH(value, A:A, 0)) searches every row as XLOOKUP does, and INDEX(E:E, 5) is the cell E5.",
		ALLROWS: "Whole columns inside it (E:E, or another sheet's) are every row of the table, not only those its search, filters or unique rows keep. A reference to another sheet covers those rows without it. A range (E2:E40) or a single cell of this sheet is still what the sheet shows. Snowflake works it out from its own values, so values typed over the table are not in it.",
		UNIQUE: "Only as a whole formula on a blank sheet, over whole columns of another worksheet's table, or inside SORT, SORTBY, FILTER, TAKE and CHOOSECOLS. It fills the cells below and to the right; anything in the way is #SPILL!. Rows come sorted ascending (not in the table's order) unless SORT says otherwise. A list shows at most 1,000 rows and 20 columns, and says when it is cut. SUM, AVERAGE, MIN, MAX, COUNT, COUNTA and ROWS also take a list, written inside them or named by its first cell (=SUM(TAKE(SORT(FILTER(...), 1, -1), 10)), =SUM(A1#)): Snowflake totals every row of a filtered or sorted list, and a list that is made unique is totalled only when all of it is read. It reads every row, whatever the table's sheet filters or searches, and not the values typed over it.",
		SORT: "A list function: see UNIQUE. column_number counts within the list; order is 1 (smallest first) or -1. Sort before TAKE.",
		SORTBY: "A list function: see UNIQUE. Each pair is a whole column of the same table and an order; up to 4.",
		FILTER: "A list function: see UNIQUE. A condition compares a whole column with a value or cell using = <> > >= < <= (text takes = and <> only), ignoring case; (a)*(b) is both, (a)+(b) either. Rows keep the order the table's sheet shows them in.",
		TAKE: "A list function: see UNIQUE. Keeps the first rows; for the largest first, sort with -1.",
		GROUPBY: "Worked out by Snowflake over every row, whatever the table's sheet filters or searches; narrow it with filter_array, written as FILTER's condition. row_fields and values are whole columns (adjacent ones as C:D, others with HSTACK). field_headers 3 adds a heading row. total_depth is 1 (a total row at the end, as usual), -1 at the start or 0 none; there are no subtotals. sort_order counts the row fields and then the values columns, negative for largest first: 1 is by label, as usual, and a custom sort order or the calendar's applies. It shows the first 1,000 groups and then says it is cut and has no total row; more than 25,000 groups cannot be re-ordered. SUM(A1#) adds every cell of it, its total row too. A table whose pivot hides small groups reads hidden. Scheduled sheets cannot work it out.",
		PIVOTBY: "As GROUPBY, with one column field and one column of values; a column of totals and a row of totals come from Snowflake. At most 20 columns in all: more values of the column field than fit are refused rather than cut. col_sort_order is 1 or -1; row_sort_order 1 sorts by label and the number after the row fields by the row total.",
		CHOOSECOLS: "A list function: see UNIQUE. Columns count from 1 within the list; a negative number counts from the last.",
		HLOOKUP: "VLOOKUP turned on its side: the first row is searched. With FALSE it matches exactly; left out or TRUE, it takes the last heading not above the value in a sorted row. It reads ranges of cells, not whole columns of a table.",
		COUNTBLANK: "As COUNTIF(range, \"\"): a whole column counts every blank row of the table.",
		IFNA: "Only #N/A is replaced; other errors show as they are.",
		ISNA: "True for #N/A only. ISNA(MATCH(value, C:C, 0)) searches every row of a whole column.",
		ISERROR: "True for any error. A figure still on its way waits instead.",
		ISERR: "As ISERROR, but false for #N/A.",
		ISTEXT: "False for a number, a date, a blank and an error.",
		ISEVEN: "The fraction is dropped first.",
		ISODD: "The fraction is dropped first.",
		XOR: "A range counts value by value, its blank cells left out.",
		SQRT: "A negative number is #NUM!.",
		EXP: "A result too large is #NUM!.",
		LN: "Zero or a negative number is #NUM!.",
		LOG: "Zero or a negative number is #NUM!.",
		LOG10: "Zero or a negative number is #NUM!.",
		NA: "Takes no arguments.",
		PI: "Takes no arguments.",
		TRUNC: "Negative numbers are cut toward zero: TRUNC(-2.7) is -2.",
		MROUND: "The number and the multiple have the same sign, or it is #NUM!. Halves round away from zero.",
		PRODUCT: "Text and blanks are ignored.",
		QUOTIENT: "A zero divisor is #DIV/0!.",
		GEOMEAN: "A zero or negative number is #NUM!.",
		"MODE.SNGL": "With no number repeated it is #N/A; of equally frequent ones, the first.",
		"RANK.AVG": "A number not in the range is #N/A.",
		CORREL: "Rows where either range has no number are left out. The ranges are the same size.",
		SLOPE: "Rows where either range has no number are left out.",
		INTERCEPT: "Rows where either range has no number are left out.",
		"FORECAST.LINEAR": "Rows where either range has no number are left out.",
		NPV: "The first value is one period from now; add today's payment outside it.",
		IRR: "The first value is today's, usually negative. It needs money both ways, or it is #NUM!.",
		PMT: "Money paid out is negative. The rate is per period; type 1 pays at the start of each period.",
		PV: "Money paid out is negative.",
		FV: "Money paid out is negative.",
		EXACT: "Case and spaces count.",
		CONCATENATE: "Each value is one argument; CONCAT and & also join.",
		REPT: "At most 32,767 characters.",
		REPLACE: "Counts characters from 1. SUBSTITUTE replaces by what the text says instead.",
		SEARCH: "~ before * or ? means the character itself. Not found is #VALUE!. FIND respects case.",
		WORKDAY: "Saturdays, Sundays and the holidays given are skipped.",
		COLUMNS: "The width of a range.",
		SUBTOTAL: "Numbers 101 to 111 are the same as 1 to 11. It follows filters: on the sheet itself, and on another sheet read from here, only the rows that sheet shows are totalled. SUBTOTALs among the cells it reads are left out, so a grand total does not count them twice. PRODUCT (6) is not there.",
		ROWS: "ROWS(A2:A10) is the rows of the range. Of a list (FILTER, SORT, UNIQUE, TAKE, or A1# for the list in A1) it is every row the list holds, also past the 1,000 it shows; a cut UNIQUE list or one cut by a long TAKE with no order gives no count.",
		ROW: "ROW() is the number of the row the formula is in; ROW(B7) is 7. A range gives its first row.",
		GETPIVOTDATA: "value_name is the value's heading or name (Sum of Net sales). pivot_cell is any cell of the pivot's sheet. Each field (Region, or Business date) is followed by its item as the pivot shows it (West, Jan 2026). Fields left out are totalled, as the pivot's subtotals and grand totals are; with none it is the grand total. #REF! when the pivot does not show that value, and #N/A until its sheet has been opened this session.",
		XLOOKUP: "Matches exactly, ignoring case for text; with no match it shows if_not_found, or #N/A. With whole columns (A:A, E:E) it searches every row in the filters and search on screen and returns the first match in the order on screen; when the table is not sorted and several rows match, which one it returns is not fixed. search_mode -1 searches from the end, in a range only. match_mode finds exact matches (0) only.",
		VLOOKUP: "column_number counts from the table's first column. With FALSE it matches exactly; left out or TRUE, it takes the last row whose first value is not above the lookup value, so the table must be sorted by its first column. Whole columns (A:H) search every row and need FALSE.",
		XMATCH: "Matches exactly, ignoring case for text; search_mode -1 searches from the end. Over a whole column it gives the row's place in the order on screen, so sort a table whose rows are in no fixed order.",
		MATCH: "match_type 0 matches exactly; 1, the default, finds the last value not above the lookup value in a range sorted ascending, and -1 the last not below it in one sorted descending. Over a whole column it needs 0 and gives the row's place in the order on screen; sort a table whose rows are in no fixed order.",
		COUNTIFS: "Each range has a condition, written as for COUNTIF, and a row counts only when it meets them all. The ranges are the same size, or all whole columns, which cover every row of the table.",
		SUMIFS: "The values to add come first, then range and condition pairs; a row adds its value only when it meets every condition.",
		AVERAGEIFS: "As SUMIFS, divided by how many of those values are numbers; with none it is #DIV/0!.",
		MIN: "In cells: the smallest number in a range or list; blanks and text are ignored, and with no numbers it is #VALUE!. In a calculated column it compares the values of one row and ignores blanks and text; with none left it is blank.",
		MAX: "In cells: the largest number in a range or list; blanks and text are ignored, and with no numbers it is #VALUE!. In a calculated column it compares the values of one row and ignores blanks and text; with none left it is blank.",
		IF: "Without a third argument the false result is false. Only the matching result is used.",
		AND: "True when every condition is true.",
		OR: "True when any condition is true.",
		LET: "A name is a word such as margin, ignoring case, that does not look like a cell (Q1). It holds from after its value to the end of its LET, and can stand for a value, cells, a range or a whole column. A name used twice in one LET is #VALUE!; a name used outside its LET is #NAME?. In a calculated column each use is written out where it is used.",
		NOT: "Reverses true and false.",
		ROUND: "Halves round away from zero (2.5 gives 3, -2.5 gives -3). A negative digit count rounds to tens, hundreds and so on. The stored value is rounded; display formats never change a value.",
		ABS: "A blank counts as zero in cells and stays blank in a calculated column.",
		COALESCE: "Returns the first value that is not blank. In a cell an empty text counts as blank.",
		YEAR: "The date is read as year-month-day text; anything else is #VALUE! in a cell and blank in a column.",
		MONTH: "The date is read as year-month-day text; anything else is #VALUE! in a cell and blank in a column.",
		DAY: "The date is read as year-month-day text; anything else is #VALUE! in a cell and blank in a column.",
		UPPER: "Converts text; a blank gives an empty text in a cell and stays blank in a column.",
		LOWER: "Converts text; a blank gives an empty text in a cell and stays blank in a column.",
		TRIM: "Removes spaces at the start and end only; spaces between words are kept.",
		LEFT: "Counts characters; without a count it returns one character. A number is treated as its text.",
		RIGHT: "Counts characters; without a count it returns one character. A number is treated as its text.",
		LEN: "Counts characters of the value as text.",
		CONCAT: "Joins values as text. A blank joins as nothing.",
		IFERROR: "Uses the fallback when the first value is blank or an error. In a calculated column a division by zero is already blank, so it also takes the fallback.",
		IFS: "Pairs of a condition and a value, tried in order. When no condition is true the result is blank.",
		ISBLANK: "True for a blank and for an empty text.",
		MOD: "The result takes the sign of the divisor (MOD(-3, 7) is 4). A zero divisor is #DIV/0! in a cell and blank in a column.",
		SIGN: "-1, 0 or 1.",
		FLOOR: "Rounds down toward negative infinity (-1.2 gives -2), to a multiple of the step when one is given. A step of 0 is #DIV/0!, and a negative step works only for a negative number, which it rounds toward zero; a calculated column takes a step above 0.",
		CEILING: "Rounds up toward positive infinity (-1.2 gives -1), to a multiple of the step when one is given. A step of 0 gives 0, and a negative step works only for a negative number, which it rounds away from zero; a calculated column takes a step above 0.",
		POWER: "A number raised to a power.",
		VALUE: "Converts text to a number after trimming spaces. Text that is not a number is #VALUE! in a cell and blank in a column.",
		QUARTER: "Calendar quarter, 1 to 4, of a date. For fiscal quarters group a date by fiscal period in a pivot instead.",
		EOMONTH: "The last day of the month a whole number of months from the date. The month count is truncated, not rounded.",
		EDATE: "The same day a whole number of months away, or the last day of a shorter month. The month count is truncated, not rounded.",
		CONTAINS: "Ignores case. Not a pattern match: a * or ? is an ordinary character.",
		SWITCH: "The value is compared with each match in order (text ignores case in cells and follows the warehouse's comparison in a column). Without a default and without a match the result is blank.",
		DATE: "A month or day out of range rolls into the next period: month 13 is January of the next year and day 0 is the last day of the month before.",
		WEEKDAY: "Type 1 (default) gives Sunday as 1, type 2 gives Monday as 1, type 3 gives Monday as 0. Any other type is #NUM! in a cell and refused in a column.",
		WITHIN: "Groups the whole-column functions inside it by up to four columns: =WITHIN(RANK([Pay]), [Department]) ranks each row within its department, and =[Pay] / WITHIN(SUM([Pay]), [Department]) is its share of the department's total. Like them it reads every row of the table, whatever the sheet's search and filters.",
		RANK: "Counts only the numbers in the range, so text and blanks are left out. A number not in the range is #N/A. Ties share a rank and the next is skipped (two firsts, then a third). In a calculated column, RANK([Pay]) reads the whole table: each row's rank among every row (RANK([Pay], 1) for smallest first); a blank stays blank. Wrap it in WITHIN to work it out within each group.",
		LARGE: "A k below 1 or past the count of numbers is #NUM!. A fraction of k is rounded up. A long range or a whole column, here or on another sheet (E:E), covers every row: Snowflake finds it, one column at a time, for a k up to 10,000.",
		SMALL: "A k below 1 or past the count of numbers is #NUM!. A fraction of k is rounded up. A long range or a whole column, here or on another sheet (E:E), covers every row: Snowflake finds it, one column at a time, for a k up to 10,000.",
		COUNTA: "Counts every cell with something in it; COUNT counts numbers only. A range covers loaded cells; a whole column such as C:C, here or on another sheet, covers every row.",
		COUNTUNIQUE: "Blanks are not counted. Numbers are compared as numbers, and text exactly, so West and west are two values. A range covers loaded cells; a long range or a whole column such as C:C, here or on another sheet, covers every row: Snowflake counts them exactly, one column at a time.",
		"STDEV.S": "Divides by one less than the count of numbers, so it needs two of them, else #DIV/0!. Blanks and text are ignored. A long range or a whole column (E:E) covers every row: Snowflake works it out exactly.",
		"STDEV.P": "Divides by the count of numbers; with none it is #DIV/0!. Blanks and text are ignored. A long range or a whole column (E:E) covers every row: Snowflake works it out exactly.",
		"VAR.S": "As STDEV.S, before the square root.",
		"VAR.P": "As STDEV.P, before the square root.",
		PERCENTILE: "k must be from 0 to 1, else #NUM!. Between two of the range's numbers, the value is worked out between them, as PERCENTILE.INC does. A long range or a whole column covers every row, as MEDIAN does. In a calculated column, PERCENTILE([Pay], 0.9) reads the whole table: the column's 90th percentile. Wrap it in WITHIN to work it out within each group.",
		NTILE: "Only in a calculated column, where it reads the whole table. The groups are a whole number from 1 to 1000. Each row's group comes from its place in order, so equal values share a group and groups can differ a little in size. Wrap it in WITHIN for groups within each department.",
		QUARTILE: "quart must be from 0 to 4, else #NUM!; a fraction is cut to a whole quartile. A long range or a whole column covers every row, as MEDIAN does. In a calculated column, QUARTILE([Pay], 1) reads the whole table: the column's first quartile. Wrap it in WITHIN to work it out within each group.",
		PERCENTRANK: "A value outside the range's smallest and largest is #N/A. Between two of its numbers, the rank is worked out between theirs. In a calculated column, PERCENTRANK([Pay]) reads the whole table: where each row's value falls, from 0 to 1, among every row. Wrap it in WITHIN to work it out within each group.",
		WEEKNUM: "Types 1 and 2 count week 1 from 1 January, so the year's first week may be short and its last is 53 or 54. Type 21 is the ISO week, the same as ISOWEEKNUM. Any other type is #NUM! in a cell and refused in a column.",
		ISOWEEKNUM: "The first days of January can fall in week 52 or 53 of the year before, and the last days of December in week 1 of the next, as ISO 8601 counts them.",
		DAYS: "End date minus start date in whole days; the result is negative when the end is first.",
		DATEDIF: "Whole days, months or years from the start to the end. A month is complete only when the day of the month has been reached. When the end is before the start it is #NUM! in a cell and blank in a column. The unit must be written as text.",
		FIND: "Respects case and counts from 1. When the text is not found it is #VALUE! in a cell and blank in a column. It is not a wildcard search.",
		TEXT: "Only the listed number and date formats are accepted; any other format is #VALUE! in a cell and refused in a column. Each comma at the end of a number format divides by a thousand: \"$#,##0.0,,M\" writes 1234567 as $1.2M. Numbers round halves away from zero; a blank gives an empty text.",
		TEXTBEFORE: "Respects case and counts delimiters from 1 (match mode 0 only). With match end 1 the end of the text counts as one more delimiter, so the text itself is returned when there is no delimiter. Not found is #N/A in a cell and blank in a column. Text to columns writes its formulas with it.",
		TEXTAFTER: "Respects case and counts delimiters from 1 (match mode 0 only). Returns everything after the delimiter, later delimiters included. Not found is #N/A in a cell and blank in a column.",
		TEXTSPLIT: "Used only as the first argument of INDEX: INDEX(TEXTSPLIT(text, \"_\"), 2) is the second part, and an empty part counts. The delimiter is one piece of text, not a list. Past the last part it is #N/A in a cell and blank in a column; on its own it is #VALUE! in a cell and refused in a column.",
		REGEXMATCH: "Matches exactly, ignoring case for text; search_mode -1 searches from the end. Over a whole column it gives the row's place in the order on screen, so sort a table whose rows are in no fixed order.",
		REGEXEXTRACT: "Patterns are made of text and . [abc] [^a-z] \\d \\w \\s \\b ^ $ ( ) | * + ? {2,5}, up to 200 characters, and respect case; (? groups, look-ahead, lazy repeats such as +? and references back to a group are not supported. Nothing found is #N/A in a cell and blank in a column.",
		REGEXREPLACE: "Patterns are made of text and . [abc] [^a-z] \\d \\w \\s \\b ^ $ ( ) | * + ? {2,5}, up to 200 characters, and respect case; (? groups, look-ahead, lazy repeats such as +? and references back to a group are not supported. In the replacement $1 is the first group and $$ a dollar sign; an empty replacement removes the matches. In a column the pattern and the replacement are written as text in the formula.",
		SUMPRODUCT: "The ranges are the same shape (rows and columns); text and blanks count as zero. Whole columns of one table, as SUMPRODUCT(E:E, F:F), are multiplied row by row in Snowflake. A condition may stand in it, as (C:C=\"West\")*E:E.",
		MEDIAN: "Blanks and text are ignored; with no numbers it is #NUM!. A long range or a whole column (E:E) covers every row: Snowflake works it out, one column at a time, as an estimate marked ≈. In a calculated column, MEDIAN([Pay]) reads the whole table: the column's middle value. Wrap it in WITHIN to work it out within each group.",
		TEXTJOIN: "Values and ranges are joined in order. In a calculated column ignore_empty is written TRUE or FALSE.",
		MID: "Counts characters from 1. A start before 1 or a negative count is #VALUE! in a cell and blank in a column; past the end it is an empty text.",
		PROPER: "A letter after anything that is not a letter, a digit or an apostrophe included, starts a word: it's becomes It'S and 2nd becomes 2Nd. In a calculated column the common punctuation beyond ASCII (dashes, curly quotes, non-breaking spaces) starts a word too; rarer symbols may not.",
		ROUNDUP: "Rounds the size up and keeps the sign (-2.1 gives -3). A negative digit count rounds to tens, hundreds and so on. In a calculated column the value is read to 12 decimal places first, and a value of 26 or more whole digits is blank.",
		ROUNDDOWN: "Cuts digits off toward zero (-2.9 gives -2). A negative digit count rounds to tens, hundreds and so on. In a calculated column the value is read to 12 decimal places first, and a value of 26 or more whole digits is blank.",
		INT: "Rounds toward negative infinity: -1.2 gives -2.",
		ISNUMBER: "True for a number only; text that looks like a number, such as \"5\", is not one, and neither is a date. A value from a number column counts, also through a LET name or brackets around the cell; passed through another function first, such as IF, it may not.",
		CHOOSE: "The index is truncated to a whole number. Outside 1 to the number of values it is #VALUE! in a cell and blank in a column.",
		TODAY: "Today's date as year-month-day: the computer's in a cell, the warehouse session's in a column. It moves on as the days pass.",
		NETWORKDAYS: "Saturdays and Sundays are not counted, and neither are the holidays, a range of dates, in a cell. A calculated column takes no holidays. Negative when the end is first.",
		SUBSTITUTE: "Replaces every occurrence and respects case. An empty text to find changes nothing.",
		LOOKUP: "Needs the warehouse: a cell shows #LOOKUP!. An exact match on a unique key, of up to four columns; no match is blank. The lookup table is read as it is now, not as of a pinned time.",
	};

	// where says in plain words where a function can be used, from the modes it is offered in.
	function where(modes) {
		if (modes.includes("cell") && modes.includes("calculated")) return "Cells and calculated columns";
		return modes.includes("calculated") ? "Calculated columns only" : "Cells only";
	}

	// rows joins each function's help with its notes, in alphabetical order. functions is
	// the table of formula-authoring.js, passed in so this module needs no other file.
	function rows(allFunctions) {
		const merged = new Map();
		for (const mode of ["cell", "calculated"]) {
			for (const item of allFunctions(mode)) {
				const known = merged.get(item.name) || { ...item, modes: [] };
				known.modes = [...new Set([...known.modes, ...item.modes])];
				merged.set(item.name, known);
			}
		}
		return [...merged.values()]
			.sort((a, b) => a.name.localeCompare(b.name))
			.map((item) => ({ name: item.name, signature: item.signature, description: item.description, example: item.example, where: where(item.modes), notes: notes[item.name] || "" }));
	}

	return { notes, rows, where };
});
