(function initializeFormulaAuthoring(root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlineFormulaAuthoring = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function formulaAuthoringFactory() {
	"use strict";

	const functions = [
		["SUM", "SUM(number, …)", "Adds numbers or a cell range.", "=SUM(D2:D10)", ["cell"]],
		["AVERAGE", "AVERAGE(number, …)", "Returns the arithmetic mean.", "=AVERAGE(D2:D10)", ["cell"]],
		["MIN", "MIN(number, …)", "Returns the smallest numeric value. In a calculated column it compares the values of one row.", "=MIN(D2:D10)", ["cell", "calculated"]],
		["MAX", "MAX(number, …)", "Returns the largest numeric value. In a calculated column it compares the values of one row.", "=MAX(D2:D10)", ["cell", "calculated"]],
		["COUNT", "COUNT(value, …)", "Counts numeric values.", "=COUNT(D2:D10)", ["cell"]],
		["COUNTUNIQUE", "COUNTUNIQUE(range, …)", "Counts the different values of a range or a whole column. COUNTA(UNIQUE(range)) is the same.", "=COUNTUNIQUE(C:C)", ["cell"]],
		["COUNTIF", "COUNTIF(range, criterion)", "Counts the cells that meet a condition such as \"West\" or \">1000\".", "=COUNTIF(C:C, \"West\")", ["cell"]],
		["SUMIF", "SUMIF(range, criterion, [sum_range])", "Adds the values whose row meets a condition.", "=SUMIF(C:C, \"West\", E:E)", ["cell"]],
		["AVERAGEIF", "AVERAGEIF(range, criterion, [average_range])", "Averages the values whose row meets a condition.", "=AVERAGEIF(H:H, \"Open\", E:E)", ["cell"]],
		["COUNTIFS", "COUNTIFS(range1, criterion1, [range2, criterion2], ...)", "Counts the rows that meet every condition.", "=COUNTIFS(C:C, \"West\", H:H, \"Open\")", ["cell"]],
		["SUMIFS", "SUMIFS(sum_range, range1, criterion1, [range2, criterion2], ...)", "Adds the values whose row meets every condition.", "=SUMIFS(E:E, C:C, \"West\", H:H, \"Open\")", ["cell"]],
		["AVERAGEIFS", "AVERAGEIFS(average_range, range1, criterion1, [range2, criterion2], ...)", "Averages the values whose row meets every condition.", "=AVERAGEIFS(E:E, C:C, \"West\", H:H, \"Open\")", ["cell"]],
		["MAXIFS", "MAXIFS(max_range, range1, criterion1, [range2, criterion2], ...)", "Returns the largest value whose row meets every condition.", "=MAXIFS(E:E, C:C, \"West\")", ["cell"]],
		["MINIFS", "MINIFS(min_range, range1, criterion1, [range2, criterion2], ...)", "Returns the smallest value whose row meets every condition.", "=MINIFS(E:E, C:C, \"West\", H:H, \"Open\")", ["cell"]],
		["ALLROWS", "ALLROWS(formula)", "Works out a formula over every row of the tables whose whole columns it reads, whatever search and filters their sheets show.", "=ALLROWS(SUMIFS(E:E, C:C, \"West\"))", ["cell"]],
		["INDEX", "INDEX(range, row_number, [column_number])", "Returns the value at a row and column of a range.", "=INDEX(E2:E40, MATCH(\"R1042\", D2:D40, 0))", ["cell"]],
		["GETPIVOTDATA", "GETPIVOTDATA(value_name, pivot_cell, [field1, item1, …])", "Returns a pivot's value for the field items named, wherever the pivot shows it.", "=GETPIVOTDATA(\"Sum of Net sales\", Pivot!A1, \"Region\", \"West\")", ["cell"]],
		["XLOOKUP", "XLOOKUP(lookup_value, lookup_range, return_range, [if_not_found], [match_mode], [search_mode])", "Finds a value in one range and returns the value in the same row of another. In a calculated column the ranges are on a blank sheet, such as =XLOOKUP([Rep], Quotas!A2:A20, Quotas!B2:B20, 0).", "=XLOOKUP(\"ORD-0000000042\", A:A, E:E)", ["cell", "calculated"]],
		["VLOOKUP", "VLOOKUP(lookup_value, table, column_number, [approximate])", "Finds a value in a table's first column and returns the value from another of its columns.", "=VLOOKUP(\"ORD-0000000042\", A:H, 5, FALSE)", ["cell"]],
		["MATCH", "MATCH(lookup_value, range, [match_type])", "Returns the position of a value within a range.", "=MATCH(\"West\", C2:C40, 0)", ["cell"]],
		["XMATCH", "XMATCH(lookup_value, range, [match_mode], [search_mode])", "Returns the position of an exact match within a range.", "=XMATCH(\"West\", C2:C40)", ["cell"]],
		["IF", "IF(condition, value_if_true, [value_if_false])", "Returns one value when a condition is true and another when false.", "=IF([Amount] > 100, \"High\", \"Standard\")", ["cell", "calculated"]],
		["AND", "AND(condition, …)", "Returns true when every condition is true.", "=AND([Sales] > 0, [Quantity] > 0)", ["cell", "calculated"]],
		["OR", "OR(condition, …)", "Returns true when any condition is true.", "=OR([Status] = \"Open\", [Status] = \"Pending\")", ["cell", "calculated"]],
		["LET", "LET(name1, value1, [name2, value2, …], calculation)", "Names values for the calculation that ends the formula, so each is written once.", "=LET(margin, [Sales] - [Cost], IF(margin > 0, margin / [Sales], 0))", ["cell", "calculated"]],
		["NOT", "NOT(condition)", "Reverses a true or false value.", "=NOT([Status] = \"Closed\")", ["cell", "calculated"]],
		["ROUND", "ROUND(number, [digits])", "Rounds a number to the requested decimal places.", "=ROUND([Amount] / [Quantity], 2)", ["cell", "calculated"]],
		["ABS", "ABS(number)", "Returns the absolute value of a number.", "=ABS([Variance])", ["cell", "calculated"]],
		["COALESCE", "COALESCE(value, …)", "Returns the first nonblank value.", "=COALESCE([Actual], [Plan], 0)", ["cell", "calculated"]],
		["YEAR", "YEAR(date)", "Returns the year from a date.", "=YEAR([Business Date])", ["cell", "calculated"]],
		["MONTH", "MONTH(date)", "Returns the month number from a date.", "=MONTH([Business Date])", ["cell", "calculated"]],
		["DAY", "DAY(date)", "Returns the day of month from a date.", "=DAY([Business Date])", ["cell", "calculated"]],
		["UPPER", "UPPER(text)", "Converts text to uppercase.", "=UPPER([Region])", ["cell", "calculated"]],
		["LOWER", "LOWER(text)", "Converts text to lowercase.", "=LOWER([Region])", ["cell", "calculated"]],
		["TRIM", "TRIM(text)", "Removes leading and trailing spaces.", "=TRIM([Description])", ["cell", "calculated"]],
		["LEFT", "LEFT(text, [characters])", "Returns characters from the start of text.", "=LEFT([Restaurant], 4)", ["cell", "calculated"]],
		["RIGHT", "RIGHT(text, [characters])", "Returns characters from the end of text.", "=RIGHT([Check Number], 3)", ["cell", "calculated"]],
		["LEN", "LEN(text)", "Returns the number of characters in text.", "=LEN([Description])", ["cell", "calculated"]],
		["CONCAT", "CONCAT(value, …)", "Joins values as text.", "=CONCAT([Region], \" - \", [Restaurant])", ["cell", "calculated"]],
		["IFERROR", "IFERROR(value, value_if_error)", "Returns the fallback when the value is blank or an error, such as a division by zero.", "=IFERROR([Amount] / [Quantity], 0)", ["cell", "calculated"]],
		["IFS", "IFS(condition, value, …)", "Returns the value after the first true condition, or blank when none is true.", "=IFS([Margin] < 0, \"Loss\", [Margin] < 0.1, \"Thin\", TRUE, \"Healthy\")", ["cell", "calculated"]],
		["ISBLANK", "ISBLANK(value)", "Returns true when a value is empty.", "=ISBLANK([Plan])", ["cell", "calculated"]],
		["MOD", "MOD(number, divisor)", "Returns the remainder after division, with the divisor's sign.", "=MOD([Day], 7)", ["cell", "calculated"]],
		["SIGN", "SIGN(number)", "Returns -1, 0 or 1 for the sign of a number.", "=SIGN([Variance])", ["cell", "calculated"]],
		["FLOOR", "FLOOR(number, [step])", "Rounds down to a whole number, or to a multiple of the step: with 5000, 17,800 gives 15,000.", "=FLOOR([Amount], 5000)", ["cell", "calculated"]],
		["CEILING", "CEILING(number, [step])", "Rounds up to a whole number, or to a multiple of the step: with 5000, 17,800 gives 20,000.", "=CEILING([Amount], 5000)", ["cell", "calculated"]],
		["POWER", "POWER(number, exponent)", "Raises a number to a power.", "=POWER(1 + [Rate], [Years])", ["cell", "calculated"]],
		["VALUE", "VALUE(text)", "Turns text that looks like a number into a number.", "=VALUE([Amount Text])", ["cell", "calculated"]],
		["QUARTER", "QUARTER(date)", "Returns the calendar quarter, 1 to 4.", "=QUARTER([Business Date])", ["cell", "calculated"]],
		["EOMONTH", "EOMONTH(date, months)", "Returns the last day of the month, a number of months before or after a date.", "=EOMONTH([Business Date], 0)", ["cell", "calculated"]],
		["EDATE", "EDATE(date, months)", "Moves a date by whole months, keeping to the end of a shorter month.", "=EDATE([Business Date], -12)", ["cell", "calculated"]],
		["CONTAINS", "CONTAINS(text, find)", "Returns true when text includes the other text, ignoring case.", "=CONTAINS([Description], \"refund\")", ["cell", "calculated"]],
		["SWITCH", "SWITCH(value, match, result, …, [default])", "Returns the result after the first match of the value, or the default (blank without one).", "=SWITCH([Region], \"East\", \"E\", \"West\", \"W\", \"Other\")", ["cell", "calculated"]],
		["DATE", "DATE(year, month, day)", "Builds a date. A month or day out of range rolls into the next period, so month 13 is January of the next year.", "=DATE(YEAR([Business Date]), 12, 31)", ["cell", "calculated"]],
		["WEEKDAY", "WEEKDAY(date, [type])", "Returns the day of the week: type 1 (default) counts Sunday as 1, type 2 Monday as 1, type 3 Monday as 0.", "=WEEKDAY([Business Date], 2)", ["cell", "calculated"]],
		["WEEKNUM", "WEEKNUM(date, [type])", "Returns the week of the year: type 1 (default) starts weeks on Sunday, type 2 on Monday, week 1 holding 1 January; type 21 gives the ISO week.", "=WEEKNUM([Business Date], 2)", ["cell", "calculated"]],
		["ISOWEEKNUM", "ISOWEEKNUM(date)", "Returns the ISO week of the year: weeks start on Monday, and week 1 holds the year's first Thursday.", "=ISOWEEKNUM([Business Date])", ["cell", "calculated"]],
		["DAYS", "DAYS(end_date, start_date)", "Returns the number of days from the start date to the end date.", "=DAYS([Due Date], [Invoice Date])", ["cell", "calculated"]],
		["DATEDIF", "DATEDIF(start_date, end_date, unit)", "Returns whole days (\"D\"), months (\"M\") or years (\"Y\") between two dates; blank in the warehouse, an error in a cell, when the end is before the start.", "=DATEDIF([Hire Date], [Business Date], \"Y\")", ["cell", "calculated"]],
		["FIND", "FIND(find, within, [start])", "Returns the position of text inside other text, counting from 1 and respecting case; blank in the warehouse, an error in a cell, when it is not found.", "=FIND(\"-\", [Account])", ["cell", "calculated"]],
		["TEXTBEFORE", "TEXTBEFORE(text, delimiter, [instance], [match_mode], [match_end])", "Returns the text before a delimiter, the first one or the instance-th, respecting case; with match_end 1 the end of the text counts as a delimiter. Blank in the warehouse, #N/A in a cell, when it is not found.", "=TEXTBEFORE([Account], \"-\")", ["cell", "calculated"]],
		["TEXTAFTER", "TEXTAFTER(text, delimiter, [instance], [match_mode], [match_end])", "Returns the text after a delimiter, the first one or the instance-th, respecting case. Blank in the warehouse, #N/A in a cell, when it is not found.", "=TEXTAFTER([Account], \"-\")", ["cell", "calculated"]],
		["TEXTSPLIT", "TEXTSPLIT(text, delimiter)", "Splits text at every delimiter, respecting case. It gives several values, so pick one with INDEX around it, counting from 1; blank in the warehouse, #N/A in a cell, when there are fewer parts.", "=INDEX(TEXTSPLIT([Account], \"-\"), 2)", ["cell", "calculated"]],
		["REGEXMATCH", "REGEXMATCH(text, pattern)", "Returns true when the pattern is found anywhere in the text, respecting case. REGEXTEST is the same.", "=REGEXMATCH([Account], \"^[A-Z]+-[0-9]+$\")", ["cell", "calculated"]],
		["REGEXEXTRACT", "REGEXEXTRACT(text, pattern)", "Returns the first piece of text the pattern matches, or, when the pattern has a group in brackets, what the first group matched. Blank in the warehouse, #N/A in a cell, when nothing matches.", "=REGEXEXTRACT([Account], \"-([0-9]+)\")", ["cell", "calculated"]],
		["REGEXREPLACE", "REGEXREPLACE(text, pattern, replacement)", "Replaces every piece of text the pattern matches. In the replacement, $1 to $9 stand for the pattern's groups.", "=REGEXREPLACE([Account], \"[^0-9]+\", \"\")", ["cell", "calculated"]],
		["TEXT", "TEXT(value, format)", "Writes a value as text in one format: 0, 00 (05), 0.00, #,##0, #,##0.00 (with $ before or % after), commas at the end for thousands, millions or billions ($#,##0.0,, writes $1.2 for 1,234,567), then K, M, B or a text in doubled quotes, or a date made of d, dd, ddd, dddd, m, mm, mmm, mmmm, yy and yyyy, such as mmm d, yyyy or yyyy-mm-dd.", "=TEXT([Amount], \"#,##0.00\")", ["cell", "calculated"]],
		["LOOKUP", "LOOKUP(value, \"DATABASE.SCHEMA.TABLE\", \"key column\", \"return column\", [value2, \"key column 2\"], ...)", "Returns a column of another table for the row whose key equals the value (an exact match). A table keyed by several columns (location, item and week) takes a value and key column for each, up to four. The key, all its columns together, must be unique in that table; it is checked in the warehouse. Calculated columns only.", "=LOOKUP([Region], \"FINANCE.REF.REGIONS\", \"REGION_CODE\", \"MANAGER\")", ["calculated"]],
		["SUMPRODUCT", "SUMPRODUCT(range1, [range2], …)", "Multiplies the ranges cell by cell and adds the products. With conditions, as (C:C=\"West\")*E:E, it is worked out as SUMIFS.", "=SUMPRODUCT(D2:D10, E2:E10)", ["cell"]],
		["HLOOKUP", "HLOOKUP(lookup_value, table, row_number, [approximate])", "Finds a value along a range's first row and returns the value in another row of that column.", "=HLOOKUP(\"Q2\", B1:E3, 2, FALSE)", ["cell"]],
		["COUNTBLANK", "COUNTBLANK(range)", "Counts the blank cells of a range, or the blank rows of a whole column.", "=COUNTBLANK(E2:E40)", ["cell"]],
		["IFNA", "IFNA(value, value_if_na)", "Returns another value when the first is #N/A, such as a lookup that finds nothing.", "=IFNA(XLOOKUP(A2, C:C, E:E), 0)", ["cell"]],
		["ISNA", "ISNA(value)", "Returns true when a value is #N/A.", "=ISNA(MATCH(A2, C:C, 0))", ["cell"]],
		["ISERROR", "ISERROR(value)", "Returns true when a value is any error.", "=ISERROR(A2/B2)", ["cell"]],
		["ISERR", "ISERR(value)", "Returns true when a value is an error other than #N/A.", "=ISERR(A2/B2)", ["cell"]],
		["ISTEXT", "ISTEXT(value)", "Returns true when a value is text.", "=ISTEXT(A2)", ["cell"]],
		["ISEVEN", "ISEVEN(number)", "Returns true when the whole part of a number is even.", "=ISEVEN(A2)", ["cell"]],
		["ISODD", "ISODD(number)", "Returns true when the whole part of a number is odd.", "=ISODD(A2)", ["cell"]],
		["XOR", "XOR(condition, …)", "Returns true when an odd number of conditions are true.", "=XOR(A2>0, B2>0)", ["cell"]],
		["SQRT", "SQRT(number)", "Returns the square root.", "=SQRT(A2)", ["cell"]],
		["EXP", "EXP(number)", "Returns e raised to a power.", "=EXP(A2)", ["cell"]],
		["LN", "LN(number)", "Returns the natural logarithm.", "=LN(A2)", ["cell"]],
		["LOG", "LOG(number, [base])", "Returns the logarithm to a base, 10 unless given.", "=LOG(A2, 2)", ["cell"]],
		["LOG10", "LOG10(number)", "Returns the base-10 logarithm.", "=LOG10(A2)", ["cell"]],
		["NA", "NA()", "Returns #N/A, for a value that is not there.", "=IF(A2=\"\", NA(), A2)", ["cell"]],
		["PI", "PI()", "Returns the number pi.", "=PI()", ["cell"]],
		["TRUNC", "TRUNC(number, [digits])", "Cuts a number off at the digits asked for, toward zero.", "=TRUNC(A2, 1)", ["cell"]],
		["MROUND", "MROUND(number, multiple)", "Rounds a number to the nearest multiple of another.", "=MROUND(A2, 500)", ["cell"]],
		["PRODUCT", "PRODUCT(number, …)", "Multiplies numbers.", "=PRODUCT(A2:A6)", ["cell"]],
		["QUOTIENT", "QUOTIENT(number, divisor)", "Returns the whole part of a division.", "=QUOTIENT(A2, 12)", ["cell"]],
		["GEOMEAN", "GEOMEAN(number, …)", "Returns the geometric mean of positive numbers.", "=GEOMEAN(A2:A6)", ["cell"]],
		["MODE.SNGL", "MODE.SNGL(number, …)", "Returns the most frequent number. MODE is the same.", "=MODE.SNGL(A2:A20)", ["cell"]],
		["RANK.AVG", "RANK.AVG(number, range, [order])", "Returns a number's rank, ties given the average of the places they share.", "=RANK.AVG(A2, A2:A20)", ["cell"]],
		["CORREL", "CORREL(range1, range2)", "Returns how closely two ranges of numbers move together, from -1 to 1.", "=CORREL(A2:A20, B2:B20)", ["cell"]],
		["SLOPE", "SLOPE(known_y, known_x)", "Returns the slope of the best straight line through pairs of numbers.", "=SLOPE(B2:B20, A2:A20)", ["cell"]],
		["INTERCEPT", "INTERCEPT(known_y, known_x)", "Returns where the best straight line through pairs of numbers crosses zero.", "=INTERCEPT(B2:B20, A2:A20)", ["cell"]],
		["FORECAST.LINEAR", "FORECAST.LINEAR(x, known_y, known_x)", "Returns the value the best straight line gives at x. FORECAST is the same.", "=FORECAST.LINEAR(13, B2:B13, A2:A13)", ["cell"]],
		["NPV", "NPV(rate, value, …)", "Returns the present value of payments at the end of each period.", "=NPV(0.08, B2:B6)", ["cell"]],
		["IRR", "IRR(values, [guess])", "Returns the rate at which cash flows are worth nothing today.", "=IRR(B1:B6)", ["cell"]],
		["PMT", "PMT(rate, periods, present, [future], [type])", "Returns the payment each period of a loan.", "=PMT(0.06/12, 60, 25000)", ["cell"]],
		["PV", "PV(rate, periods, payment, [future], [type])", "Returns the present value of a series of payments.", "=PV(0.06/12, 60, -500)", ["cell"]],
		["FV", "FV(rate, periods, payment, [present], [type])", "Returns the future value of a series of payments.", "=FV(0.06/12, 60, -500)", ["cell"]],
		["EXACT", "EXACT(text1, text2)", "Returns true when two texts are the same, case and all.", "=EXACT(A2, B2)", ["cell"]],
		["CONCATENATE", "CONCATENATE(value, …)", "Joins values as text, one value for each argument.", "=CONCATENATE(A2, \" \", B2)", ["cell"]],
		["REPT", "REPT(text, times)", "Repeats text.", "=REPT(\"*\", A2)", ["cell"]],
		["REPLACE", "REPLACE(text, start, count, new_text)", "Replaces count characters from a position with other text.", "=REPLACE(A2, 1, 3, \"X\")", ["cell"]],
		["SEARCH", "SEARCH(find, within, [start])", "Returns the position of text inside other text, ignoring case; * and ? are wildcards.", "=SEARCH(\"north\", A2)", ["cell"]],
		["WORKDAY", "WORKDAY(start_date, days, [holidays])", "Returns the date a number of weekdays before or after another.", "=WORKDAY(A2, 10)", ["cell"]],
		["COLUMNS", "COLUMNS(range)", "Returns how many columns a range has.", "=COLUMNS(A1:F1)", ["cell"]],
		["ROWS", "ROWS(range)", "Returns how many rows a range or a list has: ROWS(A2:A10) is 9, and ROWS(A1#) counts every row of the list in A1.", "=ROWS(FILTER('Worksheet 1'!A:A, 'Worksheet 1'!E:E>1000))", ["cell"]],
		["ROW", "ROW([reference])", "Returns the row number of a reference, or of the formula's own cell.", "=ROW()", ["cell"]],
		["MEDIAN", "MEDIAN(number, …)", "Returns the middle number, or the average of the two middle numbers.", "=MEDIAN(D2:D10)", ["cell"]],
		["RANK", "RANK(number, range, [order])", "Returns a number's rank in a range: 1 for the largest, or for the smallest when order is 1. Ties share a rank. RANK.EQ is the same.", "=RANK(D2, D$2:D$13)", ["cell"]],
		["COUNTA", "COUNTA(value, …)", "Counts the cells that are not blank, text and dates as well as numbers.", "=COUNTA(C2:C10)", ["cell"]],
		["STDEV.S", "STDEV.S(number, …)", "Returns the standard deviation of a sample: how far its numbers typically lie from their average. STDEV is the same.", "=STDEV.S(D2:D13)", ["cell"]],
		["STDEV.P", "STDEV.P(number, …)", "Returns the standard deviation of every number there is, rather than of a sample. STDEVP is the same.", "=STDEV.P(D2:D13)", ["cell"]],
		["VAR.S", "VAR.S(number, …)", "Returns the variance of a sample, the square of its standard deviation. VAR is the same.", "=VAR.S(D2:D13)", ["cell"]],
		["VAR.P", "VAR.P(number, …)", "Returns the variance of every number there is, rather than of a sample. VARP is the same.", "=VAR.P(D2:D13)", ["cell"]],
		["LARGE", "LARGE(range, k)", "Returns the k-th largest number in a range: LARGE(range, 1) is the largest.", "=LARGE(D2:D13, 3)", ["cell"]],
		["SMALL", "SMALL(range, k)", "Returns the k-th smallest number in a range: SMALL(range, 1) is the smallest.", "=SMALL(D2:D13, 3)", ["cell"]],
		["PERCENTILE", "PERCENTILE(range, k)", "Returns the value below which the fraction k (0 to 1) of a range's numbers fall, between the nearest two. PERCENTILE.INC is the same.", "=PERCENTILE(D2:D13, 0.9)", ["cell"]],
		["QUARTILE", "QUARTILE(range, quart)", "Returns a quartile of a range's numbers: 0 the smallest, 1 the 25th percentile, 2 the median, 3 the 75th, 4 the largest. QUARTILE.INC is the same.", "=QUARTILE(D2:D13, 3)", ["cell"]],
		["PERCENTRANK", "PERCENTRANK(range, x, [digits])", "Returns where a value falls in a range, from 0 (the smallest) to 1 (the largest), cut to 3 digits or the number given. PERCENTRANK.INC is the same.", "=PERCENTRANK(D$2:D$13, D2)", ["cell"]],
		["TEXTJOIN", "TEXTJOIN(delimiter, ignore_empty, text, …)", "Joins values with a delimiter between them, skipping empty ones when ignore_empty is TRUE.", "=TEXTJOIN(\", \", TRUE, [City], [Region])", ["cell", "calculated"]],
		["MID", "MID(text, start, count)", "Returns count characters of text from a starting position, counting from 1.", "=MID([Account], 4, 3)", ["cell", "calculated"]],
		["PROPER", "PROPER(text)", "Capitalizes the first letter of each word and lowers the rest.", "=PROPER([Customer])", ["cell", "calculated"]],
		["ROUNDUP", "ROUNDUP(number, [digits])", "Rounds a number away from zero to the requested decimal places.", "=ROUNDUP([Amount] / [Quantity], 2)", ["cell", "calculated"]],
		["ROUNDDOWN", "ROUNDDOWN(number, [digits])", "Rounds a number toward zero to the requested decimal places.", "=ROUNDDOWN([Amount] / [Quantity], 2)", ["cell", "calculated"]],
		["INT", "INT(number)", "Rounds down to the whole number below.", "=INT([Amount])", ["cell", "calculated"]],
		["ISNUMBER", "ISNUMBER(value)", "Returns true when the value is a number.", "=ISNUMBER([Quantity])", ["cell", "calculated"]],
		["CHOOSE", "CHOOSE(index, value1, [value2], …)", "Returns the value at a position in the list, counting from 1.", "=CHOOSE(QUARTER([Business Date]), \"Q1\", \"Q2\", \"Q3\", \"Q4\")", ["cell", "calculated"]],
		["TODAY", "TODAY()", "Returns today's date.", "=DAYS(TODAY(), [Invoice Date])", ["cell", "calculated"]],
		["NETWORKDAYS", "NETWORKDAYS(start_date, end_date, [holidays])", "Counts the weekdays (Monday to Friday) from the start date to the end date, both included, less any holidays.", "=NETWORKDAYS([Invoice Date], [Paid Date])", ["cell", "calculated"]],
		["SUBSTITUTE", "SUBSTITUTE(text, old, new)", "Replaces every occurrence of one piece of text with another.", "=SUBSTITUTE([Account], \"-\", \"\")", ["cell", "calculated"]],
		["UNIQUE", "UNIQUE(column)", "On a blank sheet, lists the different values (or rows) of whole columns of a table's sheet, down and right from the cell, in ascending order. Up to 1,000 rows.", "=UNIQUE('Worksheet 1'!C:C)", ["cell"]],
		["SORT", "SORT(list, [column_number], [order])", "On a blank sheet, lists a table's columns sorted by one of them, 1 smallest first or -1 largest first. Up to 1,000 rows.", "=SORT(UNIQUE('Worksheet 1'!C:C))", ["cell"]],
		["SORTBY", "SORTBY(list, column, [order], …)", "On a blank sheet, lists a table's columns sorted by other whole columns of it.", "=SORTBY('Worksheet 1'!C:D, 'Worksheet 1'!E:E, -1)", ["cell"]],
		["FILTER", "FILTER(list, condition, [if_empty])", "On a blank sheet, lists the rows of a table that meet a condition on whole columns. Join conditions in brackets with * for both and + for either. Up to 1,000 rows.", "=FILTER('Worksheet 1'!A:C, ('Worksheet 1'!C:C=\"West\")*('Worksheet 1'!E:E>1000))", ["cell"]],
		["TAKE", "TAKE(list, rows)", "On a blank sheet, keeps the first rows of a list.", "=TAKE(SORT('Worksheet 1'!C:E, 3, -1), 10)", ["cell"]],
		["CHOOSECOLS", "CHOOSECOLS(list, column_number, …)", "On a blank sheet, keeps the chosen columns of a list.", "=CHOOSECOLS('Worksheet 1'!A:E, 1, 5)", ["cell"]],
		["GROUPBY", "GROUPBY(row_fields, values, function, [field_headers], [total_depth], [sort_order], [filter_array])", "On a blank sheet, a grouped summary of a table: one row for each value of the row fields with SUM, AVERAGE, COUNT, COUNTA, MIN, MAX or MEDIAN of the value columns, and a total row. Up to 1,000 groups.", "=GROUPBY('Worksheet 1'!C:C, 'Worksheet 1'!E:E, SUM)", ["cell"]],
		["PIVOTBY", "PIVOTBY(row_fields, col_fields, values, function, [field_headers], [row_total_depth], [row_sort_order], [col_total_depth], [col_sort_order], [filter_array])", "On a blank sheet, the same summary with one column for each value of the column field, and totals both ways.", "=PIVOTBY('Worksheet 1'!C:C, 'Worksheet 1'!H:H, 'Worksheet 1'!E:E, SUM)", ["cell"]],
		["SUBTOTAL", "SUBTOTAL(function_number, range, …)", "Totals only the rows their sheet shows, leaving out those a search or filter hides: 9 sums, 1 averages, 2 counts numbers, 3 counts what is filled, 4 is the largest, 5 the smallest, 7, 8, 10 and 11 measure spread.", "=SUBTOTAL(9, E2:E40)", ["cell"]],
		// Whole-column functions in a calculated column read a column of the whole
		// table, as a formula in a spreadsheet's table reads a column by name.
		["RANK", "RANK(column, [column], [order])", "Ranks each row's value among the whole column: 1 for the largest, or the smallest when order is 1. Ties share a rank; a blank stays blank. RANK.EQ is the same. Wrap in WITHIN to rank within a group.", "=RANK([Pay])", ["calculated"]],
		["PERCENTRANK", "PERCENTRANK(column)", "Where each row's value falls in the whole column, from 0 (the smallest) to 1 (the largest). PERCENTRANK.INC is the same.", "=PERCENTRANK([Pay])", ["calculated"]],
		["PERCENTILE", "PERCENTILE(column, k)", "The value below which the fraction k (0 to 1) of the whole column falls, between the nearest two. PERCENTILE.INC is the same.", "=PERCENTILE([Pay], 0.9)", ["calculated"]],
		["QUARTILE", "QUARTILE(column, quart)", "A quartile of the whole column: 0 the smallest, 1 the 25th percentile, 2 the median, 3 the 75th, 4 the largest. QUARTILE.INC is the same.", "=QUARTILE([Pay], 3)", ["calculated"]],
		["NTILE", "NTILE(column, groups)", "Puts each row in one of a number of groups of about the same size by its value, 1 holding the smallest: 4 for quartiles, 10 for deciles. Equal values share a group; a blank stays blank.", "=WITHIN(NTILE([Pay], 4), [Department])", ["calculated"]],
		["MEDIAN", "MEDIAN(column)", "The middle value of the whole column.", "=[Pay] - MEDIAN([Pay])", ["calculated"]],
		["SUM", "SUM(column)", "The total of the whole column, so [Pay] / SUM([Pay]) is each row's share of the total.", "=[Pay] / SUM([Pay])", ["calculated"]],
		["SUMIF", "SUMIF(column, criterion, [sum_column])", "The total of sum_column over the rows of the whole table whose column meets the criterion, such as \"Active\" or \">=40\"; 0 when none does.", "=[Pay] / SUMIF([Status], \"Active\", [Pay])", ["calculated"]],
		["COUNTIF", "COUNTIF(column, criterion)", "How many rows of the whole table have a column value meeting the criterion, such as \"Active\" or \">=40\".", "=COUNTIF([Status], \"Active\")", ["calculated"]],
		["COUNTIFS", "COUNTIFS(column1, criterion1, [column2, criterion2], …)", "How many rows of the whole table meet every condition. Name a column twice to count among the rows with this row's own value.", "=COUNTIFS([Region], [Region], [Status], \"Open\")", ["calculated"]],
		["AVERAGEIF", "AVERAGEIF(column, criterion, [average_column])", "The average of average_column over the rows of the whole table whose column meets the criterion.", "=[Pay] - AVERAGEIF([Status], \"Active\", [Pay])", ["calculated"]],
		["AVERAGE", "AVERAGE(column)", "The average of the whole column.", "=[Pay] - AVERAGE([Pay])", ["calculated"]],
		["COUNT", "COUNT(column)", "How many rows of the whole table have a value in the column.", "=COUNT([Pay])", ["calculated"]],
		["WITHIN", "WITHIN(formula, column1, [column2], …)", "Works out the formula's whole-column functions within each group of up to four columns instead of the whole table: a rank within a department, or a share of its total.", "=[Pay] / WITHIN(SUM([Pay]), [Department])", ["calculated"]],
	].map(([name, signature, description, example, modes]) => ({ kind: "function", name, label: name, signature, description, example, modes }));

	// What to use instead of the functions that would give a list of rows.
	const listFunctions = {
		FILTER: "Filter the table's sheet with its column filters; as a whole formula on a blank sheet, =FILTER('Worksheet 1'!A:C, 'Worksheet 1'!E:E>1000) lists a table's rows. For a figure over the rows that match use SUMIFS, COUNTIFS, AVERAGEIFS, MAXIFS or MINIFS, and for a median =MEDIAN(FILTER('Worksheet 1'!E:E, 'Worksheet 1'!C:C=\"West\")).",
		SORT: "Sort the sheet from a column's heading; on a blank sheet, =SORT(UNIQUE('Worksheet 1'!C:C)) lists a table's values.",
		SORTBY: "Sort the sheet from a column's heading; on a blank sheet, SORTBY lists a table's rows sorted by another column.",
		TAKE: "On a blank sheet it lists the first rows of a list, as TAKE(SORT('Worksheet 1'!A:E, 5, -1), 10).",
		CHOOSECOLS: "On a blank sheet it lists chosen columns of a list.",
	};
	// What a calculated column writes for a figure per group, in place of the
	// conditional functions it does not take.
	const perGroup = {
		SUMIFS: "WITHIN(SUM([Pay]), [Department], [Level])",
		AVERAGEIFS: "WITHIN(AVERAGE([Pay]), [Department], [Level])",
		MAXIFS: "WITHIN(PERCENTILE([Pay], 1), [Department])",
		MINIFS: "WITHIN(PERCENTILE([Pay], 0), [Department])",
	};

	function formulaFunctions(mode) {
		return functions.filter((item) => item.modes.includes(mode));
	}

	function helpForMode(item, mode) {
		if (!item || mode !== "cell" || !item.example.includes("[")) return item;
		let column = 0;
		return { ...item, example: item.example.replace(/\[[^\]]+\]/g, () => `${String.fromCharCode(65 + column++)}1`) };
	}

	// withoutQuotedText blanks the quoted text of a formula, keeping every
	// position: brackets and words inside it are text (&" [new]"), not columns
	// or functions. A quote inside a column's brackets belongs to its name.
	const withoutQuotedText = (source) => source.replace(/\[[^\]"]*(?:"[^\]"]*)*\]|"(?:[^"]|"")*(?:"|$)/g, (part) => (part[0] === "[" ? part : " ".repeat(part.length)));

	function activeToken(text, caret) {
		const written = String(text || "").slice(0, caret);
		const before = withoutQuotedText(written);
		const bracket = before.lastIndexOf("[");
		const close = before.lastIndexOf("]");
		if (bracket > close) return { kind: "column", query: before.slice(bracket + 1), start: bracket, end: caret };
		// A dotted name (STDEV.S) is one word.
		const match = before.match(/((?:[A-Za-z_]+(?:\.[A-Za-z]*)*)?)$/);
		const start = caret - (match?.[1]?.length || 0);
		// Letters after a colon, a sheet's "!" or a "$" are a reference
		// (Targets!C:C, $B$2), and letters inside quotes are text: no function.
		const inQuotes = written.replace(/\[[^\]"]*(?:"[^\]"]*)*\]|"(?:[^"]|"")*"/g, "").includes('"');
		if (/[:!$]$/.test(before.slice(0, start)) || inQuotes) return { kind: "reference", query: "", start, end: caret };
		return { kind: "function", query: match?.[1] || "", start, end: caret };
	}

	function formulaSuggestions(text, caret, mode, columns = []) {
		const source = String(text || "");
		if (!source.startsWith("=")) return [];
		const token = activeToken(source, caret);
		if (token.kind === "reference") return [];
		const query = token.query.trim().toLocaleLowerCase();
		if (token.kind === "column") {
			if (mode !== "calculated") return [];
			return columns
				.filter((column) => !query || String(column.label || column.key).toLocaleLowerCase().includes(query))
				.slice(0, 8)
				.map((column) => ({ kind: "column", name: column.label || column.key, label: `[${column.label || column.key}]`, signature: column.label || column.key, description: `${column.type || "value"} column`, example: `=[${column.label || column.key}]`, start: token.start, end: token.end }));
		}
		// With nothing typed, functions are offered only at the start (=), to
		// see what there is; after a bracket, a comma or an operator the help
		// of the function being typed shows alone, until a letter is typed.
		if (!query && !/^=\s*$/.test(source.slice(0, caret))) return [];
		return formulaFunctions(mode)
			.filter((item) => !query || item.name.toLocaleLowerCase().startsWith(query) || item.description.toLocaleLowerCase().includes(query))
			// Names that start with what was typed come before ones that only mention it.
			.sort((left, right) => Number(Boolean(query) && !left.name.toLocaleLowerCase().startsWith(query)) - Number(Boolean(query) && !right.name.toLocaleLowerCase().startsWith(query)))
			.slice(0, 8)
			.map((item) => ({ ...helpForMode(item, mode), start: token.start, end: token.end }));
	}

	function insertFormulaSuggestion(text, suggestion) {
		const source = String(text || "");
		const inserted = suggestion.kind === "column" ? suggestion.label : `${suggestion.name}(`;
		const value = source.slice(0, suggestion.start) + inserted + source.slice(suggestion.end);
		return { value, caret: suggestion.start + inserted.length };
	}

	// editDistance counts the single-letter changes between two names.
	function editDistance(left, right) {
		const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
		for (let row = 1; row <= left.length; row += 1) {
			let diagonal = previous[0];
			previous[0] = row;
			for (let column = 1; column <= right.length; column += 1) {
				const above = previous[column];
				previous[column] = Math.min(above + 1, previous[column - 1] + 1, diagonal + (left[row - 1] === right[column - 1] ? 0 : 1));
				diagonal = above;
			}
		}
		return previous[right.length];
	}

	// nearestName is the closest of names to a mistyped one, when it is close
	// enough to be the likely meaning: a name it starts, or one or two letters off.
	function nearestName(typed, names) {
		const wanted = String(typed).toLocaleLowerCase();
		let best = null;
		for (const name of names) {
			const candidate = String(name).toLocaleLowerCase();
			const distance = candidate.startsWith(wanted) && wanted.length >= 2 ? 0.5 : editDistance(wanted, candidate);
			if (distance <= (wanted.length <= 4 ? 1 : 2) && (!best || distance < best.distance)) best = { name, distance };
		}
		return best?.name || "";
	}

	const didYouMean = (suggestion, wrap = (name) => name) => (suggestion ? ` Did you mean ${wrap(suggestion)}?` : "");

	// arithmeticOnText finds a text column worked out with + - * / or ^, which
	// has no number to give ([Target] / [Region]): said when the formula is
	// saved, where a spreadsheet would show #VALUE! in every cell. A date
	// column may be added to or taken from (a date plus 7 days).
	const textTypes = new Set(["text", "status"]);
	const dateTypes = new Set(["date", "timestamp", "datetime"]);
	function arithmeticOnText(scanned, columns) {
		const byName = new Map();
		for (const column of columns) for (const name of [column.key, column.label]) if (name) byName.set(String(name).trim().toLocaleLowerCase(), column);
		const unquoted = withoutQuotedText(scanned);
		for (const match of unquoted.matchAll(/\[([^\]]+)\]/g)) {
			const column = byName.get(match[1].trim().toLocaleLowerCase());
			if (!column) continue;
			const before = unquoted.slice(0, match.index).match(/([-+*/^])\s*$/)?.[1];
			const after = unquoted.slice(match.index + match[0].length).match(/^\s*([-+*/^])/)?.[1];
			const operator = after || before;
			if (!operator) continue;
			const name = column.label || column.key;
			if (textTypes.has(column.type)) {
				return { position: match.index, message: `${name} is text, and ${operator} needs numbers (character ${match.index + 1}). To join text, use &; to count it, use LEN or VALUE.` };
			}
			if (dateTypes.has(column.type) && !["+", "-"].includes(operator)) {
				return { position: match.index, message: `${name} is a date, and ${operator} needs numbers (character ${match.index + 1}). Add or take days with + and -, or use YEAR, MONTH or DATEDIF.` };
			}
		}
		return null;
	}

	// The functions that take a list whole (=SUM(TAKE(...)), =ROWS(A1#)).
	const listAggregates = new Set(["SUM", "AVERAGE", "MIN", "MAX", "COUNT", "COUNTA", "ROWS", "MEDIAN", "PERCENTILE", "QUARTILE", "LARGE", "SMALL", "STDEV.S", "STDEV.P", "STDEV", "STDEVP", "VAR.S", "VAR.P", "VAR", "VARP", "PERCENTILE.INC", "QUARTILE.INC"]);
	// The totals whose criterion may be a whole list, one figure for each value.
	const eachValue = new Set(["SUMIFS", "COUNTIFS", "AVERAGEIFS", "MAXIFS", "MINIFS", "SUMIF", "COUNTIF", "AVERAGEIF"]);
	const innermost = (text, index) => {
		const open = [];
		for (const match of text.slice(0, index).matchAll(/([A-Za-z][A-Za-z0-9_.]*)?\s*\(|\)/g)) {
			if (match[0] === ")") open.pop();
			else open.push((match[1] || "").toUpperCase());
		}
		return open.at(-1) || "";
	};
	// takesList says whether what stands at `index` of a formula, its quoted
	// text blanked, is read whole by one of those, through any list functions.
	function takesList(text, index) {
		const open = [];
		for (const match of text.slice(0, index).matchAll(/([A-Za-z][A-Za-z0-9_.]*)?\s*\(|\)/g)) {
			if (match[0] === ")") open.pop();
			else open.push((match[1] || "").toUpperCase());
		}
		while (Object.hasOwn(listFunctions, open.at(-1) || "") || open.at(-1) === "UNIQUE") open.pop();
		return listAggregates.has(open.at(-1));
	}

	// The other names spreadsheets also accept, for the functions they name.
	const otherNames = { MODE: "MODE.SNGL", FORECAST: "FORECAST.LINEAR", "RANK.EQ": "RANK", "PERCENTILE.INC": "PERCENTILE", "QUARTILE.INC": "QUARTILE", "PERCENTRANK.INC": "PERCENTRANK", STDEV: "STDEV.S", STDEVP: "STDEV.P", VAR: "VAR.S", VARP: "VAR.P", REGEXTEST: "REGEXMATCH" };

	function formulaDiagnostic(text, mode, columns = [], { lists = false } = {}) {
		const source = String(text || "");
		if (!source) return { state: "idle", message: mode === "calculated" ? "Enter = to build a full-dataset calculated column." : "Enter = to create a formula for loaded worksheet cells." };
		if (!source.startsWith("=")) return { state: "error", position: 0, message: "Formulas must start with =" };
		// A quoted sheet name ('Pivot (2)'!B2) may hold brackets and words that
		// are not functions: it is blanked out, keeping every position, before
		// brackets and function names are checked.
		const scanned = source.replace(/'(?:[^']|'')*'(?=!)/g, (name) => " ".repeat(name.length));
		const stack = [];
		let quoted = false;
		for (let index = 1; index < scanned.length; index += 1) {
			const character = scanned[index];
			if (character === '"') {
				if (quoted && scanned[index + 1] === '"') { index += 1; continue; }
				quoted = !quoted;
				continue;
			}
			if (quoted) continue;
			if (character === "(") stack.push({ character, index });
			if (character === ")") {
				if (!stack.length || stack.at(-1).character !== "(") return { state: "error", position: index, message: `Unexpected ) at character ${index + 1}` };
				stack.pop();
			}
			if (mode === "calculated" && character === "[") stack.push({ character, index });
			if (mode === "calculated" && character === "]") {
				if (!stack.length || stack.at(-1).character !== "[") return { state: "error", position: index, message: `Unexpected ] at character ${index + 1}` };
				stack.pop();
			}
		}
		if (quoted) return { state: "incomplete", position: source.length, message: "Complete the quoted text." };
		if (stack.length) return { state: "incomplete", position: stack.at(-1).index, message: `Complete the ${stack.at(-1).character === "[" ? "column reference" : "function"}.` };
		if (mode === "calculated") {
			const lookup = new Set(columns.flatMap((column) => [column.key, column.label]).filter(Boolean).map((value) => String(value).trim().toLocaleLowerCase()));
			for (const match of withoutQuotedText(source).matchAll(/\[([^\]]+)\]/g)) {
				if (!lookup.has(match[1].trim().toLocaleLowerCase())) {
					const suggestion = nearestName(match[1].trim(), columns.map((column) => column.label || column.key).filter(Boolean));
					return { state: "error", position: match.index, suggestion, message: `Unknown column [${match[1].trim()}] at character ${match.index + 1}.${didYouMean(suggestion, (name) => `[${name}]`)}` };
				}
			}
		}
		if (mode === "calculated") {
			const mismatch = arithmeticOnText(scanned, columns);
			if (mismatch) return { state: "error", position: mismatch.position, message: mismatch.message };
		}
		const blanked = scanned.replace(/"(?:[^"]|"")*"/g, (quoted) => " ".repeat(quoted.length));
		for (const spilled of blanked.matchAll(/(\$?[A-Za-z]{1,3}\$?\d+)#/g)) {
			const after = blanked.slice(spilled.index + spilled[0].length);
			const alone = /[(,]\s*$/.test(blanked.slice(0, spilled.index)) && /^\s*[),]/.test(after);
			if (mode === "cell" && alone && (takesList(blanked, spilled.index) || eachValue.has(innermost(blanked, spilled.index)))) continue;
			return { state: "error", position: spilled.index, message: `${spilled[0]} (a whole list, by its first cell) is read by SUM, AVERAGE, MIN, MAX, COUNT, COUNTA and ROWS only, as =SUM(${spilled[0]}). Elsewhere point at one cell, such as ${spilled[1]}, or at a range of its cells.` };
		}
		// A list formula is read in full as it is entered (list-formula.js).
		if (mode === "cell" && lists && /^=\s*(UNIQUE|SORT|SORTBY|FILTER|TAKE|CHOOSECOLS|GROUPBY|PIVOTBY)\s*\(/i.test(source)) return { state: "ready", message: "Press Enter to list the results down from this cell." };
		const allowed = new Set(formulaFunctions(mode).map((item) => item.name));
		// Function names outside quoted text; a dotted name (RANK.EQ) is read as
		// the function it is another name for.
		const unquoted = scanned.replace(/"(?:[^"]|"")*"/g, (text) => " ".repeat(text.length));
		for (const match of unquoted.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9]+)*)\s*\(/g)) {
			const typed = match[1].toUpperCase();
			const name = otherNames[typed] || typed;
			// A calculated column has no ranges, so INDEX is there for one thing:
			// picking a part of TEXTSPLIT.
			if (mode === "calculated" && name === "INDEX") {
				if (/^\s*TEXTSPLIT\s*\(/i.test(unquoted.slice(match.index + match[0].length))) continue;
				return { state: "error", position: match.index, message: `INDEX at character ${match.index + 1} works only around TEXTSPLIT here, such as INDEX(TEXTSPLIT([Column], "_"), 2).` };
			}
			if (mode === "cell" && (name === "UNIQUE" || Object.hasOwn(listFunctions, name)) && unquoted.indexOf("!", match.index) >= 0 && takesList(unquoted, match.index)) continue;
			if (mode === "cell" && (name === "GROUPBY" || name === "PIVOTBY")) return { state: "error", position: match.index, message: `${name} at character ${match.index + 1} works only as the whole formula on a blank sheet (or inside TAKE), over whole columns of a table's sheet, as =${name}(${name === "GROUPBY" ? "'Worksheet 1'!C:C, 'Worksheet 1'!E:E, SUM" : "'Worksheet 1'!C:C, 'Worksheet 1'!H:H, 'Worksheet 1'!E:E, SUM"}).` };
			// Over a range of cells, FILTER is what an aggregate takes.
			if (mode === "cell" && name === "FILTER" && takesList(unquoted, match.index)) continue;
			// UNIQUE gives several values, which a cell does not hold; counted, they are one.
			if (mode === "cell" && name === "UNIQUE") {
				if (/\bCOUNTA\s*\(\s*$/i.test(unquoted.slice(0, match.index))) continue;
				return { state: "error", position: match.index, message: `UNIQUE at character ${match.index + 1} works only inside COUNTA here, as COUNTA(UNIQUE(C:C)) or COUNTUNIQUE(C:C). To list a column's different values, type =UNIQUE('Worksheet 1'!C:C) on a blank sheet, or tick Unique rows in the Columns panel of the table's sheet.` };
			}
			// Lists of rows do not spill into cells: the grid's own tools make them.
			if (mode === "cell" && Object.hasOwn(listFunctions, name)) return { state: "error", position: match.index, message: `${name} at character ${match.index + 1} gives a list of rows, which a cell does not hold. ${listFunctions[name]}` };
			if (mode === "calculated" && Object.hasOwn(perGroup, name) && !allowed.has(name)) return { state: "error", position: match.index, message: `${name} at character ${match.index + 1} is not used in calculated columns. For a figure per group, use WITHIN, such as ${perGroup[name]}.` };
			if (!allowed.has(name)) {
				const suggestion = nearestName(name, [...allowed]);
				return { state: "error", position: match.index, suggestion, message: `Unsupported function ${name} at character ${match.index + 1}.${didYouMean(suggestion)}` };
			}
		}
		return { state: "ready", message: mode === "calculated" ? "Ready to validate in Snowflake across the full dataset." : "Press Enter to put it in the cell." };
	}

	// closedFormula adds the closing parentheses a formula left open, as a
	// spreadsheet does on Enter (=SUM(A2:A9 becomes =SUM(A2:A9)); a formula
	// with open quotes, an open column reference or a stray ) is left as it is.
	function closedFormula(text, mode = "cell") {
		const source = String(text || "");
		const diagnostic = formulaDiagnostic(source, mode);
		// A function with nothing in it yet (=SUM() is still being written.
		if (diagnostic.state !== "incomplete" || !/function/.test(diagnostic.message) || /[(,]\s*$/.test(source)) return source;
		const scanned = source.replace(/'(?:[^']|'')*'(?=!)/g, (name) => " ".repeat(name.length)).replace(/"(?:[^"]|"")*"/g, (quoted) => " ".repeat(quoted.length));
		if (mode === "calculated" && (scanned.match(/\[/g) || []).length !== (scanned.match(/\]/g) || []).length) return source;
		const open = (scanned.match(/\(/g) || []).length - (scanned.match(/\)/g) || []).length;
		const closed = source.replace(/\s+$/, "") + ")".repeat(Math.max(0, open));
		return formulaDiagnostic(closed, mode, [], { lists: true }).state === "ready" ? closed : source;
	}

	return { closedFormula, formulaDiagnostic, nearestName, formulaFunctions, formulaSuggestions, helpForMode, insertFormulaSuggestion };
});
