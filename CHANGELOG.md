# Changelog

All notable changes are listed here, newest first. Versions follow the release
tags.

## Unreleased

## 0.114.0 - 2026-12-29

### Added

- A hosted deployment that runs queries as each person can keep a shared audit log in a table of its own (`GRIDLINE_AUDIT_TABLE`): who restricted a column or lifted it, asked for and finished an export, or shared, deleted or restored a workbook, with the table, columns, rows and query ID, and never a value. File › Audit log lists it with filters. People named in `GRIDLINE_AUDIT_REVIEWERS` see everybody's events, anyone else their own.
- When the audit log cannot be written, exports, lifting a restriction, sharing with someone new and deleting a workbook are refused with a message, and reviewers see since when.
- `GRIDLINE_DEMO_HOSTED=on` shows the hosted experience on demo data on your own computer, with several people to choose from.
- A hosted deployment that runs queries as each person can run scheduled exports itself and email them, with nobody's computer on (`GRIDLINE_SCHEDULE_TABLE`). A schedule reads as the person who made it, only they see it, and it is sent at most once however many servers run. After the server restarts it waits until its owner opens Gridline once.
- The operator of a hosted deployment sets the mail server, its password and the domains that may be emailed through the environment. People choose only recipients and a message.
- A scheduled export can be paused and resumed.
- A pivot change worked out from a partial period (a month's % difference from a first month with 4 of 31 days) ends in an asterisk, and the pivot banner says what the asterisk means and offers **Leave out partial periods** with one click.
- A new bar chart starts with data labels on when it has up to 12 bars, or bars within 5% of each other, so bars of nearly the same height can be told apart; labels of close values take up to four decimals ($6.1383T, $6.1382T).
- When a chart plots percentages beside amounts (Sum of Net sales and its % of grand total), a new chart puts the percentages on a secondary axis, and a note under that box says why when it is unticked.
- **Copy with headers** in the right-click menu of cells and rows copies the selection with a first line of the columns' names.
- A pivot cell's right-click menu has **Copy with headers**, which copies the picked cells with the pivot's heading row and their row labels.
- The resize line above the charts under a pivot works from the keyboard: Tab to it and press the Up and Down arrows, or Home and End for the smallest and largest height. A screen reader hears its height.
- A pivot by week, month or quarter whose data stops a whole period or more before today says so in its banner: *Data ends Oct 27, 2026: there is no data for Nov or Dec*.
- When pivot cells are marked F or U, the banner explains them: *F favourable · U unfavourable*.
- The ⋯ menu of a date in the Pivot panel's field list offers **Add to Columns by month** and **Add to Rows by month**, in one step.
- While the demo is explored, the header says *Demo data · no charge*, and the welcome screen says the demo can be explored at no charge.
- `TEXT` takes `dddd` for the full weekday (`Monday`), in cells, in calculated columns run in Snowflake and in the demo. The user guide shows how to write a quarter label (`="Q" & QUARTER([Business date])`), as `TEXT` has no quarter format.
- XLOOKUP can match on two columns of a blank sheet by joining them with `&` on both sides, such as `XLOOKUP([Region] & "|" & TEXT([Business date], "yyyy-mm"), Targets!A:A & "|" & Targets!B:B, Targets!C:C)`, so a key column no longer has to be built by hand.
- A scheduled email of an Excel file with a bar, horizontal bar, stacked bar or line chart now shows that chart as a picture in the message, under its opening lines, with the same rows, series, target and axis as the chart in the file (up to four charts for a pack). Mail apps that show only plain text still get the text, and the file stays attached.
- Date filters have **Last N weeks** and **Last N months** beside Last N days, on a sheet, in a pivot and so in a schedule, worked out again at every run. Weeks and months are whole ones before this one, as Last week and Last month are, and the filter says which dates it covers today.
- A pivot left empty by a relative date (*Last month* on data that ended in October) offers the latest month that has data, in one click.
- The schedule form says when a date filter uses fixed dates, so every run would cover the same ones, and suggests a filter that moves on.
- The chart settings say when data labels do not fit, and what to change.
- Pivot dates can be grouped by day of the week (Monday first) and month of the year, in calendar order, in the grid, charts and files. With months of the year in Rows, the field list's menu adds the same date to Columns by year.
- Date filters can keep one day of the week or one month of the year, whatever the year.
- A value compared with last year can compare a partial latest period with the same days last year (October 1 to 27 with October 1 to 27) instead of the whole period. It is a tick box in the value's settings.
- TEXT writes more everyday formats, such as `mmm d`, `mmm d, yyyy` and `$#,##0`, and says which formats it knows when it is given another.
- **Edit…** on a scheduled export changes its name, day and time. What it exports and whom it emails stay as they are.
- Pivot groups collapse and expand from the keyboard: Alt+Shift+Left and
  Alt+Shift+Right on a cell of the group, its right-click menu, or the command
  palette. The result is announced.
- Alt+Down on a cell opens its column's filter. In a column with a list of
  allowed values it still opens that list.
- A value's ⋯ menu in the Pivot panel offers **Add % change from the previous month** (or week, quarter, year or column, as the pivot is laid out) in one step.
- A pivot by month whose date filter finds no data also offers the latest two whole months (*Use Aug and Sep 2026, the latest two whole months*), first when the pivot compares each month with the one before. A filter such as Last 4 months that reaches past the end of the data offers the latest whole months beside the pivot.
- When a change from the previous column or row is blank throughout, the pivot's info bar says why and how to fix it, with a button where one filter change is enough.
- A scheduled pivot's email says where the data ends, and opens with it when a whole month (or other period) is missing before the run: *NOTE: the data ends Oct 27, 2026, 61 days before this run*.
- A chart's colors can be chosen: a palette (Standard, Cool, Warm or Blues, each checked for color-blind readers) and a color for any one series or slice. They are saved with the chart and used in the emailed picture and an Excel file's chart.
- A chart's right axis takes a title, a minimum and a maximum of its own, as the left one does.
- Bar and line charts can show a trendline (a straight line through each series' values), on screen, in the emailed picture and in an Excel file's chart.
- "Copy as shown", in the right-click menu of sheets and pivots and in the command palette, copies the text the cells show ($704.9M) for a message or slides. Copy still copies the plain numbers.
- Adding a field with very many different values (an order number) to a pivot
  is warned about in the Pivot panel, before Update, when column statistics, a
  filter's list or an earlier pivot already showed how many it has.
- Beside the sort buttons and under the search box, one line says about how
  many rows a sort or search of a very large table can read.
- Keep only the latest whole periods: beside Leave out partial periods in the Pivot panel, enter 1 for the latest whole week, month, quarter or year the data has, or 2 for it and the one before. The periods are worked out again on every update, export and scheduled run, and the bar above the pivot names them ("Aug and Sep 2026, the latest two whole months").
- A scheduled export that fails emails its recipients that no file was written, and why. A Run now that fails is shown only in the Scheduled exports list, where a last run that wrote no file now stands out.
- Alt+F5 updates a pivot that is out of date, and on a table refreshes its
  data. **Update pivot** is also in the pivot's right-click menu and the command
  palette, and F6 stops at the **Update** button.
- Type the start of an item's name in any right-click or drop-down menu to go to
  it (`sort l` for **Sort largest to smallest**). A space typed as part of the
  name no longer presses the item the keyboard is on.
- Alt+Down on a pivot opens the Pivot panel at a filter on the cell's field.
- **New blank sheet** in the command palette, first when you type "blank".
- The menu (⋯) on a pivot's date field has **Latest 2 whole months** (or weeks, quarters, years, as the field is grouped), and **Show every month again** to undo it. Help names it.
- When a date filter such as Last month finds no rows because the data ends earlier, the grid says where the data ends and offers periods that have data as buttons, as an empty pivot does. On a very large table that needs one read, so **Find where the data ends** asks first.
- A formula typed in the empty area beside a table is offered as a calculated column: press Enter, or the button that names it, and only a column name is missing.
- `REGEXMATCH`, `REGEXEXTRACT` and `REGEXREPLACE` in cells and calculated columns, and `INDEX(TEXTSPLIT([Campaign], "_"), 2)` for one part of a name split at a separator.
- A chart series can take any color, typed as a hex code, with a note when it is hard to see.
- **Copy as shown with headers** in the right-click menus and the command palette copies the text the cells show with their headings.
- A value's settings can leave out the F and U letters; changes keep their sign or an arrow, and copies, files and emails follow.
- A pivot's **Cell limit** goes up to 25,000 cells, or 100,000 for a pivot of
  one or two values (it was 5,000). A pivot cut short offers a higher limit as
  a button in its banner.
- The Pivot panel says when a field looks nearly unique, such as an order
  number, before anything has been counted: on a very large table, when every
  loaded value is different. **Count … values** checks it in Snowflake, after
  asking.
- A scheduled export that wrote no file, or whose email did not go out, is named in a line above the sheet that opens Scheduled exports, where the reason is. It is read out by screen readers and stays after a reload, until you open that list or dismiss it, or a later run succeeds.
- A value's ⋯ menu in the Pivot panel adds its difference or % difference from any other value in one click, named Var or Var %.
- The command palette also finds Help's answers: "last month" offers "How do I compare this month with last month?" and opens Help there.
- A More button in the status bar lists every figure for the selection when they do not all fit, by mouse or keyboard. The tooltip has them too.
- `TEXT` takes formats in thousands, millions and billions: each comma after the
  digits divides by 1,000, as in `"$#,##0.0,,,"`, and K, M, B or a text in quotes
  can follow (`"$#,##0.0,,,B"` writes $705.6B).
- `REGEXTEST` works as another name for `REGEXMATCH`.
- Column statistics show the median of a number column. On Snowflake it is an
  estimate, marked ≈, from the query already made.
- Saving a calculated column built from a restricted column now offers **Save and restrict**, which adds it hidden and left out of files like the column it reads. **Save anyway** is still there.
- Query history lists columns restricted or their restriction lifted, values typed over cells, and notes, each with who, when and which cell or column, but never what was typed. **Changes only** shows just those.
- **Clear history…** in Query history deletes your queries, from the session and from the file kept on your computer, after asking. Restrictions, typed values and notes stay.
- Query history lists a jump to a row far down a table, with how long it took.
- Conditional formatting goes with an Excel export, a scheduled Excel file and
  each sheet of a pack, as the sheet's own rules: comparisons, text, blanks, top
  and bottom N, color scales, data bars and icon sets. The email of a pivot
  shows the same colors and icons in its table of rows, with text that reads on
  each fill. A formula rule, or one on a column the file does not have, is left
  out, and the Provenance sheet says so. What a rule on a restricted column
  compares with is never sent or written.
- A run's log says which columns each sheet of a pack held, and which columns a
  view or pivot was filtered by.
- Before its first Update, a pivot sheet names the fields picked so far and has an **Update** button of its own. A date that keeps only its latest periods says so on its chip in the panel (*latest 2 whole months*).
- A value against last year, or year to date, on exact dates shows only dashes: the Pivot panel now says why under the value, and **Group Business date by month** puts it right.
- Searching the pivot fields for a restricted column says that it is restricted, and a search that matches nothing says so.
- On the demo data, calculated columns of Sales targets can be grouped by, summarized and filtered in its pivot, and column statistics work on that table.
- Ctrl+Z and Ctrl+Y step back and forward through a pivot's updates, sorts,
  rankings and layout changes. The last few results are kept, so stepping back
  usually asks Snowflake nothing.
- **+ Compare with the previous month** (or week, quarter or year) on a date placed in a pivot shows the latest two whole months and the % change between them, in one step. It stays lit while it is on, and turns off the same way. Right-clicking a month's heading offers it too.
- A chart you give no title says which periods it covers: *Sum of Net sales by Region, Aug 2026 and Sep 2026*. A scheduled file names its own.
- When a chart's bars are too close in value to tell apart, its settings say why and what helps: data labels, or a minimum for the axis.
- The form for a scheduled export starts with what sending it by email needs, and what to ask IT for.
- Type a range of any length in the name box, such as `E40000000:E40001000`: it is selected from its first row and highlighted, and **Total selected rows** gives its exact figures.
- **Changes only** in Query history also lists a column built from a restricted one that was saved with **Save anyway**; a scheduled export created, changed (**Use this view** and **Add this view** too) or deleted; and the history being cleared, with how many queries were deleted.
- The name box and Go To select whole columns: `C:C` or `C:E`.
- The Snowflake connection form says that queries on your own account use Snowflake credits, and how Gridline asks before very large reads, estimates what was used and can warn or stop at a daily number you set.
- A scheduled email whose figures are marked F or U explains the letters in its text.
- Each scheduled export's row says whether its file has a chart.
- A formula can read single cells and short ranges of another table worksheet, such as `='Worksheet 2'!C3` or `=SUM('Worksheet 2'!C3:C20)`. It gives the value that worksheet shows there, in its own sort, filters, search and columns, whether or not it is open, and reads only the pages it needs. Where the row at an address can change, the cell's tooltip says so.
- A scheduled CSV, TSV or JSON Lines file comes with a small text file beside it, and in its email, that says where it came from: table, filters, time and query. After a direct export the message offers Save its record.
- Restricting a column, and lifting the restriction, are steps for Ctrl+Z, in order with cell edits. Undoing or lifting a restriction gives pivots back the values, fields, sort and chart settings it took out, unless they were changed since. Schedules stay as they are: the message names those that still leave the column out and offers to put it back.
- The Restrict dialog names the pivots that use the column, by sheet, with what each will show, and the schedules that only filter, sort, search or match two tables by it.
- Scheduling a view or pivot, adding it to a schedule, or using it in place of the scheduled one asks before a restricted column, or one built from it, begins to be sent. It stays out unless you choose to send it.
- A pivot that shows Count of Rows because its value was restricted says so above the pivot, and so do the schedule, its email and the Provenance sheet, which also name a Top N, sort or built column that went.
- The heading of a calculated column built from a restricted column is marked "fx·R", with the restricted column in its tooltip and for screen readers.
- The query history records when a restricted column is left in a schedule.
- Column statistics gives the 25th and 75th percentiles beside the median.
- Ctrl+C on a selection longer than the rows on hand reads the rest and copies it all, up to 10,000 rows and 100,000 cells, with progress and Escape to cancel. It used to copy the 250 or so rows that were loaded. Past the limit it says what to do instead.
- When a calculated column with WITHIN, RANK or another whole-column function is typed on a filtered sheet, the panel says that it covers the whole table, not only the filtered rows.
- "Show the rest as Other" also works for a Top or Bottom number of rows inside another field, such as the Top 10 restaurants in each region. Each region then ends with its own Other row, and its subtotal is the region's whole total, on screen, in charts and in Excel files. Where Other cannot be used, the reason is shown beside the box.
- A number in a pivot's Rows or Columns can be grouped into bands (**Group into
  bands…** in its menu): a step, with a start and an end if you like. Net sales
  by 5,000 reads *$15,000 to under $20,000*, in the pivot, its charts, files and
  schedules, and a band opens its own rows.
- `FLOOR` and `CEILING` take a step in calculated columns and in cells, as in
  `FLOOR([Pay], 5000)`.
- A schedule made from a saved view remembers it and says so on its card.
- A schedule that still leaves a column out after its restriction was lifted
  says so on its card, with **Put it back**, on any sheet and after a reload.
- Chart works on a blank sheet. It draws the selected cells, or the filled block around the selected cell: text in the first row names the series, text or dates in the first column are the categories, and each column of numbers is a series. Formulas are drawn as the value they show, and the chart follows its cells as they change. **Cells** in its settings points it at another range. When the cells have no numbers, a message says why.
- MEDIAN, QUARTILE and PERCENTILE of a whole column or a long range of a table
  sheet are worked out in Snowflake over every row, instead of showing #REF! or
  #VALUE!. Snowflake's answer is an estimate, as in Column statistics, and the
  cell marks it with ≈.
- A blank sheet whose formulas read tables shows their query time and has its
  own Query history.
- A large copy is listed in Query history as one entry, with its reads, time and
  estimated credits. Repeated finds, and the pages formulas read from another
  sheet, are added up the same way.
- **Email…** in the bar above a pivot, *Email this pivot…* in its right-click menu and *Email this chart and its pivot…* on a chart open the schedule form for that pivot.
- The connection form and the table picker say what a schema is.
- Sharing a workbook on a hosted deployment asks first when the server has no record of a user name, so a misspelt one is noticed, and says what the people it is shared with can do with a restricted column.
- The audit log records who opened a workbook shared with them, and names the workbook in which a column was restricted or its restriction lifted.
- A schedule's card says when the sheet shows a calculated column that its saved view does not have, and offers to add it to the view and send it.
- STDEV.S, STDEV.P, VAR.S and VAR.P (and STDEV and VAR), and COUNTA, over cells,
  whole columns and long ranges, on the table's own sheet or from another one.
  Snowflake works them out over every row.
- LARGE and SMALL of a whole column or a long range, for the first 10,000 places.
- XLOOKUP and VLOOKUP over whole columns of a very large table on another sheet,
  instead of #REF!.
- A cell whose total or lookup leaves rows out because another sheet is filtered
  or searched has a small funnel in its corner. Its tooltip says how many rows it
  covers and which sheet is filtered.
- The audit log says how a run, an export or a schedule change uses a restricted column: that its own values are in the file, or which calculated column is built from it, by the name people see. It also says when the person was asked and chose to send it, and when a column was left in a schedule as it was restricted. **Uses restricted columns** lists only those events.
- The audit log can be saved as a CSV file: the events that match the filters, the newest 10,000. Taking it is itself in the log.
- An email refused because an address is outside the allowed domains is in the audit log.
- A reviewer of the audit log can pause somebody else's schedule from the log. The log records it, the owner's list says who paused it, and only the owner can resume it.
- A scheduled export's **Runs** list names the columns each run sent (*Columns: Region, Net sales*), so a column restricted after a run shows when it stopped being sent.
- **Include Other** in a pivot chart's settings: clear it to chart the top rows without the Other row, on screen and in the Excel file's chart.
- A column heading's menu has **Move column left** and **Move column right**, which move it past the column shown beside it (hidden columns aside, frozen columns among themselves) and keep it selected.
- `TEXT` takes the date formats `dd` (the day), `ddd` (the weekday) and `yy`, in Snowflake and in the demo.
- Each scheduled export says who made it (*Made by ANA on Dec 1, 2026*, the Snowflake user signed in) and lists its kept runs under **Runs**, each with when, how it went, its rows, a Run now and whom it emailed.
- A scheduled export that emails its file can have a **Message** of its own, set when scheduling or under **Email…**, that opens each email above the summary.
- `TEXT` pads whole numbers with zeros: `TEXT(5, "00")` is `05` and `"W" & TEXT(ISOWEEKNUM([Business date]), "00")` gives *W05*, in cells, in calculated columns and in Snowflake.
- `SUMIF`, `COUNTIF` and `AVERAGEIF` in calculated columns, worked out over the whole table in Snowflake: `=[Pay] / SUMIF([Status], "Active", [Pay])`, `=COUNTIF([Pay], ">=50000")`, and with `WITHIN` by group. Criteria are bound, never written into the SQL. A share over a SUMIF is shown as a percentage.
- **NTILE** in a calculated column puts each row in one of a number of groups of about the same size by its value: `=NTILE([Pay], 4)` for quartiles, `=WITHIN(NTILE([Pay], 10), [Department])` for deciles within each department. It runs in Snowflake, and equal values share a group.
- **Switch rows/columns** on bar, horizontal bar, stacked bar and line charts puts a pivot's columns (months) along the axis and its rows (regions) as the series, without rebuilding the pivot.
- The Columns panel shows the table column each field is read from and its declared type (*net_sales · NUMBER(18,2)*), and an exported file's Provenance has a *Source columns* line mapping each field to them.
- Enter in the Columns panel's search goes to the first matching column on the sheet, and Shift+Enter to the next, for a wide sheet; the panel stays open.
- A pivot's *Other* row says how many items it holds, *Other (8,412 items)*, on screen and in a chart, counted in the same warehouse query as the Top N.
- A chart tells a screen reader what it shows before its marks: each series' highest and lowest value and, across dates, the change from the first whole period to the last (*Total: highest May 2026 $3.1T, lowest Feb 2026 $2.8T; from Nov 2025 to Sep 2026 it rises 0.1% to $3.0T*).
- A pivot by week or by day compared with a monthly table (targets, a budget) shares each month out by its days, on screen and in exported and scheduled files, so a weekly Var % against a monthly plan exists. The banner and the file's record say so.
- Calculated columns can read a whole column: `=[Pay] / SUM([Pay])`, `=RANK([Pay])`, `=PERCENTRANK([Pay])`, `PERCENTILE`, `QUARTILE`, `MEDIAN`, `AVERAGE` and `COUNT`, with `WITHIN(…, [Department])` to work them out within each group. Snowflake works each out once per query as a window over the table; on a very large table Gridline asks once before saving one.
- Conditional formatting has a *Formula is true* rule, such as `=[On hand] < [Reorder point]`, comparing a row's columns, and *Format the whole row* colors every cell of a matching row.
- *Restore Snowflake value* on a cell's right-click menu takes away what was typed over it (one undo puts the typing back), and a typed-over cell's tooltip gives Snowflake's own value.
- Query history lists files made in the browser: the current view as CSV, typed values as CSV, and each *Export all rows*, with the file's name.
- Going to a column by name takes the start of its name or one of its words: Go to (Ctrl+G) goes to *transac* as Transactions, and suggests the column names as you type. The command palette offers *Go to column Transactions* when what you type matches a column.
- A Billions number format, beside Thousands and Millions, for cells and pivot values: *$505.4B*, with a money column's dollar sign, in files and charts too.
- When a pivot's newest date is more than a month before today, Data freshness says so in the header (*Latest data Oct 27, 2026 · 59 days ago*), so "last month" is not looked for where the data has none. Help gains *How do I compare this month with last month?*, pointing to Show values as › % difference from the previous column.
- Pivot values can be the 25th, 75th or 90th percentile of a number field (*90th percentile of Pay*), worked out in Snowflake for every row, subtotal and total. Like Median they keep a money column's format in files, and a value condition (*where Grade is Senior*) applies to them.
- **Email only when there are rows** on a schedule: an exceptions report writes its file every run but sends it only when it has data rows (not just totals); the run log says when it was held back. The message's list of the rows a Top N or value filter keeps now covers pivots of several row fields, each row named by all its fields (*West · R1186*).
- A pivot cut off at its cell limit (R10000, R10001… by label) offers **Show the 100 largest** in its banner: one click ranks its rows by the first value, with a total of all rows. Row ranking also offers Top/Bottom 100.
- Pivot **Layout › Sort as one list**: with Tabular row labels and Subtotals off, rows sorted by a value are ranked together across their groups (every region-month, worst first), on screen and in a scheduled file.
- A chart marks a period the data covers only in part, such as the current month: its name gets an asterisk, its bar or point is drawn pale with a dashed outline, and a note under the chart says which days it covers, so a short month is not read as a drop.
- **Show values as** › **Rank largest to smallest, across all groups** (and smallest to largest) ranks each pivot row among every row at its level, not only within its group.
- **LOOKUP** matches on up to four key columns: after the return column, a value and key column for each further key, such as location, item and week. The keys together must be unique in the lookup table.
- **Enlarge** (⤢) on a chart card shows the chart as large as the window; Escape returns to the workbook.
- **Axis titles** for bar, stacked bar, line, area and waterfall charts, on screen, in copied pictures and in Excel files.
- A scheduled email of a pivot cut by a Top N or value filter, with one row field and no column fields, lists the rows it shows and their values in the message (up to 25, then how many more are in the file).
- **Point mode for formulas.** While a formula is typed, after `=`, an
  operator, `(` or a comma, the arrow keys pick a cell and write its reference
  (`=SUM(` then ↑ gives `=SUM(B5`); Shift with an arrow stretches it to a range.
  The cells are outlined and a screen reader hears "Pointing at B2:B5".
- **Restrict column…** in a column heading's menu hides a sensitive column and keeps it out of pivot fields and values, filters, search, formula suggestions and exports until it is lifted from the Columns panel. Calculated columns built from it say so. It is a workbook setting, not access control.
- Choosing an automatic refresh interval says how many queries an hour it runs and about what they cost, from the last run.
- An **Area** chart type: a line chart with the space under each line filled, from zero, on screen and in Excel files.
- A pivot value can be shown as a rank (**Show values as** › **Rank largest to smallest**, or smallest to largest), among the rows beside it: each employee within their department, the departments by their totals. Ties share a rank.
- **Ranking functions in cells:** `RANK` (and `RANK.EQ`), `LARGE`, `SMALL`,
  `PERCENTILE` (and `.INC`), `QUARTILE` (and `.INC`) and `PERCENTRANK`
  (and `.INC`), over ranges of cells, with spreadsheet rules for ties,
  interpolation and errors.
- The schedule dialog names the columns a view's file will have and the
  hidden ones it leaves out ("7 columns: Order ID, … Left out, as they are
  hidden: Labor %."), and says when values typed on the sheet won't be in it.
- A pivot over dates says in its banner which days the data covers
  ("Business date: Oct 28, 2025 – Oct 27, 2026"), so "last month" is read
  against where the data ends rather than today's date.
- **`WEEKNUM` and `ISOWEEKNUM`** in cells and calculated columns: the week
  of the year counted from Sunday (type 1) or Monday (type 2), or the ISO
  week (`ISOWEEKNUM`, or `WEEKNUM` type 21), worked out in Snowflake for a
  calculated column.
- **Keyboard worksheet tabs.** Ctrl+Page Down and Ctrl+Page Up (with Shift
  where the browser keeps them) open the next and previous worksheet, and the
  palette has Next and Previous worksheet. The tabs are a tab list for screen
  readers: one Tab stop, arrows, Home and End to move, Enter to open. The
  browser's title names the open worksheet.
- **Show the rest as Other** for a pivot's Top N or value filter. One Other
  row adds up the rows left out, so the rows shown and Other make the grand
  total. The pivot's chart draws Other as its last bar or slice, and an Excel
  file has the Other line. Sums and counts are exact to the cent; averages,
  distinct counts and ratios stay blank for Other.
- Monthly scheduled exports. **Every › Month** runs on a day of the month you
  choose, 1st to 31st, or on its last day. A day a month lacks, such as the
  31st in April, runs on that month's last day. The list reads "On the last
  day of every month at 6:00 PM".
- **Stop** on a running matching-row count. The count button reads Stop
  while Snowflake counts; pressing it drops the request, so the server cancels
  the query, and the tile goes back to Not counted.
- Go to (Ctrl+G) and the Name box take a column's name: *Net sales* goes
  to that column in the current row.
- Help: the ? button (and **New here? Start here** on the welcome screen)
  opens **Start here**, short steps for the first things people ask (look
  at data, sort and filter, total by month, make a chart, send a report
  every week, add a calculation, where a number came from), and **Words
  used here** explains terms such as warehouse, credits, schema, F / U and
  partial period. The ? key still opens **Keyboard shortcuts**, now the
  third tab. Both are in the command palette.
- F6 and Shift+F6 move focus between the toolbar, formula bar, grid, an
  open side panel, the sheet tabs and the status bar, so the keyboard can
  leave the grid; also in the command palette and the shortcut sheet.
- A scheduled export says when the sheet it was scheduled from has changed
  since (a value added, a filter, other fields), as runs still send it as it
  was then, and **Use this pivot** (or **Use this view**) sends it as it is
  now from the next run, keeping its name, times and recipients. Each sheet
  of a pack says so on its own.
- Every Gridline connection sets a Snowflake statement timeout (an hour
  by default; `GRIDLINE_STATEMENT_TIMEOUT_SECONDS`), so the warehouse stops a
  runaway statement even if Gridline cannot, and tags its statements
  `gridline` so administrators can find them and their cost.
- A scheduled email's latest complete period names its lowest region (the
  row with the lowest attainment, or the value the rows are ranked by), for
  a pivot of one row field with periods across.
- A chart shown largest first is largest first in an Excel file too; its
  values are copied into the chart, and Provenance says it does not follow
  edits to the sheet (as it now also says for a ranked Region then Month line
  chart).
- A scheduled pivot's email gives the latest complete period's totals first
  when months run across it, names the run of periods its grand total
  covers and any it holds only part of, and in a pack gives each pivot
  sheet's totals under the sheet's name.
- An Excel file's chart of a pivot with two row fields, such as Region then
  Month, as a line chart: a line for each region across its months, as on
  screen, instead of no chart.
- A scheduled pivot's email gives the grand total of each value in its text,
  such as "Sum of Net sales: $36,827,864,511,351.40", so the headline reads
  without opening the attachment.
- An Excel file's chart now matches the chart shown: its title (typed or
  shown), values drawn as lines over the bars, and the target as a dashed
  line. A wide pivot has its chart below it, where it is seen on opening, and
  Provenance names the lines, the target and the bar order.
- Scheduled exports can email each file they write to up to 20 people, with
  the file attached, through your own mail server (**Email settings…**:
  STARTTLS or TLS, a test email, the password kept in the credential store).
  The run log says whom each file went to, or why it was not sent.
- An Excel file of a pivot shown with a chart, exported or scheduled (a pack
  too), has that chart beside the pivot: a real chart drawn from the sheet's
  cells (bar, horizontal bar, stacked bar, line, pie or donut), its value
  axis in thousands to trillions, named in Provenance.
- Query history lists the table's scheduled-export runs (each schedule keeps
  its latest 10), with when they ran, how they went, their rows and query ID.
- A pivot value compared with another value has **On plan within (±%)**: a
  value within that band of the compared value is not marked F or U. A partial
  period compared with another value, such as a whole month's target, is not
  marked either.
- An export's record (the Provenance sheet, Parquet metadata and saved note)
  names the warehouse user and role the data was read as, and, for a pivot
  compared with another table, the query that read that table.
- An Excel export of a pivot, and a pivot's sheet in a scheduled pack, is laid
  out as the pivot is shown: row fields down the side, column fields across, a
  bold Total row for each outer group, a Grand total row and a Total column,
  each worked out by the warehouse for its group, with months and years as
  dates shown as months and years. Text files keep one line per cell.
- SUMIFS, COUNTIFS, AVERAGEIFS, MAXIFS and MINIFS can total another
  worksheet's table by whole columns (`'Worksheet 1'!E:E`), worked out in
  Snowflake in that worksheet's filters and search, behind the large-table
  question.
- All notes › Show: All worksheets offers Mark done and Reopen on other
  worksheets' notes too.
- Excel exports and scheduled packs show numbers as the grid does (money,
  percentages, and each pivot value's own format) and write dates as real
  dates.
- Scheduled packs: an Excel scheduled export can hold several views and
  pivots, a sheet each (Add this view on the schedule), written into one file
  on each run with a Provenance sheet describing every sheet.
- Notes on pivot values: Shift+F2 or right-click › New note… on a value. The
  note stays on its value and field items when the pivot is sorted, filtered or
  refreshed, and All notes… lists it and goes to it.
- All notes… can show every worksheet's notes together (Show: All
  worksheets), each with its worksheet's name. Go to opens that worksheet and
  goes to the note.
- Notes can have a due date. An open note past its date reads "Overdue since
  …" when you point at it. The notes list has a Due column, the soonest due
  first, an Overdue filter, and a count of overdue notes.
- Query history lists a compared table's read as its own entry, and reads
  and questions that failed, each with the message it failed with.
- Calculated columns have an Accounting display format: negatives in
  brackets and zero as a dash, undone with the column by Ctrl+Z.
- All notes… names the row each note is about (its Order ID, date and region,
  say) and says why a note is not on screen; Go to brings back the sort,
  filters and search it was written under and goes to its row.
- Removing a pivot (Clear pivot or Remove pivot) can be undone with Ctrl+Z,
  which puts back its fields, settings and collapsed groups.
- A pivot value's number format, decimals and name apply as soon as they are
  chosen, without Update. Thousands and Millions say K and M, and a rise in a
  bracketed format reads 20,094.0M rather than +20,094.0.
- A pivot compared with a table that lacks one of its inner row fields
  (targets have no Status) shows that table's values on the subtotals of
  the fields it has, instead of leaving them all blank.
- A pivot compared with another table exports that table's values too,
  matched as on screen, so attainment against a target is in the file.
- A scheduled export's last run shows the warehouse query it read, and
  Delete asks first, in the row.
- A pivot's export (downloaded or scheduled) matches the pivot as shown:
  partial periods left out as the pivot does, worked out again on each run;
  a column for each value with the pivot's heading; and values shown as a
  difference, % difference or % of another value written that way. Other ways
  of showing a value are written as plain values, and the headings and the
  schedule form say so.
- **% of another value** in a pivot value's Show values as: attainment such as
  92.5% of target, marked favourable or unfavourable.
- A formula that reads a pivot cell (`=Pivot!B2`) or uses GETPIVOTDATA shows
  the value in the pivot's own format.
- **Scheduled exports** (File › Scheduled exports…, on your own computer)
  write the view or pivot that is showing to a folder every day, every weekday
  or once a week at a time you choose, while Gridline is running. Each run
  reads the table as it is then and keeps its own dated file; **Run now**
  writes one at once, and the list shows the next run and how the last went.
- **Leave out partial periods** in a pivot's Layout keeps only the weeks,
  months, quarters or years the data covers in full, and the banner names the
  dates kept.
- GETPIVOTDATA reads a pivot value by its value name and field items
  (`=GETPIVOTDATA("Sum of Net sales", Pivot!A1, "Region", "West")`), so a
  summary sheet keeps the right number however the pivot is laid out; fields
  left out give the subtotals and the grand total.
- A pivot can be compared with another table, such as a targets or budget
  table: **Compare with** in the Pivot panel adds its number fields as values,
  matched to the pivot's rows and columns by field name (a date by month,
  quarter or year with the other table's date), so sales sit beside targets
  and can be shown as the % difference from them.
- The demo data has a second table, SALES_TARGETS: each region's monthly target
  sales and transactions, set near what the region sold. It is small, so its
  pages are sorted and filtered exactly.
- On a table of more than 100 million rows, the first pivot asks **Read the
  whole table?**, as whole-column totals, column statistics and unique rows
  already do. One Continue covers that table's pivots and changes to them
  until the tab is closed.
- Bar and horizontal bar charts can color their bars by the target line:
  green at or above it, red below, with a legend and the gap in each bar's
  hover text.
- **Waterfall charts**: each pivot row's total steps up or down from the last,
  joined by connectors, to a Total bar, with signed labels. **First value is
  the starting balance** draws a bridge, such as budget to actual.
- Pivot values worked out from a partial period (a change from a partial
  week, a moving average or running total over one, last year's partial week)
  are flagged in italics with a dotted underline and say which period.
- **Note owners and status**: a note can name who follows it up and be marked
  Open or Done (a done note's corner is grey). **All notes…** lists the table's
  notes with their cells, filtered by status and owner, to go to or mark done.
- **Views**: save the sort, filters and search on screen under a name and
  switch between them on one worksheet (up to 20 per table, saved with the
  workbook). Choosing a view can be undone with Ctrl+Z.
- A cell formula can read a pivot's cells, `=Pivot!B2` or `=SUM(Pivot!B2:B7)`,
  addressed as the pivot sheet's name box shows them, to build a summary sheet
  from a pivot. The values are as last drawn this session; after opening the
  workbook a reference is #N/A until its pivot sheet has been opened.
- Line and area charts draw a year of days (up to 400 points), as plain lines
  where markers would crowd, and a chart's default title names every value it
  plots.
- Print offers **Fit to one page**: the title, table and charts shrink together
  onto a single page, down to 10%.
- Double-clicking a column heading's edge fits the column to its heading and
  the values on screen, saved and undone like a drag.
- Query history can list **All worksheets** together, newest first, each run
  under its worksheet's name, with Go to worksheet for the others.
- A format chosen with a whole column selected covers every row of the table,
  including rows loaded later, for source and calculated columns alike.
- A calculated column's header menu offers **Filter this column…** when
  Snowflake works out its formula.
- Bar and stacked bar charts draw up to 100 categories, so a year of weeks
  fits as bars or a combo chart.
- Bar, stacked bar and line charts take a vertical axis Minimum and Maximum,
  so a weekly trend around a large figure need not start at zero.
- A secondary axis for bar and line charts: tick Plot them on a secondary axis
  and the values under Also plot get a scale of their own at the right, so a
  percentage or a count beside dollars no longer lies flat at zero. Value labels
  use each value's own format.
- The right-click menu on a pivot value offers Number format… and Conditional
  formatting…, so formatting a pivot no longer needs the command palette.
- A right-click menu on pivot cells: Copy, sort the rows by the value or the
  label clicked, Show the rows behind this, Value field settings… and Pivot
  settings….
- A pivot by week, month, quarter or year tags a first or last period the
  data covers only in part (**partial**, with the days covered), and sets its
  values in italics, so a short final week's −70% is not taken at face value.
- Query history lists every question asked of Snowflake about the table, not
  only views: counts, column statistics, lists of values, whole-column totals,
  lookups and finds, each with its query ID and estimated credits. A pivot's
  time and credits cover all of its queries.
- A pivot prints with its charts below it, each kept whole on a page; the
  print dialog's **Charts below the pivot** leaves them off.
- Horizontal bar charts: row names down the left and bars across, so long
  names fit and **Largest first** reads top down as a ranking.
- A target line on bar, horizontal bar, stacked bar and line charts: a dashed
  line at an amount such as a quota, labelled with its value, always inside
  the axis.
- Conditional formatting on a pivot: rules pick one of its values and color
  its body cells (subtotals and totals stay plain); Top N, color scales, data
  bars and icons rank every cell of that value.
- Conditional formatting has Greater than or equal to, Less than or equal to
  and Not equal to.
- A calculated column's heading has a filter button beside its fx, where
  Snowflake works the column out.
- A relative date filter's chip says which dates it covers today:
  *Business date Last quarter (Jul 1 – Sep 30, 2026)*.
- **+ Add value** in a pivot adds the Sum of the next number field not yet
  summed, instead of a Count of rows.
- Escape in the calculated column settings no longer discards a typed formula
  on its own: the first Escape says so, and a second closes them.
- A calculated column can look up in a blank sheet, for budget against actual
  or quota against sales on every row of the table:
  `=XLOOKUP([Rep], Quotas!A2:A20, Quotas!B2:B20, 0)`. Snowflake does the work;
  the sheet's values go with the query as parameters (up to 1,000 cells a
  range), and changing the sheet reads the table again.
- A formula can read cells on a blank sheet by the sheet's name: `=Quotas!B4`,
  `=SUM(Quotas!B2:B20)`, `=XLOOKUP(A2, Quotas!A2:A20, Quotas!B2:B20)`, or
  `'Q4 targets'!A1` when the name has spaces. Filling or pasting the formula
  moves the cell references and keeps the sheet's name.
- **Blank sheet**: a new worksheet can be a sheet of empty cells (A to Z, 1,000
  rows) instead of a table, for quotas, budgets or a summary laid out by hand.
  Type text, numbers and formulas there as on any worksheet; numbers are
  right-aligned and add up in the status bar. It is kept with the workbook and
  its files and never reads from or writes to Snowflake, so filters, pivots,
  charts, search and refresh are unavailable on it and say why.
- A line chart of two row fields (Region, then week) draws a line per region
  across the weeks, instead of one line running through every region in turn.
- Bar, stacked bar and line charts can plot up to three more of the pivot's
  values (**Also plot**), each its own series, and a bar chart can draw them as
  lines over the bars: a combo chart of actual and its moving average, or this
  year and last.
- Running totals, to-date totals, moving averages and last year's figures
  work along a date grouped by day or week, as well as by month, quarter or
  year. Last year is 52 weeks back, so a week compares with the same week.
  Moving averages can also cover 4, 7 or 13 periods.
- A chart can be copied as a picture, or downloaded as a PNG or an SVG, from
  the ⤓ button on its card: title, legend and plot, ready to paste into a
  slide or an email.
- Pivot values can be shown as the difference, or % difference, from the
  previous row, such as each month against the one before with months in Rows.
- The demo data works calculated columns out over the whole table, as Snowflake
  does: sort, filter, total, find, export and pivot by them.
- In the demo data, the totals of a searched or filtered view cover every
  matching row instead of only the loaded ones.
- On Snowflake, calculated columns are pivot fields: group rows or columns by
  one, sum, average, count or rank by one, filter the pivot by one, and drill
  into it. Snowflake works them out once, before grouping.
- Pivot cells can be selected and copied like a sheet's: click, drag or
  Shift+click a block, move with the arrow keys (Shift extends, Ctrl jumps to
  the edge), Ctrl+A for the whole pivot, and Ctrl+C to copy it as shown. The
  status bar counts and adds up the selection, and Enter on a value opens its
  detail rows.
- Pivot values can be a **Count distinct** of any field (how many different
  restaurants, customers or statuses) or the **Median** of a number field,
  worked out in Snowflake with COUNT(DISTINCT …) and MEDIAN, including with a
  value's condition.
- Pivot values can show a **Running total** across the pivot's periods, and a
  **Moving average** over 3, 6 or 12 periods, beside Year to date and Trailing
  12 months. A period without enough history before it shows "—" and says why.
- Date filters for Yesterday, Last week, This month, Last month, This
  quarter, Last quarter, This year, Last year and Year to date, beside Today,
  This week and Last N days. Snowflake works them out from its current date,
  and they also limit a pivot value to those days.
- Pivot dates grouped by week, month, quarter or year read as periods (*Oct
  2025*, *Q4 2025*, *Week of Oct 27, 2025*) instead of the period's first day,
  in the grid and in charts, and still sort by date. A renamed value is headed
  by its own name alone.
- Protect a sheet: right-click a worksheet tab › Protect sheet… stops changes
  to its cells, notes and data validation (typing, paste, fill, clear, undo),
  optionally leaving formatting or calculated columns open. Selecting, copying,
  sorting, filtering, pivots and exports still work; a refused change says how
  to unprotect. The tab shows a lock and the protection is saved with the
  workbook. It guards against accidents, not people: anyone with the workbook
  can unprotect it, and there is no password.
- Print (File › Print…, Ctrl+P): choose the paper (Letter, A4, Legal),
  orientation (automatic turns a wide table landscape), fit all columns on one
  page or actual size, headings repeated on every page, gridlines, row numbers
  and a title line, then print or save as PDF from the browser's print dialog.
  It prints the loaded rows, a selected block, or the pivot, with the grid's
  number and conditional formats, and reads nothing more from Snowflake. Each
  worksheet keeps its page setup.
- Pivot trends: *Trend* in the Pivot panel's layout adds a column with a small
  line or column chart in each row, of every value across the pivot's one
  column field (months, say). It charts what the value cells show (totals, or
  percents of a total), from numbers Snowflake already returned, so turning it
  on or changing it asks nothing again. The high is a solid green mark and the
  low a hollow red one (green and red columns), and each trend is described in
  words for screen readers and as its tooltip.
- Fill from examples (Ctrl+E): select one or more text columns, type what a
  new column should show for a row or two, and Gridline finds a formula that
  gives it (parts between separators, first or last characters, initials,
  capitals or Proper Case, joined with typed text). It previews the other
  loaded rows and adds the formula as a calculated column Snowflake fills for
  every row.
- Zoom: the − and + beside the worksheet tabs, the zoom list, or Ctrl with the
  mouse wheel over the grid draws the grid from 50% to 200%; at a smaller zoom
  more rows and columns fit on screen. Each worksheet keeps its own zoom.
- Column groups: select columns and press Alt+Shift+→ (or Group columns on a
  heading) to group them under a bracket whose − collapses them and + expands
  them again. Groups nest up to four levels, with level buttons in the corner,
  and are saved with the worksheet.
- Data bars and icon sets in conditional formatting: a bar behind each number,
  from zero, with negative values growing the other way in red; or arrows,
  shapes, symbols or circles by thirds of the range, optionally
  reversed. Both rank the whole table, as color scales do.
- Formula functions: `SUMPRODUCT`, `MEDIAN`, `TEXTJOIN`, `MID`, `PROPER`,
  `ROUNDUP`, `ROUNDDOWN`, `INT`, `ISNUMBER`, `CHOOSE`, `TODAY` and
  `NETWORKDAYS`. All but `SUMPRODUCT` and `MEDIAN` also work in calculated
  columns, computed in Snowflake.
- Data validation on a column (Data validation… in its header menu): a list
  of allowed values, a whole or decimal number, a date, or a text length, with
  limits. An entry that breaks the rule is refused, or kept and circled in
  red. A list column offers its values from a ▾ on the active cell or
  Alt+Down. Circle invalid data marks loaded values that break a rule.
- Trace precedents and dependents: Ctrl+[ selects the cells a formula reads
  and Ctrl+] the formulas that read the cell; Trace precedents and Trace
  dependents in the right-click menu outline them until Escape. Whole-column
  references mark the column.
- Paste Special (Ctrl+Alt+V, or Paste special… in the right-click menu): paste
  only values, only formulas or only formats, turn copied rows into columns,
  or skip blank copied cells. Pasting cells copied in Gridline now brings
  their formats too, undone with the paste in one step.
- Cell notes: Shift+F2, or New note… in the right-click menu, writes a note on
  a cell. A corner mark shows which cells have one and pointing at the cell
  shows it. Notes are undoable, saved with the workbook, and found by Go To
  Special. The table in Snowflake is not changed.
- Go To Special (Special… in the Go To dialog): select the blank cells, typed
  values, formulas or errors in the loaded rows or the selection, then clear,
  format or fill just those cells.
- Ctrl+Enter puts what you typed into every selected cell, keeping the
  selection; a formula's references move with each cell.
- `LET` names values inside one formula, in cells and calculated columns:
  `=LET(margin, [Sales] - [Cost], IF(margin > 0, margin / [Sales], 0))`
  writes the margin once. In a calculated column Snowflake works it out for
  every row.
- Text to columns: right-click a text column to split it at a separator into
  new calculated columns, previewed first and split in Snowflake for every
  row. Calculated columns and cell formulas gain `TEXTBEFORE` and `TEXTAFTER`.

- Names: type a name into the name box to name the selected cells, range or
  columns, use it in formulas (`=SUM(Sales)`), and manage names with the Name
  Manager (Ctrl+F3). A range past the loaded rows, typed or named, such as
  `=SUM(F2:F5000000)`, is totalled in Snowflake.

- Ctrl+Shift+Down, Ctrl+Shift+Up, Ctrl+Shift+End and Ctrl+Shift+Home select on
  past the loaded rows, to the end of the data or the table, and the summary
  under the grid totals exactly the rows selected in Snowflake.

- MAXIFS and MINIFS, over whole columns in Snowflake as SUMIFS is, and INDEX
  within ranges, for INDEX and MATCH together.
- CONTRIBUTING.md sets out what version numbers promise and what Gridline must
  meet before 1.0.

- XLOOKUP, VLOOKUP and MATCH in cell formulas. With whole columns, such as
  `=XLOOKUP("ORD-0000000042", A:A, E:E)`, Snowflake finds the first matching
  row across the whole table, in the order on screen. No match shows `#N/A`.

- Unique rows: a checkbox in the Columns panel shows each combination of the
  visible columns once, with a Rows column counting the rows it stands for.
  Snowflake groups the rows the search and filters select; a filter on Rows
  (such as greater than 1) finds duplicates. Sorting, find, totals and exports
  work on the combinations.
- COUNTIFS, SUMIFS and AVERAGEIFS in cell formulas, keeping only the rows that
  meet every condition, such as `=SUMIFS(E:E, C:C, "West", H:H, "Open")`. Over
  whole columns Snowflake works them out across the whole table.

### Changed

- Unreleased changelog entries are kept as one file per change in `changes/`, which a release folds into `CHANGELOG.md`, so pull requests no longer conflict over it.
- Connect to Snowflake: the row-count setting is under More options at the end of the form, opened by itself when a saved connection counts rows another way.
- A pivot's row label shows the rows behind it with Enter (or its context menu); its ↗ button is no longer a Tab stop of its own.
- Small buttons (a filter chip's ×, a header's filter button, a pivot label's buttons) take a click over at least 24 by 24 pixels, with the same look.
- Pivot value settings for a balance read **Across dates** with *Sum all dates*, *Latest date only*, *Earliest date only* and *Average per date*.
- A bar chart names every bar when the bars are wide enough, wrapping a two-word name onto a second line, instead of every other bar.
- A pivot cut off at its cell limit says the same thing above and below the grid: the bar reads "cell limit reached: only the first 500 cells were read, the rest show –" and the footer gives the cells drawn and "only the first 500 read". Sorted by a column or by its labels, the bar also says the sort orders only the cells (or rows) read, and stays on screen rather than flashing past.
- The pivot bar says its totals cover "the whole table" when no search or filter applies, and "every row the search and filters keep" when one does.
- When a pivot sheet's rows change (on its data sheet, or by its own search and filters), the pivot from before stays on screen, dimmed and marked "Updating…" or "Out of date", with an Update button, until the new one arrives, instead of going blank.
- Opening the Filter panel from the toolbar no longer reads a list of values from Snowflake straight away; values load when you click or type in the value box, or choose a column or condition. Opening it from a column's heading still lists that column's values at once.
- A new scheduled export is named for its sheet and how often it runs (*Worksheet 1 - Daily*), and the name follows the **Every** choice until you type your own, so several schedules of one table can be told apart.
- After **Schedule**, the saved schedule is marked in the list and the dialog says *Scheduled: <name>, next run …*, so the form starting afresh is not taken for nothing saved.
- The schedule option **Email only when there are rows** now reads **Don't send an email when the export has no rows** (same meaning).
- A scheduled view that has changed since it was scheduled now says what differs (*now shows Net sales*, *no longer shows Status*, *sort*, *filters*, *search*).
- A file's Provenance sheet names the restricted columns it leaves out (*Restricted columns left out: 2: Pay, Bonus*), and a scheduled email says *Left out: Pay, Bonus (restricted).* Names only, never their values.
- A pivot value shown as the same period last year says under **Show values as** which period it is compared with (the same month a year before, or 52 weeks back along days and weeks), not only in the cells' titles.
- The user guide says that WITHIN in a calculated column works over the whole table, whatever the sheet's search and filters.
- Copying pivot cells (Ctrl+C or Copy) now copies the numbers themselves, unformatted, as a sheet's cells copy, so a paste into another spreadsheet adds up instead of arriving as text such as "$4,439.3M".
- The charts under a pivot keep a readable height however long the pivot is (at least 240 px, or half the space in a short window), instead of shrinking to their titles under a long pivot.
- Data labels of a value shown in thousands, millions or billions read in the same units as the pivot's cells ($4,439.3M, not $4.4393B), with a decimal more only where neighbouring values would read alike.
- A new chart of months by region, or of Region then Month down the rows, starts as a line per region instead of dozens of grouped bars.
- The formula bar shows a pivot cell as the pivot shows it ($4,439.3M, or the row's label) instead of its raw number.
- On the demo data, the question before a large read says *This is demo data: nothing is charged* instead of naming warehouse credits, and the Compute tile, pivot panel, wide-search and automatic-refresh notes show no credit estimate.
- **Connect to Snowflake** in the header is no longer the highlighted button; the welcome screen's Connect stays the first choice.
- The Compute tile reads in plain words: *X-Small · last query about 0.0010 credits · today about 1.50 credits*.
- Under Query time, **Query details** opens what Snowflake ran and the query's ID, which no longer fills the header; the SQL button's tooltip says what it shows.
- File › **Pin every table to now** is now **Freeze all tables at this moment**, with a tooltip saying what it does.
- After **Schedule**, the form starts afresh as *Schedule another …* with an empty name, rather than a ready-made *… (2)* inviting the same schedule twice.
- Help's month-on-month steps name the Pivot panel's buttons rather than dragging.
- A pivot cut off at its cell limit now shows the cells it did not read as "…" on a hatched grey background, with the tip "Not read: past the cell limit", so they no longer look like cells with no rows (—). The bar and the footer say how many cells there are in all when that is known: "only the first 500 of 80,604 cells were read".
- "+ Add value" in the Pivot panel opens a list of the fields to add (the suggested one first, then every number field, then Count of rows) instead of adding one unasked.
- A second value with the same name is numbered "Sum of Net sales (2)" rather than "Sum of Net sales2".
- A number field added to the pivot's Rows stays there, and a message offers "Use as a value instead".
- Query history names a pivot's Top N, Other and raised cell limit, so two runs of the same fields can be told apart ("Pivot by Restaurant across Business date · 1 value · Top 10 · with Other").
- When rows tie with the last one a Top N keeps, the pivot bar says so: "3 more rows tie with the 10th, left out by label order".
- With Equals, Contains and other typed conditions, the Filter panel reads the column's list of values only once you click, press Down or type in the value box; "Is one of" still lists them at once.
- Once the status bar shows a column's total over every row, its button reads "Column statistics" instead of offering "Total all rows" again.
- When a sort, filter, search or column change finishes, a screen reader hears what was done ("Sorted by Net sales: Rows 1–21") rather than "Sorting by Net sales".
- Running a panel's command from the command palette while the panel is open goes to the panel instead of closing it.
- **Last N days** covers N days ending today, counting today; it used to cover one day more.
- The chart picture in a scheduled email has smooth lettering and is sharp on dense screens. Long names are written whole, over several lines or slanted, instead of cut ("Northea…"); the chart's data labels are drawn when it shows them, and the legend says *(right axis)* as the app does. Schedules made before this version show data labels once updated with **Use this pivot**.
- File › **Scheduled exports and emails…** is the new name of Scheduled exports…, since a schedule can also email its file.
- The Account box of the connection form says where to find the account in a web address such as `app.snowflake.com/myorg/account123`, and the form links to **Help › Words used here**.
- Copied numbers keep the format they are shown in (dollars, percent, decimals) when pasted into a spreadsheet, from sheets and pivots, and are still numbers.
- With dollars, percentages and plain numbers selected together in a pivot, the status bar shows the Count and leaves out a Sum or Average that would mix them.
- Count matches (and Ctrl+End, when it counts for you) and a filter's list of values now ask "Read the whole table?" on a very large table, as column totals and pivots do, once for the browser tab. "Is one of" asks when you choose it; with Equals or Contains you can type a value without being asked, and Down arrow in the box asks for the list. Sorting and searching still never ask.
- A whole-column total is kept when you sort or come back from another sheet, instead of reading the table again. A new search, filter or Refresh works it out afresh.
- Query history names the column in "Column statistics of Net sales", and lists a whole-table total asked for beside a search as "whole table", on its own, not as a second run of the search's.
- The numbers in a scheduled export's email are laid out as small tables. A reader whose mail shows only plain text gets the same numbers as lines.
- The formula box in **Add calculated column** is a few lines tall and grows with a long formula. Enter still saves.
- Pivots scroll sideways by whole columns, as tables do, and a value cut by the right edge is drawn in the part that shows.
- Collapsed pivot groups stay collapsed after Update while the row fields they
  belong to are unchanged.
- Escape in a pivot keeps the active cell, as it does in a sheet; it only
  gives up a wider selection.
- Announcements after a sort say its direction, and the number of matching
  rows is read out when it is known.
- Changing the theme is announced.
- The Pivot panel fits more on screen: a shorter field list, one line for a date field, and **Compare with another table** folded until it is used, so Values and Filters show without scrolling at common window sizes.
- A pivot value on Automatic leaves the cents off when all its amounts are a million or more. The formula bar, copied cells and exported files keep them, and a format or decimals you chose are not changed.
- Filter buttons show a funnel, and the default-alignment button no longer looks like undo.
- The schedule form's note that every run covers the same dates stands out as a warning.
- Clearer words: the sample email message, the delete-worksheet question, *Snowflake query ID* in the email, and *Ready to open the demo data* on the demo.
- A pivot by day of the week or month of the year says when its dates hold more of one day than another (53 Tuesdays but 52 of every other day) or only part of a month, marks the short months as partial, and points to an average per date. Charts of it say so too.
- Adding a date from the field list to Columns while it is in Rows by month of the year adds its years beside it instead of moving it; the message offers to move it.
- "+ Add value" suggests amounts before ratios, and an average for a ratio such as sales per order.
- Data labels on charts use the pivot's own decimals ($4.4B, not $4.4393B), and the ticks of an axis all have the same number of decimals.
- A pivot of thousands of rows appears, scrolls, collapses and takes a click
  at once: only the rows near the view are drawn. Selecting, copying, totals,
  formulas and files still cover the whole pivot.
- A text column's filter menu opens without asking to read the table. Sort or
  type a condition right away; **List values…** asks when you want the list.
- Once you agree to counts of a very large table, each new search or filter on
  it is counted by itself until the tab is closed.
- Query history shows more entries at a time, and closing it brings back the
  Pivot panel it replaced.
- The question before a count or a list of values says, under Details, what is
  read and what follows.
- With several values, a pivot's column labels (such as weeks) stand once above their values, with each value's name below, so more columns fit. Copies, addresses such as =Pivot!B2 and screen readers still get each column's whole name.
- A tabular pivot keeps all its row label columns in view when scrolled sideways, as long as they leave enough room for the values.
- The email of a scheduled pivot with up to 25 rows and no column fields lists the rows whatever their order.
- An out-of-date pivot keeps its full contrast. A dashed frame and the bar above
  it say it is out of date, instead of faded figures.
- **Refresh data** on an out-of-date pivot updates it.
- Undo and redo say which cells they changed (**Cell edit undone in E3**) and
  select them.
- In a formula, Tab takes the first suggestion and Enter commits what you typed,
  as the hint says. Enter takes a suggestion only once you picked it with the
  arrow keys.
- After a search or filter, a screen reader hears how many rows match, or that
  they are not counted yet and how to count them.
- The bar above a pivot is short: what the pivot is of, and anything that changes how its numbers read (the cell limit, partial periods, where the data ends). **Details** shows the rest.
- A new chart of two or three periods with several series starts as bars side by side, with the pivot's rows along the axis, instead of lines. Charts already set up stay as they are.
- **Chart** on a worksheet that already has a pivot goes to that pivot and opens the chart settings there. **New pivot instead** makes another.
- On the demo data, agreeing once to read a whole table covers every kind of read of it until the tab is closed. On a Snowflake account each kind still asks.
- An email address with no ending, such as me@example, is asked about before it is used. Choose the button again if it is right, as a name on a company network can be.
- **Run now** says whom the file was sent to, and a schedule's suggested name starts with the pivot's values (*Net sales by Region - Weekly*).
- The welcome text says that scheduled emails leave through your mail server, and Help says where a formula can be typed.
- A chart's trendline leaves partial periods out, on screen, in the emailed picture and in an Excel file's chart. The legend names the line and the note under the chart says what it leaves out.
- A chart's series colors belong to the series' names, so a filter or a new series no longer moves them. Colors chosen before are carried over.
- In a pivot, the first Escape after a copy keeps the selection.
- An email's summary of a pivot shown as % of row total names the largest column and its share, instead of always 100.0%.
- Sorting a pivot or changing its ranking opens it at the top, on the first
  row in the same column, so the largest or smallest are what you see.
- Selecting all of a very large pivot adds it up in the background instead of holding
  up the page.
- A pivot cut short shows one count of cells in the footer: how many were read,
  of how many.
- Excel files and scheduled emails lay out pivots of up to 25,000 cells as shown
  (it was 5,000).
- The email of a scheduled pivot with weeks or another field across the top lists its rows, with the latest columns that fit and the total, and says how many are left to the file. With a variance, its highest and lowest rows go by that value.
- On a pivot, Tab goes to the next cell and Shift+Tab to the one before, as on a table, instead of stopping at every group's collapse button. Space on a group's cell collapses or expands it.
- A filter's list of values is one Tab stop. Down goes into it from the search box, the arrows, Home, End or a value's first letters move through it, and Space ticks.
- Pasting several cells over a table goes straight in, and one undo takes it back. It asks first only when it would replace something you typed, and says how many cells.
- Selecting a calculated column's cell shows the column's formula in the formula bar, not its value. Changing it there opens the column's settings with the new formula.
- Pasting several cells into a blank sheet pastes them at once; undo takes them back.
- The note in the sign-in dialog says what is kept for the way you sign in (password, key or access token), and that single sign-on never shows Gridline your password.
- Messages appear above the status bar and beside a docked panel, so they no longer cover the row counts and page buttons.
- In a window up to 1,100 pixels wide, the sheet tabs have a line of their own.
- A horizontal bar chart opens tall enough for the names and labels of its bars,
  until you size the charts area yourself. Month and weekday names too long for
  their bars are shortened to Jan, Feb, Mon instead of cut off.
- Number boxes select what they hold when you go into them, so typing replaces
  it, and say so when what you typed is not a number they can take.
- A `#VALUE!` from an unknown `TEXT` format, or from `TEXTSPLIT` on its own, says
  what to change.
- A cell can show up to 15 decimals.
- When Gridline runs on your own computer, Query history is kept after the page closes: up to 90 days, for the account and user signed in, without rows, typed values, search text or the values of filters on hidden or restricted columns.
- The warning on a formula that reads a restricted column tells a formula that gives back the column's own values from one that shows only a rank, a band or a total.
- The Restrict dialog's tick box names the calculated columns built from the column that are taken out of scheduled exports with it.
- The email's table of a pivot with weeks or months across has two heading rows,
  the week once over its values, shows F and U beside a variance, and is kept to
  about 900 pixels wide; weeks that do not fit are in the file.
- Money left on the automatic format has no cents in an Excel file or an email
  when every amount is a million or more, as in the pivot. The cells still hold
  the exact amounts.
- An Excel file of a pivot keeps its row labels in view when scrolled across,
  as well as its headings.
- A schedule of a sheet with conditional formatting says its sheet has changed
  since, until **Use this view** (or **Use this pivot**) sends the colors too.
- A date ticked for a pivot goes in by month when its dates are known to cover more than two months, instead of listing every day. **Use exact dates** in the message, or *Exact date* in its grouping, lists the days. Nothing extra is read to decide, and saved pivots stay as they are.
- **Sort as one list** and **Keep only the latest** can be chosen at once: they set Tabular row labels, Subtotals off or Leave out partial periods as needed, and say so. When they cannot apply, the reason is written under them.
- The bar above a pivot says what F and U mean, and names the latest whole month, without opening **Details**.
- While a new pivot is built, the one before stays on screen, greyed and marked
  as updating, instead of going blank. **Cancel** goes back to it.
- A pivot that is filtered, laid out or ranked another way opens at its top
  left. Sorted from a heading, it opens on the first row with that column still
  in view; refreshed, it stays where you were.
- A pivot value shown as a change from the previous column no longer adds empty columns under the first period and the total, on screen, in charts and in Excel files. A cell formula that reads a pivot by address, such as *=Pivot!E3*, may now point one or more columns too far right.
- The demo data, which costs nothing, no longer asks *Read the whole table?*. Your own Snowflake account still asks.
- The pivot's *Row ranking and filter* is now **Sort and filter rows**, in plainer words, and says whether each row's total or one column sorts the rows.
- One filter alone no longer reads *Group 1 · All*. Several read *All of* or *Any of*.
- Under a pivot, the status bar and Query history count its *values, not counting totals* instead of *pivot cells*.
- The warehouse's size (X-Small) is explained where it is shown, and left out on demo data.
- After a page reload, the Pivot panel no longer says *Changes not applied yet* on a pivot nobody changed.
- Restricting a column now reaches pivots that already use it. The pivot leaves
  the column out the next time it is read, keeps its other fields and values,
  and says so. A pivot waiting for Update says the restriction is why.
- **Take it out of … too**, when you restrict a column, now covers scheduled
  pivots as well as views.
- Scheduled exports says on each schedule which restricted columns it still
  uses, and the form warns when a view or pivot is filtered or sorted by one.
- A new schedule of a sheet still called Worksheet 1 or the like is named after
  the saved view on screen.
- A selection longer than the rows held in the browser says how many of its rows the figures cover ("Loaded rows only: 1,237 of the 1,988 selected"), and **Total selected rows** works out the exact ones in Snowflake.
- Copy, paste, fill, formats, notes and Delete no longer act on part of a selection without saying so: they load it first, or say which rows were copied or that nothing changed.
- A pivot's footer and Query history give its size in the same words, naming both the cells shown and those with rows, and Query history lists the usual 500-cell limit too.
- A typed value or note in Query history comes with the sort and the filtered columns at the time, so its cell can be found after the rows are sorted another way.
- The question asked when restricting a column names the scheduled exports that still send it, not only how many there are.
- The schedule form lists what will be sent in a few short lines, starting with whether a chart is included; the rest is under **More about this file**. The **Schedule** button and the last message stay in view however many schedules there are, and only one part of the dialog scrolls.
- **User name** and **Password** in Email settings are marked optional, with when they are needed and what to do for an account that also asks for a code when you sign in.
- A scheduled pivot that has changed since it was scheduled now says what changed, such as *its chart was removed* or *its filters*.
- A schedule's last run reads *File saved, 6 rows*. The ID of the query it read is under **Runs** and in the line's tooltip.
- The place passwords are kept is called *this computer's password store* everywhere, and Help explains it.
- **Counting all rows** in the connection form is now **Show how many rows a table has**, and its choices say what they do. The usual choice counts each time a table opens; it used to read *When you ask*, which was not so.
- A chart belongs to its pivot as soon as it is drawn: closing its settings, switching worksheets or reloading keeps it, and files and scheduled emails include it. Its settings apply as you change them, **Done** replaces Save chart and Cancel, and Ctrl+Z takes back the chart or the last visit to its settings.
- Searching a data sheet no longer changes a pivot made from it, nor marks it out of date. A pivot made while its data sheet is searched keeps that search as its own. Filters are followed as before.
- The bar above a pivot names the search and filters that narrow its rows, and **Clear search** there takes the pivot's own search away.
- The control that removes a chart reads **Delete** instead of ×. Undo still brings the chart back.
- Renaming a worksheet changes the formulas that read it.
- Credit estimates read "about 0.0008 credits" or "less than 0.0001 credits" everywhere.
- A long selected range on a sorted, filtered or searched demo table now gets its exact total.
- When a range has no exact total, the status bar says why and what would make it possible, such as sorting a table whose rows have no fixed order.
- The numbers of a column or pivot value left on Automatic show the same number of decimals (0.90 and 1.00 beside 0.92), without rounding any of them further.
- The Name box shows a selected whole column as F:F rather than F1:F250.
- Each tab of a scheduled Excel pack is named after its own sheet, as the schedule's card lists them. The first tab used to take the schedule's name.
- Five sheet tabs fit beside the figures of a selected cell on a laptop screen.
- **Use this view** and **Use this pivot** on a schedule ask first when the rows,
  columns or sort it sends would change, and say how. The change history says
  what changed.
- A change from the previous column is headed by that period, *% change from
  Aug 2026*. Names you gave stay, and formulas that read the value by name work
  as before.
- When a restriction takes the only row field from a sheet of a schedule, the
  Restrict dialog says so and offers to leave that sheet out, or pause a
  schedule that has nothing else, until the restriction is lifted.
- Choosing Chart on a table's worksheet with several cells selected says why the chart draws a pivot of the whole table rather than the rows loaded.
- On a blank sheet, typing or pasting an amount such as $1,200 or a percentage such as 10% keeps it shown that way. A cell or column with a number format of its own keeps that format.
- A finished pivot keeps the filters it was built with. Filtering its data sheet no longer changes it or marks it out of date, and Update and a reload keep its figures. A line above it says when the data sheet is filtered differently, and **Use Worksheet 1's filters** takes those filters in one step that Ctrl+Z takes back. A new pivot still starts with the data sheet's filters. Pivots in workbooks you already have keep their figures.
- The date filters Last week, Last month, Last quarter and Last year are now called **Last calendar week**, month, quarter and year, so they are not taken for a pivot's latest whole month. What they mean is unchanged.
- After you save a schedule its form folds away, and **Schedule another view…** or **Schedule another pivot…** opens it again.
- Help › Words used here explains key pair, programmatic access token, MFA passcode, single sign-on, STARTTLS, last calendar month and latest whole month.
- The connection form says what happens to your demo sheets when you connect: they are kept, and **Use demo data** brings them back.
- A whole-column formula says which rows it covers when a filter or a search leaves some out ("42 of 78 rows: filtered on Worksheet 2"), beside the formula bar and in the cell's tooltip. Values typed over cells that are not in Snowflake's total are now said beside the formula bar too.
- The Restrict dialog lists the formulas, on any sheet, that read the column and become #REF!, and says how many earlier files of a schedule still hold it.
- A formula that points at a restricted column says that it is restricted and how to bring it back, not only that it is hidden.
- A file's record names the condition, denominator and time rule of a pivot's values, the filters of a compared table, and the totals an Excel pivot is laid out without.
- A blank sheet grows to hold a paste, up to the 100,000 cells one copy takes, as
  one step to undo. Clearing a range takes as many. A paste that makes the
  workbook too large to save says so, and one that does not fit a table says why.
- Ctrl+End on a blank sheet goes to its last cell in use.
- A new chart of a Top N pivot leaves Other out, and says so, when Other is more
  than five times the largest row shown. Include Other brings it back; charts
  already made are not changed.
- **Rows to keep** in a pivot's sorting takes any number up to 100, such as the
  Top 3, instead of only 5, 10, 25 or 100. Empty keeps all rows.
- **Chart** draws the cells selected on a table's worksheet when all of its rows are loaded. When they are not, it makes a pivot with the selected columns already placed, and says why.
- The status bar counts a pivot's values plainly (*18 values*); how many have rows is in its tooltip. The bar above a pivot explains its letters as *F = better, U = worse*.
- A formula waiting for Snowflake shows *Loading…* rather than an error.
- **Send a test to** starts with the first address in **Email to**.
- A date filter asks for a date rather than offering a list of values, and one search or filter that keeps no rows is no longer described as several.
- **Add this view** and **Add this pivot** say what would be added to a schedule and to whom it goes, and ask first, when that sends rows, columns or a table the schedule does not send now. The button is no longer beside **Run now**.
- A new calculated column is left out of the views saved before it, until **Update** adds it. The message says so when the column is made.
- CSV and TSV files are headed with the names the grid shows, for table columns as for calculated ones; columns shown under the same name keep the table's own names. JSON Lines and Parquet keep the table's column names.
- Sorting a sheet no longer works out again the whole-column totals that other
  sheets read from it. Lookups, single cells and ranges of rows are read again,
  since they depend on the order.
- The audit log says whether a run was due or started with Run now, and what a changed schedule went from and to: its name, time, recipients, table, format, columns and filtered columns, never a value.
- A total of a whole column on another sheet says how many typed values it reads.
- The Restrict dialog also names the formulas that read a column built from the one you restrict, as they keep their figures, and those cells say so.
- A schedule made from a pivot starts as an Excel file, which keeps the pivot's layout and chart.
- Selecting pivot cells of two values (actual and target) shows their Sum, Average, Min and Max in the status bar, as a sheet does, instead of *No sum: the cells hold 2 different values*.
- A compared value's "Flag changes of at least" is now **Highlight changes of at least**, and says that smaller changes still read F or U unless they are within **On plan within**; a cell's tooltip says whether it is over or under the highlight.
- A column's filter, opened from its heading or its right-click menu, drops down under that column's heading instead of under the toolbar's Filter button; opened from the toolbar it stays there.

### Fixed

- **Privacy:** a file no longer has a hidden or restricted column that a visible
  calculated column reads. On the demo's small tables, exports of all rows and
  scheduled files included it while saying it was left out.
- **Privacy:** taking a restricted column out of a schedule that sent nothing
  else left it with no columns, which was read as every column. It is refused
  now, and a run of such a schedule fails instead of sending the table.
- The server leaves restricted columns out of every file of rows itself,
  including those of schedules saved earlier.
- A schedule no longer says its view "now shows" a restricted column.
- A screen reader hears each event once: a sheet that loads says its rows once, a pivot says when it is ready once, and saving the email settings is said once, not again from the status bar or the toolbar.
- The "Save changes?" question reads its message with its title and opens on Save, without moving from Cancel first.
- Escape in the Pivot panel goes back to the Pivot button; F6 into the panel lands in its field search.
- The table picker starts in its search box each time it opens, also after Explore the demo data.
- Column pin buttons say whether they are on, and Cut, Copy, Paste, Paste special and Clear contents in the right-click menu say their keys.
- After Go to a deep row (such as row 500,000,000), the first turn of the mouse wheel scrolls a full step at once; before, it stopped at the edge of the loaded rows while the next rows were read. The row you went to now sits a third of the way down the grid rather than against its bottom edge.
- Sorting or filtering keeps the grid scrolled across where it was, so the column you just sorted stays in view instead of the grid jumping back to column A.
- Pressing or right-clicking a column heading that is cut off at the grid's edge scrolls the whole column into view, past any frozen columns, and the column menu stays open while it does.
- On a short chart card the plot no longer runs up under the legend, and the chart area can no longer be dragged shorter than a card, which cut the card's foot off.
- Side-by-side bars no longer draw data labels that run into each other.
- An Excel file of a pivot whose Top N runs in Snowflake names its Other row with how many items it holds, *Other (9,290 items)*, as the pivot does.
- After sorting a pivot's rows A to Z, turning on Top 10 now shows the kept rows by the value they are ranked by, with the sort arrow on that value instead of on the row label.
- Clearing the filters on a newly made pivot sheet now gives it its own filters, as the bar then says; switching sheets no longer brings the data sheet's filters back.
- A filter ticked from the list of values shows its matching-row count straight away, from the counts the list showed, instead of "Not counted".
- A schedule that a restricted column was taken out of no longer says the view on the sheet has changed since it was scheduled.
- After **Total all rows**, the status bar shows the whole-column figures as soon as they arrive instead of "Loaded rows only", and selecting the same column again reuses them rather than totalling the table a second time.
- Whole-column totals in the status bar follow the format set on the selected columns (currency, decimals, a format code), and a selection of columns that all show numbers alike keeps that format, as the loaded rows' summary does.
- A new pivot sheet starts with its first cell selected, instead of carrying over the block picked on another sheet and adding it up in the status bar; each pivot sheet keeps its own selection.
- Renaming a pivot sheet's tab renames the heading above the grid too, while the heading still has the name it was made with ("RESTAURANT_PERFORMANCE pivot").
- After a pivot is built again (a value added, Update), the selected cell stays on the same row and column labels, and the view keeps its scroll, instead of landing on another cell; the toolbar's number format then shows that cell's format.
- **Add this pivot** is unavailable, with *Already in this schedule*, on a schedule that already sends the pivot as it is now.
- Escape in the Pivot panel, once a pivot is built, closes the panel and puts the keyboard on the pivot, so Ctrl+End and the arrow keys work there at once.
- The formula panel no longer says "Ready to validate" while the line under it shows an error, such as a `TEXT` format that is not supported.
- A new calculated column whose XLOOKUP returns money (a currency column, or blank-sheet cells formatted as currency) starts as Currency, not Number.
- Cells copied from a table's money or percentage column keep that format when pasted into a blank sheet, and cells copied with **Copy with headers** paste with the column names as their first row, keeping their formats.
- With frozen columns, the arrow keys, Tab, End, Ctrl+Arrow and Go to now scroll the active cell wholly into view, calculated columns included, and the grid stops at a column's start so the column beside the frozen ones is never cut.
- A column partly in view at the right edge now shows its values in the part that shows, rather than blank cells or only a conditional-format fill.
- Switching back to a sheet brings it back scrolled across where you left it, so its active cell stays in view.
- In the Columns panel, clicking a column's name or drag handle focuses its row, so Alt+Up and Alt+Down move it from there.
- An Excel file of a Top N pivot whose value has its own name (*Revenue*) now names its Other row *Other (9,290 items)*, as the pivot does, instead of *Other*.
- A scheduled email's grand total over weeks or days names its dates as the rest of the email does (*Grand total, Nov 3, 2025 – Oct 25, 2026*), not as 2025-11-03.
- A Top 10 of a field with thousands of items across column fields (Restaurant by month) is no longer cut short at the cell limit: it reads the cells of the rows it keeps, so it no longer says "cell limit reached" when it has only about 130 cells, and "Show the rest as Other" now adds its Other row.
- Ctrl+Z now undoes adding, changing, moving, deleting or clearing conditional formatting rules, deleting a chart, and renaming the connected table, each as one step in order with your other changes. Before, it passed over them and undid something older.
- The pivot panel's Update button no longer covers the control the keyboard is on, nor do the buttons at the foot of the chart, calculated column and value settings. In a short window they scroll with the rest.
- After "+ Add value", the keyboard goes to the new value.
- Collapsing or expanding a pivot group from the keyboard stays on its button, and a screen reader hears "West collapsed".
- Sorting a pivot is announced, and the sorted heading says so to a screen reader.
- Moving from cell to cell no longer reads out the count, sum and average of that one cell. Selecting several cells still does.
- Escape on a dropdown that is not open closes its panel. An open list closes first.
- F6 reaches the Conditional formatting, Insert chart and Add calculated column panels.
- The same value added twice to a pivot is told apart in the grid, laid-out files and scheduled emails: "Sum of Net sales" and "Sum of Net sales (2)".
- Ctrl+Page Up and Ctrl+Page Down from the charts keep the keyboard on the page when the next worksheet has no charts.
- A screen reader hears selected pivot cells as selected, and "Charts (1)" without its arrow.
- In the pivot panel, Row and Column look pressed when the field is there.
- On a phone-wide window, or zoomed to 400%, the pivot panel, its Update button and "Connect to Snowflake" stay on the screen.
- The pivot's "Data ends …" note and Data freshness say where the table's data ends. With partial periods left out, or a date filter, they gave the last day the pivot read instead (Sep 30 for data that runs to Oct 27).
- **Update** in the Pivot panel applies a filter that was filled in but not added; one that is not complete says what is missing beside it.
- The pivot filter's **Add** button keeps its size and place whichever condition is chosen.
- Side-by-side bars, such as two months by region or a Top 10 with Other, show their data labels: the bars widen to hold them, or every second label sits a line higher.
- Editing a Last N days filter keeps its number.
- **Add this pivot** and other row buttons in the scheduled exports list look unavailable when they are.
- The Account and User boxes of the connection form line up.
- Excel files, including emailed and scheduled ones, open with columns wide enough for their headings and values.
- A pivot's row numbers agree with the name box, and a reference typed in the name box or Go To selects that cell of the pivot.
- "Leave out partial periods" no longer stays on the banner of an empty pivot.
- "Color bars by target" no longer runs off the side of the Create chart panel.
- Clearing the search or filters on a new pivot sheet before building anything now gives the pivot its own, as it does once a pivot is built. The bar no longer says "Search and filters follow Worksheet 1" over a pivot of the whole table, and the old search no longer comes back.
- A pivot cut off at its cell limit names the outer groups it has no rows for, such as "Southwest and West not shown"; the grand total still includes them.
- "Return to this" on an earlier pivot in Query history can be undone with Ctrl+Z, in one step that also puts back the search and filters.
- On an out-of-date pivot, the rows no longer show through the column headings as you scroll.
- When a search or filter could not be read, for example because the daily credit cap was reached, the status bar no longer keeps the row range and totals of the view before.
- In the demo, a column's total is the same to the cent however it is asked for.
- Late data no longer looks like a clean week. A pivot whose dates have no data at all says so, and where the data ends, instead of blaming its value filter. A scheduled export set not to email when it has no rows is emailed with a warning when its dates have no data at all.
- An email about a pivot with no rows no longer counts its total line as a row.
- Typing into a selected range fills the cell the selection began at, not its far end.
- Home and Ctrl+Home bring the first column after the frozen ones into view.
- The line above a pivot shows its whole text instead of cutting it off.
- The message of an empty pivot stays within the part of the sheet that shows.
- Adding a calculated column no longer narrows the other columns.
- Typing a grouping's name (Week) in the pivot panel's date list lands on it.
- Enter in the table search chooses the table found, and **Open worksheet** no longer opens a table the search has hidden.
- In a short window, or zoomed to 200%, the page scrolls and the grid keeps a
  usable number of rows instead of shrinking to one or two.
- At 320 pixels wide the toolbar, its menus and the bars above a pivot wrap, so
  every control can be seen and reached.
- Links in the bars above a pivot are easier to read in the dark theme.
- Leaving the chart settings with Shift+F6 after typing a title, or updating a
  pivot from a value's Settings button, no longer loses the keyboard's place.
- Closing the chart settings after typing a title no longer risks leaving a
  dashed preview behind.
- Chart bars that open their rows are named as buttons to a screen reader.
- The number of formula suggestions is no longer read out after the list has
  closed, and undoing a filter is announced once.
- The grid's name follows a renamed table.
- Ctrl+Page Up and Ctrl+Page Down change sheets from the toolbar's and status
  bar's dropdowns too.
- Emails with tables state their language and mark row and column headings.
- The formula bar and the Pivot panel's field search are no longer grey boxes
  in the dark theme.
- Clicking the empty ruled area beside the last column or below the last row and then typing, pasting or deleting no longer changes the cell selected before. A message offers a calculated column or a blank sheet instead.
- *At* and its time zone stay on one line in the schedule form.
- After the last schedule is deleted, the form is again *Schedule this pivot* with a suggested name.
- The search boxes in the table picker and the Pivot panel show one focus outline, not two.
- With "Compare a partial latest period with the same days last year" ticked, a pivot whose dates do not reach those days shows a dash with the reason, not a percentage against the whole period.
- Square brackets inside quoted text in a formula, as in `=[Region]&" [new]"`, are text, not a column.
- In a sheet, one amount divided by another (`=B4/B3-1`) shows as a percentage instead of "$0.0M".
- An Excel file's chart has the data labels the chart on screen shows, and its right axis is in dollars when its values are.
- The note under a small chart no longer runs past the card, and the bar below the grid stays on one line with many sheets.
- The header says how long a pivot took in all when that was much longer than
  its queries.
- After a pivot is built again with more rows, the selected cell stays in view.
- Color rules stay on a pivot's cells when a group is collapsed or expanded.
- A calculated column such as `=E*G` says how to write a column and gives the
  formula that works, rather than only `#NAME?`.
- A pivot reused from the cache is listed in Query history as such, with no
  time or credits.
- The status bar's Max, "Query details" and "Refresh failed" are no longer cut
  off.
- Ctrl+F on a pivot finds text in the pivot's own cells, instead of the rows of
  the table behind it.
- A scheduled pivot that leaves partial periods out, when only part of its one week has loaded, no longer fails without an email. It sends the same rows the grid shows, marked partial, in an email that starts "Check the data:" and says how far the data goes.
- End in a wide pivot stops with the last column at the right edge, without empty space beside it or a hidden row label. Moving a field between Rows and Columns keeps the active cell in view.
- Leave out partial periods in the bar above a pivot ticks the box in the open Pivot panel at once.
- A schedule whose name was suggested ("… - Monthly") follows its frequency when that is edited; a name you gave stays.
- The bar above a pivot that leaves periods out says its totals cover those periods, not the whole table.
- The box for a custom number format stays open while you type in it, also when the grid scrolls or loads.
- The Filter panel's messages, such as why a value was refused, are read out and
  tied to the box they are about.
- A calculated column you were typing is kept when another panel opens, and
  comes back when you open it again. The warning that Escape discards it is
  read out.
- In **Scheduled exports**, saving a schedule's email goes back to its
  **Email…** button, and deleting one goes to the next schedule's **Edit…**
  button, never to **Run now**.
- Ctrl+Z works from the header and toolbar, not only from the grid.
- Escape on "Read the whole table?" no longer closes the Filter panel under it.
- Renaming the table with Enter or Escape goes back to the grid, and Escape from
  renaming a sheet goes back to its tab.
- Undoing a pivot sheet's own search or filter makes it follow its data sheet
  again.
- An out-of-date pivot no longer says the data sheet changed when the pivot
  itself was filtered.
- The calculated column formula's hint is read once, not twice.
- F6 reaches the table picker of a new worksheet.
- The first heading of the pivot table in a scheduled email names its field
  instead of being empty.
- A pivot sorted by one column (Sep 2026) stays sorted by it after a reload, and so do its chart, a Top 100, *Sort as one list*, ranks, and a fourth row field or third column field.
- A change made just before a reload or before the tab is closed is no longer lost.
- The grand total's % change from or to a partial period is marked \* and not coloured, as the rows above it are.
- A pivot that loses most of its columns shows its first ones, instead of staying scrolled past them.
- A new pivot no longer starts with the date grouping and filter field chosen for the last one.
- The filter panel no longer says to type a value for a condition that takes none, such as Last month.
- A stacked chart of shares adding up to 100% no longer gets an axis to 150% after a filter.
- A week-over-week change stays a comparison with the week before when the pivot is sorted by a value; it compared each row with the row above.
- A horizontal bar chart in an Excel file lists its bars top to bottom as on screen, with the values along the bottom, and a chart of shares has a percentage axis.
- A small chart card gives the plot more room by shortening its notes to a line.
- The selection's summary stays on one line beside many worksheet tabs.
- Values under a pivot's half-visible last column were cut to "$3,93…" after
  an Update.
- **Update** in the banner applies the changes waiting in the Pivot panel,
  instead of building the old pivot again.
- The active cell of a pivot stays in view when an Update moves it, or a side
  panel opens or closes. A pivot of other fields opens at its top left.
- The status bar no longer cuts off Max on a pivot that was cut short.
- With a filter or search on, the message shown while a pivot updates says it
  reads the matching rows, not the whole table.
- **Column statistics** no longer stays in the footer of a pivot worksheet.
- Adding a date field to a pivot no longer moves the fields below it in the
  list.
- In the demo, a pivot by Order ID says how many orders there are in all.
- The details of an Excel export of a pivot sorted as one list say so, not "within each group".
- Opening the Pivot panel beside a pivot no longer widens its value columns so that the last one is pushed out of view.
- A number that rounds to zero has no minus sign: "0.0%" in the status bar, not "-0.0%".
- Error messages, and a calculated column's name and formula, are easier to read in the dark theme: all meet the 4.5:1 contrast guideline.
- Adding a filter in the Pivot panel is read out, as removing one is.
- Escape from Filter or Columns opened from the command palette goes back to the cell you were on.
- Entering a formula with several cells selected says which one cell it filled, not the whole selection.
- F6 from the line of figures above the toolbar goes to the toolbar, not past it to the grid.
- Enter in **Send a test to** sends the test instead of saving and closing the email settings.
- The Filter panel's hint says how to list the values with the keyboard too.
- **Unique rows** on a table that cannot show them no longer uses up an undo step.
- A "Delete this schedule?" question left open is gone when you open **Scheduled exports** again.
- Undoing a search or filter that matched no rows goes back to the cell you were on, not to A1.
- Undoing a new calculated column says so, instead of "Restored calculated columns".
- Selecting a column or range no longer shrinks the sheet tabs. The figures use up to two lines, and the sum is kept longest when they do not fit.
- After Go to (Ctrl+G) from the Pivot panel, the arrow keys move in the grid.
- Count values in the Pivot panel no longer shows "number is not defined".
- An error explained beside the formula bar goes when you open another sheet.
- The Pivot panel no longer gives the large-table warning that Update is about to ask.
- On a phone-width window the page buttons no longer run past the edge.
- **Decrease decimal** and **Increase decimal** change what you see by exactly one
  place on Automatic, in a sheet and on a pivot: 0.63 becomes 0.6 or 0.627.
- A calculated column that gives text, such as `=TEXT(MONTH([Date]),"00")`, starts
  as Text and keeps its leading zeros. A text such as 03 in a Number column keeps
  them too, on screen and in Excel and JSON Lines files.
- Renaming a pivot value keeps the colour chosen for it in charts.
- On a pivot, a new conditional formatting rule starts on the value you selected,
  not on the first one.
- A calculated column that answers yes or no shows TRUE or FALSE, not 1 or 0.
- The status bar's summary of loaded cells, and the tooltip of a formula that totals a range, say how many typed values they include, or that a total worked out in Snowflake leaves them out.
- A pivot marked out of date after its worksheet switched to another saved view says which view it was built from and which one Update will use.
- A month the data covers only in part, such as October 2025 in a pivot of
  months by years, is marked in a scheduled email and its Excel file as it is in
  the app: a dashed line or a paler bar in both charts, a star in the email's
  table and italics on the sheet, each with the days covered.
- The email of a Top 10 + Other pivot lists the Other line.
- The Provenance sheet counts a pivot's rows as the app and the email do: *6
  rows and a total line*, not 7 rows.
- The restricted columns a file leaves out, and the columns built from one, are
  on lines of their own in the email and the Scheduled exports form.
- **Add % change from the previous month** no longer vanishes from a value's menu when the month is above another row field: it stays, with what to move first written under it.
- Sorting a pivot from a heading updates **Order** in the open Pivot panel at once.
- A pivot answered from results read in the last 5 minutes says when they were
  read, not that they were read just now. **Refresh data** always reads the
  pivot again.
- An empty pivot sheet no longer shows the query time and cell count of the
  pivot shown before it.
- A pivot cut short at its cell limit says how many of its rows are missing
  though the grand total counts them, in the banner and in a line above the
  grand total.
- Values in a pivot's last column were still cut to "$3,93…" after the bar
  above the pivot changed height.
- Going back to a pivot after the search or filters of its data sheet changed
  no longer loses the place it was scrolled to.
- A formula on another sheet that read a pivot's values no longer keeps showing a column's figures once the column is restricted.
- A file, its Provenance sheet and a scheduled email no longer say a restricted
  column was left out when the file uses it: as a pivot's field or value, from
  a compared table, in a copy or a formula, or to filter or sort. They say *Uses
  restricted columns* and how, sheet by sheet in a pack, for schedules made
  before a column was restricted too.
- A filter on a restricted column no longer shows its value in an email,
  Provenance, a file's record or the history of a deleted schedule.
- Provenance no longer prints a formula built from a restricted column after
  the column was taken out of a schedule, and lists only the calculated
  columns that the file has or reads.
- Restricting a column no longer takes columns built from another restricted
  column out of schedules.
- **Add this view** keeps the sheet's restricted columns on record, so a pack
  names what that sheet left out.
- A pivot no longer says the search or filters changed when a column was
  restricted.
- A view saved before a column was restricted shows as the view on screen again.
- Shift+click after a long scroll selects from the cell first clicked. It used to start from the first row still loaded, with a wrong sum and no warning. The active cell no longer moves by itself while scrolling.
- Shift+Page Down and Shift+Down go on past row 250 after a jump back to row 1.
- The subtotals of a "Top 10 in each region" pivot are headed **total of rows shown**, and Details says so. An Excel file of it had each region's full total there; it now has the same figures as the screen.
- The message about updating a pivot no longer covers the Cancel button, and goes when the build ends.
- Pivot groups you closed stay closed after a reload, and "This worksheet has its own search and filters" shows straight after one.
- Counts of a hundred million and more fit inside the column statistics panel.
- Adding a calculated column keeps you on the row you were on.
- **Sort largest to smallest** on a pivot column's heading (Sep 2026) sorts by that column, as a click on the heading does, not by the total of every column.
- A pivot value shown as a change from the column before no longer offers to sort by its total or its first column, which are blank. It says why.
- Groups sorted by a column's change or share are in order of what they show, as the rows in them are.
- An Excel file or scheduled email of a pivot sorted by a change, by a share of its row, or by a value after one marked F or U lists the rows in the order on screen.
- Restricting a table's only text column keeps it out of the search. The search still matched it, so typing a value showed which rows had it.
- A pivot without column fields reads *Refreshed* after it is built or refreshed. It said *Cached*, because one of its queries answered two of its parts. Figures that were read earlier still say so, with the time they were read.
- The warning under a formula on a restricted column no longer says the values stay hidden when some can come back as they are, as with `TEXT`, `FLOOR`, `ROUND`, `LEFT` or an `IF` that returns the column.
- A formula that totals another sheet's column says in its tooltip when values typed over that column are not included.
- Restricting a column no longer adds a *Search* step to undo, and undoing an earlier step no longer brings the column back into the search.
- A very small cost estimate reads *under 0.0001 credits*, not *at most ≈<0.0001 credits*.
- An email that could not be sent, as a test or from a schedule, says which server and port were tried, what went wrong and what to check, instead of only that the server could not be reached.
- An email the server had accepted is no longer reported as not sent when the server then closes the connection badly.
- Reloading the page no longer rebuilds a pivot whose search or filters have changed: it comes back with the rows it was built on, still marked out of date, until you choose **Update**. On a very large table a reload reads nothing for it: when its figures are no longer held, the sheet says so and waits for Update.
- Detail rows and files of a pivot marked out of date cover the rows its figures show, not the ones Update would read.
- The arrow beside the search box says which columns a search reads: every column in the demo data, or the table's own default columns by name. Only those are highlighted, and a number that matches as it is stored ($18,500.70 for 18500) is marked too.
- A pivot narrowed by a search is no longer told to widen its filters.
- A line chart with a single, partial point shows it as a ring instead of drawing nothing.
- The chart settings name what is drawn: with Region and Business date in rows, a line chart says its series are the regions.
- The dash in a grand total's change from the previous row or column says why, in its tooltip and to a screen reader.
- A column named in brackets in a cell formula, such as `=SUM('Worksheet 2'![Sales])`, is answered with the letter to write instead before it is applied.
- A formula that reads a column or worksheet that does not exist says which one is missing, and what the last column is.
- A value still being read is no longer replaced by the IFERROR alternative.
- Restricting the column that matches a compared table no longer drops the other table's figures from a scheduled pivot.
- A schedule no longer says that its view or pivot has changed when only a restriction changed it.
- The pivot panel no longer offers a compared table's restricted columns, or lists its fields twice after Update.
- Files and emails name a restricted column left out of a compared table.
- On Snowflake, the exact total of a selected range in a sorted table covers the very rows on screen where several rows share the same sort value.
- On an unsorted Snowflake table with no row key, a range's total could be of other rows than those shown. The status bar now says that the rows have no fixed order instead.
- The demo no longer asks about warehouse credits after switching back to a sheet.
- Query history names the range a total was for, with its rows ("Total of Transactions, F5000:F6987 (1,988 rows)"), instead of calling it a whole-column total.
- Distribution labels in Column statistics show both ends of each band.
- A scheduled email says when regions tie for highest or lowest, or when all are equal, instead of naming the same region as both.
- The formula check in the calculated column panel no longer calls a formula valid that saving then refuses, such as SUM([Pay] WITHIN [Region]). It shows the form that works: WITHIN(SUM([Pay]), [Region]).
- A pivot with thousands of rows and hundreds of columns (restaurants by day) no longer freezes the page for seconds each time it is updated, and scrolls smoothly in every direction. Only the columns near the view are drawn; the selection, copying, Go to, find and files still cover the whole pivot. Colour rules on a pivot of millions of cells are applied a few seconds after it is shown, without stopping the page.
- Sorting a pivot's kept rows by another value or by one column keeps its Other row, which was dropped before.
- A schedule of one saved view was said to have changed as soon as another view
  of the sheet was showing.
- The formula check no longer says *Valid* for a formula that saving refuses.
- Pivot labels of a money or percentage column, or one with a number format of
  its own, read as on the sheet: *$15,000.00*, not *15000*.
- A calculated column that counts or ranks, `WITHIN(NTILE(4, …), …)` among them,
  starts as Number, not Currency.
- A calculated column's name that is already used is refused beside the name,
  and stays so until the name changes.
- A restricted column taken out of a schedule gives the same file whichever way
  it is taken out, and the pivot is no longer said to have changed.
- Emails, cards and the Restrict dialog name a restricted column as taken out
  only for schedules that had it.
- The bar above a pivot says in a few words that a restriction changed it; it
  was behind Details.
- Choosing Chart before there is a pivot now adds the chart by itself as soon as the pivot has figures. The Pivot panel says so until then, with a button to give it up.
- Choosing Chart on a worksheet whose pivot already has a chart goes to that chart instead of adding a second one like it. A second chart added on the pivot's own sheet says that it is like the first.
- Restricting a column that a pivot groups by also removes its values from the colors that pivot's charts remember, so the workbook file no longer keeps those names. Colors chosen for them by hand go too.
- A number or date that does not fit its column shows as ##### instead of cut short, on sheets, in pivots and in print; its tooltip and the formula bar have the whole value. On a blank sheet the column widens for it, unless you have set its width.
- After **Add Aug 2026**, or another offer to widen a date filter, the bar above the pivot no longer goes on advising it.
- Ctrl+Z on a sheet with nothing to undo says which sheet the last change was on, and **Undo it** goes there and undoes it.
- Messages at the bottom right stay inside the grid's frame.
- A pivot's Top N or value filter is now stated wherever a file is described (the Provenance sheet, the record beside a CSV or JSON Lines file, Parquet metadata, the email and the list of runs): the rule, how many rows it kept of how many, where the rest went and any tie left out. "All matching rows included" no longer says yes when the rule left rows out.
- A Top N pivot compared with another table no longer has, in its file, the rows only the other table has.
- A schedule of an unsorted view no longer says it lost its sort when a column built from a restricted one is left out, and a pivot's count of rows is kept.
- A whole-column formula on another worksheet includes values typed over that worksheet when all its rows are loaded, as a range with row numbers does.
- The email of a pivot compared with a second table names both tables.
- The change history says which restricted columns were left out when a schedule was made.
- A suggested schedule name is no longer cut in the middle of a word.
- "Read the whole table?" no longer opens over a formula being typed: it waits until the edit is finished.
- In the demo, searching or filtering by part of an order ID counts every
  matching row, so pages, counts, totals, statistics and pivots agree.
- A count smaller than the rows already on screen is never shown as the count: it
  reads as not counted, with the rows seen so far and a way to count again.
- Query history names calculated columns and other sheets' columns as people see
  them, states the conditions of SUMIFS and COUNTIFS, and labels a pivot that
  comes back out of date with the search and filters it was built over.
- The toolbar's progress text for a copy or a pivot is no longer cut off.
- A pivot that keeps its Top N (or filters rows by a value) and is compared with
  another table showed that table's total, and its Other row, for the rows kept
  only, under the label "Total of all rows". A Top 3 of six regions showed about
  half of the target. They now cover every row, on screen, in files and in
  emails. If you sent such a pivot, send it again: schedules are right from
  their next run.
- A scheduled Top N compared with another table finds its rows at each run. It
  kept those of the day it was made, so a region new to the top had no target.
- A number column partly past the window's right edge no longer shows ##### when the column is wide enough.
- The Snowflake connection form keeps **Close** and **Connect** in view while its fields scroll, and says itself which box is still empty.
- The formula bar no longer keeps its formula colour when a pivot cell is selected.
- Selecting a cell no longer cuts a number that just fits its column.
- A chart's note, such as what the * after a part month means, is no longer cut off, and is in the picture copied or saved.
- Adding a value to a pivot no longer removes the Count of Rows it already shows.
- The open sheet's tab is scrolled into view when there are more tabs than fit.
- Restricting a column names the right sheet of a scheduled pack.
- The first column and the total of a change from the previous column have a short heading, such as *Sum of Net sales, % change*.
- XLOOKUP and VLOOKUP over whole columns no longer say #N/A for a value that is
  in the table. In the demo this happened on any sorted, filtered or searched
  sheet; on Snowflake, when the lookup's query failed. A lookup that could not go
  through every row now shows #VALUE! and says why.
- When several rows match, a lookup returns the first in the order shown, on
  Snowflake too.
- XLOOKUP's match and search modes that are not supported say so when the cell is
  selected, as does MATCH over a whole column.
- A conditional total whose query failed shows #VALUE! with the reason, not a
  figure from the loaded rows.
- Editing a sheet is quick again when a formula covers thousands of pasted rows:
  about 0.1 seconds an edit, from several seconds with 10,000 rows.
- After a reload, a Top N or value-filtered pivot that is out of date comes back
  on screen while its figures are held (about 5 minutes), as other pivots do.
- The question before reading a very large table gives its size after a reload,
  and is not asked for the demo's tables, which cost nothing.
- Query history names the columns a search was limited to.
- With a search that matches nothing, the row counts read 0 of the table's rows.
- An email of a pivot cut by a Top N, a value filter or the row limit no longer calls the lowest row shown the lowest of all: it says *Lowest Region of the 7 shown*. The description of a chart for screen readers does the same, and never names Other as the lowest.
- A file's record no longer has a line about partial periods when the pivot has no date field.
- The form for a CSV of a pivot with an Other row says that the file does not have that row.
- On a hosted server, a file's record names the person who ran it and the version, the Email… box no longer offers to be left empty, and deleting a schedule no longer speaks of files left in a folder.
- A schedule's suggested name leaves out a field that does not fit instead of cutting its name in half.
- A sheet with more than about 50 different totals or lookups over whole
  tables, such as a SUMIFS report of regions by month, never finished loading
  and went on querying Snowflake for as long as it was open. Each question is
  now asked once.
- When Snowflake could not answer a whole-column formula such as `=SUM(E:E)`,
  the cell showed the total of the loaded rows as if it were the whole one. It
  now shows an error that says why.
- On a hosted server that runs each person's queries as themselves, the browser
  keeps each person's workbook, typed cells, recent tables and settings apart.
  Whoever signed in next on the same browser used to see the last person's open
  workbook, and coming back left it no longer saving to the server. A workbook
  an earlier version kept in the browser is opened only when the person says it
  is theirs.
- When somebody else has signed in in another tab, a page left open says so
  instead of saying its workbook is no longer on the server.
- A pivot compared with another table, and filtered by a field that table does not have (one restaurant beside targets by region), had a target total larger than the rows on screen, and its files had more rows. The other table's subtotals and totals now add up exactly the rows shown, on screen and in every file, copy and scheduled email, however the dates are grouped and under a Top N.
- A text file of a pivot that leaves partial periods out and shows shares of a total now divides by the total of the periods in the file.
- The status bar adds up pivot cells of a value and its share as plain numbers, not as a percentage such as 7,365,572,902,270,480.0%.
- A chart in an Excel file plots as many rows as the same chart on screen (a year of days on a line, 100 bars along an axis, 30 bars across or slices), so a 51-week chart no longer drops its first week.
- Clear all rules in Conditional formatting says how many rules it cleared, aloud too, and offers Undo.
- A pivot whose value filter keeps no row says so ("No rows have Var % less than -10%, the pivot's value filter") rather than naming where the data ends.
- In a short window (zoomed to 200%), an open chart dock gives way before the grid: a row of the grid and the dock's Charts toggle stay in view, where the grid had no height at all.
- Scheduling a view of more than a million rows says how many it has, that each run writes as many as the export limit allows, and that a filter or a pivot keeps the file readable.
- With a column frozen, a grid scrolled all the way right comes to rest on whole columns when there is room: the column beside the frozen one no longer shows only its last letters.
- Removing the email settings clears the "Send a test to" address too, rather than keeping the old sender's address in the form.
- A scheduled email counts the same rows as the schedule's card: a pack's "in all" and each pivot sheet leave its total lines out and name them beside it (64 rows in all had been 61 on the card).
- Deleting a chart can be undone from the message that says so, which puts it back at its place, and focus moves to the next chart (or the Chart button) rather than to the page; a screen reader hears which chart was deleted.
- A scheduled pivot's run lists its value columns as the file heads them, so a compared table's value (Target sales) and a value shown against it (Var %) are in its Columns line.
- Clicking the ranked value's heading on a Top 10 pivot (or Sort smallest to largest) puts the same 10 rows in the other order, at once, rather than asking for a Bottom 10 under a chart still titled Top 10; rows sorted by label no longer show a second arrow on the value.
- A scheduled export of a view records the rows it wrote again: its card, Runs list and Query history said 0 rows (the email said 78), and a pack of a view and a pivot was counted short.
- A new pivot sheet shows its data sheet's row count and read time, rather than "Counting…" that never finished and "Not queried yet"; a pivot that queries Snowflake updates the refresh time, data freshness and query ID.
- The status bar's sum, average, minimum and maximum of a calculated column are rounded as its cells are (*Sum 2.33*, not *2.333308*).
- File › Pin every table to now on demo data says demo data has no history to pin, instead of asking to choose a table that is already open.
- At a large zoom the table's name and the dataset figures are cut short rather than printed over the buttons and each other, and sheet tabs keep their names on one line (the tabs scroll when there are more than fit).
- A pivot's change over a partial period (October to the 27th against all of September), or against one (November after a partial October), is shown muted and not marked favourable or unfavourable, and its tooltip says it is not a like-for-like comparison.
- A pivot whose Top N or value filter leaves nothing out no longer draws an "Other (0 items)" row, on screen, in charts or in files.
- Copying pivot cells keeps the Grand total and Other labels, which pasted as blank cells.
- The daily credit alert's help follows the figures as they are typed ("…reaches 2.50 credits", "…stop for the day once the estimate reaches 4.00 credits"), rather than describing the ones last saved.
- The Columns panel shows a column's kinds in full, wrapping onto a second line, so "built from a restricted column" is no longer cut to "BUILT FRO…".
- A file's Provenance counts the restricted columns it leaves out, and a pivot's *Source columns* include the columns its filters read (Region for a West-only pivot).
- Saving a calculated column that reads a restricted column asks first: the first Save says which restricted column it shows values from and becomes **Save anyway**; editing the formula asks again.
- Screen readers hear "+ Add value" add its value ("Sum of Net sales2 added to values"), and the pivot's status lines name keys as well as the mouse: "choose Update", "double-click a value, or press Enter on it".
- The toolbar keeps one line when the refresh status grows ("Refresh failed: …", "· 12 queries an hour", a query's progress), so the grid no longer moves; a long status is cut short, whole in its tooltip.
- Making a pivot from a data sheet no longer reads its rows again in Snowflake before any field is chosen: the new pivot sheet takes the data sheet's columns, and its panel opens at once.
- Ctrl+End under a search or filters whose matching rows are not counted yet counts them and goes to the last one, instead of stopping at the last loaded row.
- Agreeing to total or describe a selected column under a search or filters no longer agrees to read the whole table: a larger read, such as the whole table once the search is cleared, asks again (Don't ask again still covers every read).
- Sorting a pivot cut off at its limit A to Z or Z to A says that only the rows shown were sorted, and offers the largest rows where it can, instead of leaving a run of labels out without a word.
- Screen readers: the status bar and formatting status are not read again when their words have not changed; the scheduled-exports status names its folder, not the whole path, and no longer replaces a run's progress; the pivot's "Bring in values from another table" hint is no longer announced on every change; command-palette options and the table picker's columns are read with pauses between their name, group or type, and example.
- A pivot's share (% of grand, row or column total) keeps, in an Excel file and its email, the decimals the pivot showed it with: one store's 0.012% is no longer 0.0%.
- The line under a calculated column's formula refuses a `TEXT` format that Save would refuse, instead of calling the formula valid.
- A scheduled run is listed with its data rows, as its email counts them, not with the pivot's total lines too (*Written, 86 rows*, not 87).
- The columns count under the grid counts a restricted column as restricted, not as hidden (*2 hidden · 1 restricted*).
- A pivot cut off at the cell limit says so in the footer (*cut off at 500 groups, more not shown*) instead of repeating its count.
- A pivot value's rule for balances is labelled **Over dates** (Add up every date, Last date, …), which reads plainly on a pivot without a date field too.
- **Send test email** tests the email settings as typed without saving them; before, it saved them first, so Close no longer left them as they were.
- With a column frozen, End, → or Go to onto the last column keeps it in view: the grid no longer rounds back to a column's start at its right end, which scrolled the last column out again.
- An Excel file's chart along dates (51 weeks, say) plots the latest 50 rows instead of the first 50, so the latest week is on it; and its right-hand percentage axis shows the decimals small changes need (0.3%, not 0% at every tick).
- Escape on a dropdown in the Pivot panel (or a docked panel) closes the dropdown, not the panel.
- Escape closes an open File menu wherever focus is.
- A click into the name box selects the reference, so a typed jump replaces it instead of being inserted into it (which could make a stray named range).
- The schedule delete question puts Keep before Delete schedule, so Tab from Keep reaches Delete, not the form below.
- Restricting a column names, in its dialog, the scheduled exports that still send it, and takes it out of them unless you untick the box; before, a toast offered this after the fact and was easy to miss, so the next run still sent the column.
- Clicking a pivot column's heading (*Sep 2026*) sorts the rows by that column, largest first, then smallest first, then not at all, as the total's heading does; before, it did nothing.
- An empty pivot says why above its total line: *No rows match the filter: Business date Last week (Dec 14 – Dec 20, 2026). The latest data is Oct 27, 2026.*
- After Update on a pivot sorted by a value whose row fields changed, the panel no longer says *Changes not applied yet* or offers **Discard changes**.
- Zoomed to 200% in the browser, or in a window under 920 pixels wide, the page no longer scrolls sideways: the top bar's buttons, the figures and the footer's zoom and paging wrap to stay in view.
- An Excel file and a schedule's email name weeks and the Other row as the pivot does: *Week of Oct 19, 2026* (still a date in the file) and *Other (9,290 items)*.
- **Recount** on the matching-rows card asks Snowflake again instead of answering from a recent count, and keeps the new count.
- A pivot no longer marks a change in, or from, a partial period favourable or unfavourable: a partial October against last October reads *+577.3%* without **F** and its colour, as the exported file already did.
- A scheduled file's Provenance sheet says the sheet's cell notes are not in it, as a download's does, and every file's says how many typed values it leaves out (*Typed values not in the file*).
- With frozen columns, the grid scrolls sideways a whole column at a time, so the column beside the frozen ones never shows a slice (*ess date*, *entral*), including when it scrolls to a new calculated column by itself.
- A pivot's value filter on a value shown as a percentage reads as typed in its summary (*less than -2%*, not *less than -0.02*), and its words match the Value filter list (*at least 100*).
- The new-sheet column picker names a column restricted on another sheet (*7 of 7 selected · Net sales is restricted on another sheet, so not offered*), so it does not seem to be missing.
- An exported pivot's Provenance sheet says when a value is a share of a total (*Pay mix: sum of Share of dept as % of row total*), so a reader knows the numbers are row percentages.
- On a chart with a footnote (partial periods) and a horizontal axis title, the names under the axis sit just below it instead of under the title, and a short chart leaves out every other value label (keeping zero) so they no longer run together.
- A scheduled email of a one-field pivot without periods (a sheet of restaurants and their share of revenue) names its highest and lowest rows with all their values, not only the grand total of the first value.
- *Latest data … days ago* counts calendar days, so it no longer moves on a day an hour before midnight after a clock change.
- Screen readers: the **Chart** button says whether its panel is open; **Top 10** names its field (*Top 10 Region*); a formula suggestion is read as *SUM: Adds numbers…*; **Commands** gives its shortcut; the delete-worksheet dialog reads what will be removed; and Columns, Filter, Pivot and Chart are named without their symbols.
- In the Pivot panel's field list, a pressed **Row** or **Column** button takes the field away when pressed again, and keeps one name (*Region in rows*) whether pressed or not. **Enter** or **Space** on **File** opens the menu on its first item, as **Views** does.
- Typing a formula, a bracket, comma or operator no longer lists SUM, AVERAGE, MIN and MAX above the help of the function being typed (*=LOOKUP(*); functions are listed once a letter is typed, and at a bare **=**.
- A scheduled pivot's email counts its total lines apart (*Written: 86 rows and a total line*), so the number matches the rows the pivot shows.
- In a pivot, **Home** and **End** go to the first and last cell of the row, and **Ctrl+Home** and **Ctrl+End** to the pivot's first and last cell (with **Shift** to select), instead of leaving the selection where it was.
- The **No rows match** card goes while a new search or filter is read, instead of naming the previous search until the new rows arrive.
- The **Commands** button shows a keyboard (⌨), not a magnifier, so it is not taken for the row search beside it.
- Help and the user guide say that **Data freshness** names where the data ends once a pivot by a date has read the dates, as it does.
- A new pivot sheet no longer copies the data sheet's sort: the rows it reads for its columns are the first rows as stored, so creating it does not sort the whole table in Snowflake. The pivot orders its own rows.
- **Ctrl+End** before the rows are counted offers **Count rows** (or **Count matching rows** under a search or filters) beside its hint, so the next **Ctrl+End** reaches the last row.
- **% difference from the same period last year** on monthly dates grouped by day compares 1 Oct 2026 with 1 Oct 2025, instead of showing – everywhere. A time comparison with no grouped date field last in Rows or Columns says so under **Show values as**.
- An Excel file's Provenance describes a week-over-week value as *% difference from the row before*, and its F/U as against the period before, instead of as the value itself; the **Pivot values** line says *(headed Revenue)* for a value's heading.
- **Esc** in an empty **Search rows** box goes back to the grid (with text in it, the first **Esc** clears it).
- In the formula bar, one **Esc** closes the function help and leaves the edit; it takes two only when a list of suggestions is open.
- Removing the last field from a pivot zone moves the keyboard to that field's **Row** or **Column** button in the field list, to put it back, instead of an unnamed empty box. Removing a pivot filter moves it to the next filter, or to **Add filter**.
- **Run now** keeps the keyboard on its button while the file is written (*Running now*), instead of sending it to the row's **Email…** button.
- A pivot value saved without a function no longer stops the pivot settings from drawing; it is shown as *Value of …* to be fixed or removed.
- The chart settings' *Categories* and *Series* boxes swap when **Switch rows/columns** is ticked, so they name what the chart draws along its axis.
- A scheduled export that skipped its email because the file had no rows, as the schedule asks, is no longer shown as a problem.
- After **Schedule**, the name box offers a new name (*Pivot (2)*), so a second schedule is not saved under the first one's name.
- An Excel file's chart keeps **Plot them on a secondary axis**: values drawn as lines (a WoW % over revenue) are measured on a second axis at the right, in percent, instead of lying flat at $0 on the money axis. Provenance says so.
- Restricting a column that a saved scheduled export still sends now says so, with **Take it out**, which removes it and the columns built from it from those schedules' views. A schedule's pivot that uses it is named. Before, the next run still wrote the column.
- After a whole-column total over a search or filters, the Matching rows tile shows the count it found (*from a whole-column total*) instead of *Not counted*.
- The File and Views menus open above the Pivot panel and the other side panels, instead of half under them.
- A pivot by week names its latest whole week once: *latest whole week of Oct 19, 2026*, not *week week of*.
- A screen reader no longer hears the query timer every second: only the status label (*Building pivot table in Snowflake…*) is a live region; the seconds and Cancel are left out of it.
- A selected cell with a conditional fill keeps its fill under a blue tint, so its text stays readable in the dark theme (it was dark red on navy).
- *Remove pivot* and the other pivot bar buttons meet text contrast in the dark theme.
- Deleting a scheduled export: the question is read with the focused Keep or Delete schedule button.
- Typing a calculated column's formula that reads a restricted column, directly or through another calculated column, now warns under the formula before you save, instead of saying only that it is valid.
- `NTILE(4, [Pay])`, the number of groups first, is read as `NTILE([Pay], 4)` instead of failing on save.
- An Excel file's chart now follows **Switch rows/columns**: a pivot of Region by month emails a line for each region across the months, as on screen, and the file's Provenance sheet says the chart is switched.
- The schedule form and the email no longer say a pivot's chart is on a sheet of its own: it is drawn beside the pivot.
- The Pivot panel no longer says *Changes not applied yet* (with Discard changes) after a successful Update.
- A new chart of a pivot with dates across its columns (Region by Month) draws the dates along the axis, rows and columns switched, so every month shows. Before, it showed only the latest 8 as series. An older chart that still cuts them says to switch rows and columns.
- With automatic updates off (a very large table), a pivot sheet no longer rebuilds by itself after a search or filter change on its data sheet. It says the rows changed and waits for **Update**.
- A chart's horizontal axis title no longer overlaps its footnote (partial periods, rows not shown) on the small card.
- A cell note's mark is in the cell's upper-right corner, as in other spreadsheets. Formula and typed-value marks moved to the lower-left.
- A date row field (Month, Week) no longer offers *+ Top 10*, which would cut a trend. The Row ranking section still ranks dates.
- A schedule's line says it is running while Run now works, instead of "not run yet".
- The mouse wheel at the bottom (or top) of the loaded rows loads the next (or previous) page. Before, after a jump near the end of a table, the wheel did nothing until a key was pressed.
- The auto-refresh estimate counts what the warehouse is billed for:
  - an interval shorter than its auto-suspend keeps it running all hour (about 1 credit an hour on an X-Small);
  - a longer interval pays at least a minute, plus the idle time, each time it wakes.
- Query history counts a pivot's cells as the footer does (the cells drawn), so the two agree.
- Right-clicking a pivot's row heading offers *Sort A to Z* and *Sort Z to A*, and a total's heading offers sorting by that value, as clicking them does.
- The name box uses the interface font, so G1:G250 no longer reads like 61:6250.
- The Views menu calls a restricted column "restricted", not hidden.
- A calculated column's suggested format:
  - money over a worked-out amount of the same kind is a plain number (a compa-ratio such as `=[Pay] / IF([Grade]="A", 30000, 25000)`);
  - `WITHIN(PERCENTRANK(…))` is a percentage even without the leading =.
- A file's Provenance sheet and a schedule's email name filters as the filter panel does ("Region is one of West", "Net sales is greater than 1"), not by their internal names ("in list").
- A scheduled file written by **Run now** says so in its Provenance sheet (*Run now of scheduled export: …*), apart from the schedule's own runs.
- Query history on *All worksheets* names another sheet's fields by their labels (Sorted by Target sales), not by their table names.
- A pivot by month (or week, quarter, year) whose last period is partial names the latest whole one in its info bar ("latest whole month Sep 2026"). With partial periods left out, the info bar gives the date range once rather than twice.
- The connection form:
  - hints that most companies use single sign-on;
  - says what a private key looks like;
  - names the row-count choices in plain words, saying the source data stays read-only;
  - says that a connection not remembered keeps its password only until Gridline quits.
- The schedule form says plainly that runs happen only while Gridline is running. Saving email settings right after a failed test send says the emails may not arrive.
- Sorting from a column's ⌁ menu closes it, as a header menu does, and returns to the grid; Shift+click, which adds to the sort, keeps it open.
- When nothing matches, the name box and formula bar are cleared rather than showing the last result's range and value.
- The filter popover fits the window: a long value list scrolls inside it, so Apply and *Clear all filters* stay in view.
- Accessibility:
  - a conditionally formatted cell tells a screen reader which rule it matched ("Highlighted: Net sales greater than 1000");
  - a refused formula marks the formula bar invalid until it is typed in again;
  - the grid says that F6 moves on;
  - the sheet-tab Rename and Delete buttons and the header's ⌁ buttons meet the 24px target size.
- An export, and the schedule form, say when the sheet's cell notes are not in the file, and the file's record (Provenance) counts them under *Cell notes not in the file*. Notes stay in the workbook.
- **+ Add value** in the Pivot panel adds the last value's field again (Sum of Net sales2), ready to show as a change or a share, instead of the next number field.
- Accessibility:
  - While the table picker shows, the toolbar, panels and grid behind it are inert, so Tab stays in the picker.
  - In the Columns panel, Alt+↑ and Alt+↓ move a column one place, keeping focus on it and saying its new position.
  - Removing a pivot field or value keeps focus in the panel (the next field, or the empty zone) and says what was removed.
  - Adding a formatting rule, saving a chart, an empty command search and deleting a worksheet (which now names the sheet you are on) are announced.
  - *Freeze first column* on a pivot says its row labels already stay in view, instead of doing nothing.
- The Pivot panel stays open after **Update**, as a field list does, and a sort made on the pivot's headings while it is open is kept by the next Update.
- A field's name in the Pivot panel is no longer cut to a few letters (*Bus…*) by its grouping and buttons: they move below it.
- Choosing **Ratio (sum ÷ sum)** for a value fills in an amount over a count (Net sales divided by Transactions), as revenue per order is, rather than the other way up.
- After a search or filter fails (the credit cap, say), *Matching rows* no longer shows the count of the search before it.
- An email's *Total of all rows* names every week (or day) the total covers, not only those of the rows listed, and a run of weeks ends on the last week's Sunday (2025-11-03 – 2026-10-25), as the pivot shows it.
- A calculated column's live check refuses `RANK([Net sales], [Region])` and `PERCENTRANK` with another column as you type, instead of after the cost question, and offers `WITHIN(RANK([Net sales]), [Region])`, as Snowflake's message now does too.
- The Scheduled exports form names the calculated columns built from a restricted column as the sheet shows them (Pay band), not by their internal IDs, and a pivot's form says which of its fields and values are restricted or built from one.
- In the demo, *Filter by this value* (and *equals*, *does not equal*, a list of values) on a large amount, such as $542,000,000,000, matches its rows; it compared the number's short printed form.
- Typing in a filter's value search while the column's values are still loading no longer leaves it on *Loading values from Snowflake…*: the values on their way are narrowed to what was typed.
- In the dark theme the *Rows available* and *Full source table* labels on the row-count card are readable (about 6:1, from about 2:1), and chart axis labels meet 4.5:1 in both themes.
- Toasts count one cell as *1 cell* (*1 cell copied*), not *1 cells*.
- A pivot by week compared with a monthly table, with partial periods left out, no longer loses the first month's target, and its subtotals and grand total add up its weeks (on screen, in files and in emails), so a total cannot read favourable while every row reads unfavourable.
- Cancelling a pivot's Update puts back the pivot that was showing, as the toast says, instead of leaving an empty sheet.
- A pivot built again because its rows changed (its data sheet's search or filters) says so, as an agreed Update does, rather than running silently.
- An Excel file of a pivot works out a value shown as a difference or % difference from the previous row (week over week) down its rows, as on screen, instead of writing the values again; its email summary and chart read the change too.
- On the demo data, a pivot's Sum of a share column (*[Net sales] / WITHIN(SUM([Net sales]), [Region])*) adds up its tiny shares instead of rounding them to a whole number (0%, 0%, 100% by band, with totals of 100%, 200%, 300%).
- Two pivot values with the same default name are numbered (*Sum of Net sales2*), on screen and in files.
- A second schedule cannot take an existing schedule's name, so Schedule clicked twice makes one.
- An unavailable toolbar button's tooltip keeps its own name above the reason, so each still says what it does.
- *Latest data* in the header stays where the data ends when a pivot leaves out partial periods.
- The *Read the whole table?* question says up front how long Continue lasts (until the tab is closed).
- A restricted column is marked between the headings where it was, as a hidden one is, so the letters' jump is explained; its grey marker opens Columns rather than showing it.
- *Read the whole table?* says in two lines what it reads and what the warehouse costs while it runs; how long it may take and what Continue covers are under *Details*.
- The pivot panel's pinned footer is only the hint and *Update*, so it no longer covers the Columns well when the panel opens; *Clear pivot*, *Update automatically* and *Cell limit* scroll with the panel.
- Undoing or redoing a calculated column, or changing or removing one, keeps the active cell on its row, past the first page too, instead of sending it to row 1.
- Email settings say what each security choice means in plain words, and that most mail servers take STARTTLS on port 587.
- Value settings' *Across dates* reads *When a cell spans several dates*, with *Add up every date (sales, counts)* as its first choice.
- The query under *Query time* is labelled *Query ID*, shortened, with the whole ID in its tooltip for a Snowflake admin.
- The number format box is empty, not *Mixed formats*, when the selection mixes formats; the status line still says so.
- *Scheduled exports* starts a fresh form each time it opens, so a new schedule no longer takes the last one's file type and days with a new name; a pivot on a tab still named *Pivot* suggests its fields (*Region by Business date*).
- A range of cells stays selected after a sort or filter when both corners are still on the first page, as one cell already did.
- No text in the app is smaller than 11 px: about a hundred labels, hints, tags and status lines that were 8 to 10 px are larger, and the toolbar still fits one row at 1400 px.
- A line chart draws the step to or from a partial period (a month the data covers only in part) dashed, with a hollow point, so a short month does not look like a fall.
- The status bar's pivot cell count is the value cells drawn: an Other row counts, and a second value doubles it.
- In the Pivot panel, *Show the rest as Other* is a normal checkbox beside its words, the ranking settings are readable (11 px, not 8 px), and a row field's Top 10 reads *+ Top 10* until it is on. Choosing it opens Row ranking and filter and says what it kept.
- Run now on a scheduled export reads *Running…*, and can't be pressed again, until the run has finished.
- The File menu's *Export edits as CSV* and *Save export record…* keep their places, unavailable with a reason, so the items below them no longer move between sheets.
- A whole-column total in Query history names the columns it added up (*Whole-column total of Net sales*).
- A pivot's file record lists only the calculated columns the pivot reads, directly or through another.
- A column's example in the table picker is written out (*$502,000,000,000.00*), not in scientific notation.
- A table of monthly figures, each dated the first of its month, no longer marks its last month partial: Snowflake reports whether every date is a month start in the same pass as the first and last dates.
- A new calculated column divided by another amount of its kind (pay ÷ midpoint, a difference over a target) is a plain number, not money. Money per order stays money.
- The Formula box's example names the table's own number columns, never a restricted one, and the function help uses generic names (*[Amount]*, *[Quantity]*).
- A scheduled view names a restricted column as restricted, not hidden, and points out a column it writes that is built from one.
- The Snowflake connection form explains each field in a line: where to find the account, that an empty warehouse or role uses your default, and to ask your Snowflake admin. Help › Words used here adds Account and Role, and the background row count option says it needs write access.
- A scheduled export's time names this computer's time zone, and a new schedule's suggested name is one no schedule has (*Pivot (2)*), so reopening the dialog does not suggest a duplicate.
- A new pivot worksheet's status bar reads *No pivot fields yet*, not the row pages of the worksheet shown before. *Saved in this browser* no longer shows on the welcome screen.
- More screen reader fixes:
  - Column headings are named with their letter (*Net sales, column E*), so moving across a row says which column you are in.
  - The pivot's field list is a named group that describes its arrow keys, and adding or removing a field is announced (*Region added to rows*).
  - Drilling into West on a sheet already filtered to West gives the detail sheet one *Region Equals West* filter, not two.
- A pivot stopped with Cancel or Esc is listed in Query history as *Cancelled before it finished*.
- A table that refreshes by itself says so beside its refresh time (*Refreshed 3:54 PM · 12 queries an hour*), not only in a tooltip and a toast.
- The no-rows hint for a search reads *Clear the search box to see the rows again (Ctrl+K goes to it)*: Ctrl+K moves to the box, it does not clear it.
- Screen reader fixes:
  - Going to another sheet says its name and place (*Orders, sheet 2 of 3*) before the rows it shows.
  - Conditional formatting, opened from the toolbar or the command palette, takes the keyboard to its column choice and gives it back when closed.
  - A calculated column's formula error is the formula field's description, the field is marked invalid, and Save goes back to it.
  - A toast's words leave the status line once it fades.
  - Each schedule's buttons name it (*Run now: Monday pack*).
  - Sort chips read their direction in words (*Net sales, descending*).
  - The Chart button says how many charts the sheet has.
  - The read-the-whole-table dialog is described by its text.
- Query history tells a schedule's runs apart: *Run now "Monday pack" by ANA* when someone pressed Run now, *Scheduled export "Monday pack" by ANA* when its time came, with the Snowflake user it runs as and the name of the file each run wrote. A deleted schedule's runs keep the user.
- A calculated column that does arithmetic on a text column (`=[Target sales] / [Region]`) is no longer saved as valid with blank cells: Save stops on *Region is text, and / needs numbers*, with what to use instead. A date column still takes + and - (a date plus 7 days).
- A chart of money shown in Thousands, Millions or Accounting keeps its dollar sign on the axis, labels and tooltips (*$600B*, *$503,214.9M*), as its pivot cells do.
- Selecting pivot cells of different values (sales and sales per order) shows their count and *No sum: the cells hold 2 different values* in the status bar, instead of adding them up.
- A CSV of a pivot with a value shown as % of grand total, of its row or of its column writes each line's share, divided by the totals read first, instead of a blank column; only a pivot with too many totals to read still leaves it out. A scheduled email no longer gives the grand total of a share, which is always 100%.
- A file's Provenance no longer prints the formula of a calculated column built from a restricted column (a pay band's `[NET_SALES]` cut-offs); it names the column with *Formula left out: built from a restricted column*.
- A filter with a comparison (Greater than, Between, Before and the like) no longer reads a list of the column's values from Snowflake when it opens or as you type its bound; Equals and Is one of still suggest values. "1 values" now reads "1 value".
- In Scheduled exports, confirming one schedule's delete no longer cancels another's pending Delete schedule / Keep, and the list refreshing no longer drops addresses being typed under **Email…**. A run emailed to the people its row already names says *emailed*, not their addresses again.
- An Excel file of a pivot sorted by a value, with Subtotals off, lists its groups (regions, say) in the order on screen, ranked by their totals, instead of by name. Ranked by row totals, it also reads the total column it ranks by when that column is not written.
- A sheet that shows a pivot no longer sorts the whole table for the rows hidden under it: they are read in the table's own order, and read again in the sheet's sort when the pivot is removed. Its footer says "Pivot not built" (or "Building the pivot…") rather than the page of rows it is not showing.
- **Matching rows** shows an exact count the app already has, instead of "Not counted": when every matching row is loaded (a one-row order search, say), or when the column profile has counted the same search and filters. Hovering the number says where it came from.
- Demo: a rare search or filter on the large demo table (one restaurant, say) pages through every matching row, as many as its count of matches, instead of stopping after the first window with "This is the last page".
- A restricted column is restricted on every sheet of the same table, not only the sheet it was restricted on: a new sheet of that table no longer offers it, or shows its sample values, and lifting it on one sheet lifts it on all.
- The keyboard no longer drops to the page after deleting a schedule (it goes to the next schedule, or to the new schedule's name when none are left), after removing the email settings (it goes to Mail server), or after closing Scheduled exports opened from the File menu (it goes back to File).
- Search no longer matches a restricted column. Once a column is restricted, the search names the columns it covers (the first text columns, without the restricted ones) instead of leaving it to the table's own search, which may cover every column; this also holds for a sheet saved before, after Reset, and with every column unticked.
- A note, typed value, formula or format on a table whose rows have numeric keys stays with its row after a sort. Before, the row now in that numbered place could take it over, so a note written on one record was drawn, and kept, on another.
- A calculated column's LOOKUP with a second, third or fourth key (a value and its key column for each) is no longer refused as an invalid formula in the browser. A demo error that names Snowflake, such as LOOKUP needing a Snowflake connection, is now shown as written instead of "Snowflake request failed". Just after `=LOOKUP(` or a comma, the formula help shows the arguments of the function being written, not the first suggestion.
- On a pivot sheet the header's Query time counts only the queries that ran, as Query history does, instead of adding the earlier times of parts reused from the cache; its tooltip says how many ran and how many were reused.
- The values a filter offers for a column are read once and reused: opening the menu again, sorting, or typing a longer search within a complete list runs no further warehouse query, and opening the filter no longer asks for the same values twice. Refresh reads them again.
- Updating a pivot on a very large table after the first time says it reads the whole table, as agreed for the tab, instead of running without a word, so each Update tells a screen reader what it does.
- The chart dialog's secondary-axis box sits beside its words instead of above them.
- The page's heading is named after the open table, so a screen reader's
  list of headings says what is open, not only "edit, Table name".
- The Views menu says views keep hidden columns too.
- A calculated cell whose row has a value typed over one of its inputs is
  marked with an amber edge, and its tooltip says it was worked out from
  Snowflake's value, not the typed one.
- A pivot with one value heads its columns by their labels alone
  ("Central", not "Central · Revenue" over every column); the value's name
  stays on the total column and in each heading's tooltip.
- Selecting a whole column makes its first cell the active cell, so the
  formula bar shows row 1's value, not the last loaded row's; a whole row
  starts at its first cell, and Ctrl+Space, Shift+Space and Ctrl+A keep the
  cell that was active.
- The fill handle no longer shows through the Filter and Columns panels,
  the sticky headers or the loading veil.
- A scheduled file's email gives each total in the value's own number
  format, as the file's cell reads: a total shown in millions reads
  "$3,027,305.6M", not "$3,027,305,575,672.00".
- Drilling into a pivot value on a sheet already filtered to it (Region
  West, say) shows "Region Equals West" once on the detail sheet, not twice.
- A pivot always has an active cell when the keyboard is on it: after an
  Update, or on arriving at the grid, the top-left cell is picked, so a screen
  reader hears where it is and the name box is not blank.
- F6 also reaches the header (File, Help, Connect) and the charts under a
  pivot, which before could be reached only by Shift+Tab past every other
  control. The grid's column-header buttons are no longer Tab stops; Ctrl+Space
  and Shift+F10 reach them from the cell, as in a spreadsheet.
- When a button's work leaves the keyboard focus nowhere (a redrawn list, a
  closed dialog), it goes back to the button, and Save in Email settings
  returns to the button that opened it.
- Focused text fields (the formula bar, filter, search and dialog fields)
  show the same clear 2px ring as buttons, not only a faint glow, and a
  focused chart point grows.
- The status bar no longer shows the last worksheet's Sum on a new or
  switched-to sheet before it draws its own selection. Picked pivot values
  shown in different ways (sales beside a ratio) are summed in the active
  cell's format, as a spreadsheet's status bar does.
- A recently run palette command no longer outranks a better match:
  "Columns" finds the Columns panel even right after Unfreeze columns ran.
- A button that can't act now looks it, faded with its reason as the
  tooltip. Copy SQL, for one, looked ready when no SQL had run.
- A few rows of a billion read "<0.1% of table", never "0% of table".
- A pack email says "1 row in all", not "1 rows".
- The calculated column dialog's examples start "e.g." and, like every
  placeholder, are slanted, so they are not taken for filled-in values.
- A scheduled Excel file names its data sheet after the schedule when the
  worksheet tab still has the name the app gave it ("Pivot (2)",
  "Worksheet 3"). A tab you renamed keeps its name in the file.
- A date column refuses text typed over it ("Business date requires a date,
  such as 2026-10-27 or 10/27/2026"). It takes the usual typed forms, such as
  10/27/2026, Oct 27, 2026 or 27 Oct 2026, and keeps them as 2026-10-27.
- Pivot cells copied into a worksheet paste as numbers with the format they
  were shown in, so `=SUM` over them adds up. Before, a value shown in millions
  ($503,214.9M) pasted as text and the sum was 0. Numbers in a blank sheet's
  columns now line up on the right, as typed text stays on the left.
- In the demo, a calculated column with LOOKUP no longer says the demo has
  only one table, since SALES_TARGETS is there too. It says LOOKUP from
  another table runs once you connect to Snowflake, and suggests XLOOKUP
  over a blank sheet's range.
- A pivot with a Top N or value filter heads its grand total **Total of all
  rows** in the grid and the Excel file. The email says it includes the rows
  the filter leaves out. The message used to call it Grand total under a
  list of only the kept rows, so it read as their total.
- The pivot field list is one Tab stop, moved through with the arrow keys,
  so Close to Apply is 26 Tabs instead of 62. Adding a field keeps the focus
  on the button you used. Row and Column are named in full ("Add Region to
  rows") and show whether the field is placed there. Ctrl+Enter applies the
  pivot.
- A sort, filter or search leaves the active cell where it was (E5 stays
  E5), as a spreadsheet does, instead of sending it back to A1. A row past
  the first page goes to the first row of the same column.
- A pivot value shown as a share with automatic decimals shows a small
  share's first digits, such as *0.012%* for one restaurant of 9,300, instead
  of 0.0%. Shares of 0.1% and more keep one decimal, and decimals you choose
  are kept.
- A worksheet's counted matching rows show again when you come back to it
  from another sheet, instead of "Not counted" and a new Snowflake count.
  Refresh still counts afresh.
- Filter tells a screen reader whether its panel is open, as Columns and
  Pivot do, and a column's filter button points to that panel. The Filter,
  Columns and Pivot panels are named regions: *Add filter*, *Columns* and
  *Pivot table*.
- A scheduled pack's email counts rows sheet by sheet, each with the table
  it read ("Worksheet 2: 78 rows from DEMO.PUBLIC.SALES_TARGETS"), instead of
  crediting every row to the first sheet's table. One row reads "1 row" in the
  email and Query history, and a pivot with no whole year says "all years
  (…, so no year is whole) cover part of their period".
- A pivot ratio of money per unit, such as *Net sales per Transactions*,
  shows as money ($14.57) in the grid, its email and its Excel file, rather
  than as a bare 14.596461. Money over money stays a plain number.
- Typing *Columns* in the command palette and pressing Enter opens Columns,
  the toolbar's button of that name, instead of unfreezing columns.
- The demo table sorts as a whole, as the warehouse does: sorting Net sales
  largest first starts at the table's largest sale, not the largest among the
  first rows read. A row search for a restaurant such as *R2029* counts the
  same rows it shows, because only text that can be part of an order ID is
  searched in order IDs.
- Send test email, Save in Email settings, Schedule, and the buttons in the
  scheduled exports list keep the keyboard focus while they work, instead of
  dropping it to the top of the page. Save in Email settings now closes the
  dialog, as a settings dialog does, and the scheduled exports say the
  settings were saved.
- Sorting a pivot by clicking a value's header, or sorting its labels, keeps
  a Top N or value filter such as *Var % less than -2%*. The header clicks
  switch between largest and smallest first instead of clearing the filter,
  so a scheduled exceptions report can no longer quietly send every row.
- Two runs of a schedule in the same minute (its 07:00 run and a Run now)
  each keep their file: the second is named *… 0700 (2).xlsx* instead of
  replacing the first, which left one file for two emails and two runs.
- An Excel file of a view (exported or scheduled, and a view's sheet in a
  pack) heads its columns as the grid does, *Target sales* rather than
  `target_sales`; CSV, JSON Lines and Parquet files keep the table's column
  names for the tools that read them. The Save view dialog says a view keeps
  its hidden columns too.
- The schedule form says what happens to the pivot's chart: "Its bar
  chart, Sum of Net sales by Region, is drawn on a sheet of its own" for an
  Excel file, that it is drawn only in an Excel file for another type, or
  that a scatter, KPI or waterfall chart is not drawn. Opening Scheduled
  exports puts focus on the schedule's Name, not on a schedule's Run now,
  so a stray Enter no longer sends another file. The Connect form's
  password, passphrase and access token fields match its other fields.
- Formula suggestions (in the formula bar and a calculated column's formula)
  reach screen readers: the field is a combobox whose list is a listbox of
  options, the chosen one is its active option as Up and Down move, the
  formula's diagnostic describes the field, and "8 suggestions: Up and Down
  choose, Tab inserts, Escape closes" is said once when the list opens.
- Align left, center and right tell assistive tools which one is on
  (pressed or not), as their highlight shows the eye. A pivot's size reads
  "6 pivot cells" (and "1 pivot cell") on the status bar, in the screen
  reader announcement, under the pivot panel and in Query history, not
  "leaf cells".
- A chart is one stop for Tab, as a chart in a spreadsheet is one object:
  its bars, points or slices are reached with the arrow keys, Home and End,
  each read with its value, and Enter or Space shows a mark's rows as a
  click does. A chart by day was a stop per point; it was also an image to
  screen readers, so the points were silent.
- Screen readers no longer read the toolbar's symbols as part of names
  ("▤ Columns" is "Columns"); the search fields are named for what they
  search, not "⌕"; Refresh and Add worksheet have names; Columns and Pivot
  say whether their panel is open; the current worksheet tab is marked as
  current. The source-picker and pivot search fields show a focus ring, and
  placeholder text keeps text contrast.
- A Top N pivot on the demo data ranks every row, not the first 500
  groups, and no longer says "only the first 500 cells are shown" when it
  shows its ten. A pivot built from separate grouped queries reads up to
  20,000 groups to rank them (Snowflake ranks in its own query, as before).
- Go to's reference field is described by its hint, and marked wrong when
  the reference is, so a screen reader hears why ("Enter a row number,
  cell, or range such as A250000:F250100") on the field; the hint is
  announced as it changes.
- A scheduled pivot's email names the highest row of the latest period as
  well as the lowest (a colleague asking for the best region found only
  the worst), and says when the attached Excel file has a chart sheet.
  Scheduled exports… is in the command palette (schedule, email, send).
- Tabbing through the formula bar without typing no longer writes the
  cell's value back as an edit: Tab goes on to the grid with the active
  cell where it was, Shift+Tab back to the name box, and Enter moves down
  without an edit. Typing and then Tab or Enter still enters the value.
- A donut's centre is the total of the slices it draws, so a donut of a
  top 10 no longer shows the grand total of every row in the middle of ten
  slices; hovering the centre gives both.
- The demo's Sales targets table can be exported and scheduled: its rows
  are written with the view's columns, filters and sort, so a view of it
  with a hidden column can be checked in the file. What the demo still
  cannot do on that table says so starting with a capital.
- A whole-column total or column statistics worked out in Snowflake says
  when values typed over cells of the column are not in it ("Snowflake
  values: 1 typed value on this sheet not included"), so a total is not
  read as including what the grid shows.
- A scheduled file's email says what it was filtered by, in one line
  ("Filtered: Region equals West"), and no longer calls a partial period
  "the latest complete period" when the data holds no whole one (a pivot
  by year over Jan 2025 – Oct 2026): every such period is marked partial,
  in the Excel file too.
- Keyboard focus is no longer dropped on the page when the control that
  had it is redrawn or closed (Explore the demo data, Open worksheet, Apply
  in the filter panel, a pivot field's buttons). It goes to the control's
  replacement, the control of the same name in the same panel, the dialog
  or picker on screen, or the grid, so the next key carries on from there.
- A calculated column Snowflake cannot work out is not added: the sheet
  is put back and reads its rows again, and the column's dialog opens with
  what was typed and why it failed. Before, the column was saved and the
  whole sheet failed to load, with advice to change the sort or filters,
  until Ctrl+Z.
- A saved view keeps its hidden columns and hides them again when chosen.
  Before, a view kept only its sort, filters and search, so a column shown
  since stayed on screen under a view saved without it.
- A date plus or minus a number in a formula moves it by that many days,
  and one date minus another gives the days between them, in calculated
  columns on the demo data and in cell formulas. Before, the formula passed
  its check and every cell was blank; a new column of dates is now a Date
  column.
- A pivot value shown as a % of the grand total, of its row or of its
  column is written as that share in an Excel file and is left out of any
  other file. Before, scheduled and exported files had the underlying
  amounts, so a pivot set up to show pay only as shares sent the pay
  totals, and the email summary printed them.
- A pivot's value filter or Top N on a value shown against another (a Var %
  against a compared target, a share of the total) keeps the rows it should,
  by that value as shown, on screen and in a scheduled Excel file. Before,
  Snowflake ranked the plain sums instead, so every row's actuals went blank
  beside its target. A filter on this table's own value no longer brings
  back a compared table's rows with no actuals, and a percentage threshold
  is typed in percent.
- Snowflake errors a person can act on say what to do instead of "Snowflake
  request failed": a warehouse stopped by its credit quota (and that no more
  is being charged), a query over its time limit, no warehouse chosen, an
  expired sign-in, and a table or warehouse that does not exist or the role
  may not use. Scheduled runs that fail for these reasons say so too.
- A pivot value shown as a difference or % difference from the previous
  column is written that way in a scheduled or exported Excel file, with its
  F or U, and the email's summary reads it. Before, the file had the plain
  values again and the email led with the sales a second time.
- A server with a fixed connection asks for `GRIDLINE_ACCESS_TOKEN` when it is
  set. Before, the token was ignored in that mode, so a server started on
  this computer from a saved connection file answered anyone who could
  reach its port on this computer.
- A typed name keeps a zero-width joiner or non-joiner between two
  letters, as Persian and Indic names and emoji sequences need, and a
  scheduled export's stored file name is cleaned like its name.
- A chart sorted largest first ranks its bars on screen by the charted
  value as shown (an attainment, not the sum it is worked out from), the
  same order its Excel file uses.
- Names typed for a schedule, a pack sheet or a value are one plain line
  when saved: line breaks, control characters and direction overrides
  become spaces and zero-width characters are dropped, so the email's
  subject, the Scheduled exports dialog, the file and Provenance all read
  as typed. The email's lowest region reads by its short "% of …" name.
- A scheduled email's headings are no longer cut at 80 characters; only the
  names from the data within them are ("… (only part of Q4 2025 and Q4
  2026)" reads whole again).
- Names from the warehouse or a workbook (a region, a value, a sheet) are
  one plain line in a scheduled email: line breaks, other control
  characters and direction overrides become spaces, and a long one is cut
  with "…", so a label cannot add lines of its own to a report.
- A chart sorted largest first ranks its bars in an Excel file by each
  row's total, as on screen, not by the total of the columns it draws.
- The email's lowest region carries its F or U against plan, and an
  unnamed share reads by its "% of …" ("% of Sum of Target sales 96.2% U").
- A long status while a pivot builds no longer wraps the toolbar onto two
  lines; its whole text is in its tooltip.
- A line chart of a pivot ranked by a value (Region then Month, smallest
  attainment first) keeps its months in date order, on screen and in an
  Excel file, while the ranking still orders the regions. In the file each
  region's line was drawn against the first region's months.
- A scheduled email's To line is folded, one recipient to a line, so a long
  list stays within the length a mail header line may have; recipients are
  checked again as they are sent.
- After Escape ends a schedule's Email… edit, focus returns to its Email…
  button.
- A scheduled email's headline now covers months (or other periods) down
  the rows too: the latest complete one first when it is the outer row
  field, and the grand total names its run and any partial periods.
- A rise in a difference value reads "+" in a scheduled email, as in the
  pivot ("+$305,575,672.00", "+4.2%").
- In an Excel file's combo chart across periods, the target lines cover the
  same latest periods as the bars, not one period earlier.
- A chart takes the pivot's rows in the order the pivot shows them, so a
  pivot ranked by a shown value (such as attainment) keeps the same regions
  on screen and in the file; Provenance names the regions a file's line
  chart leaves out.
- A scheduled email's To line keeps the display names typed with the
  addresses ("Jo Smith <jo@example.com>").
- Escape on the Save or Cancel button of a schedule's Email… edit ends the
  edit, not the whole Scheduled exports dialog.
- In an Excel file's combo chart across column labels, each bar is named for
  its label and value ("Midwest · Sum of Net sales"), as on screen, not the
  label alone.
- An Excel file's chart draws at most 8 series, as the chart on screen does,
  so both show the same latest months.
- A line chart's **Also plot** values are drawn in its Excel file (a line of
  each for every region of a Region then Month pivot) instead of left out.
- A chart of months a pivot sorts by a value keeps its first, not "the
  latest", which that order has no end for.
- **Email to** separates addresses only by commas, semicolons and new lines,
  so `dm south@example.com` is named as one mistyped address instead of
  sending to south@example.com; addresses are checked as the server checks
  them, angle brackets and quotes included.
- "Not emailed" reads in red in Query history, as on the schedule.
- Provenance says a file chart's bars run in the sheet's row order, not
  largest first as on screen, without seeming to contradict its sort.
- Email addresses that are not addresses are named under **Email to** (and
  on a schedule's **Email…**) when the field is left, all at once, instead of
  one at a time after clicking Schedule.
- A `#BLOCKED!` cell has **Ask again** beside the formula bar, and its tooltip
  says how to agree to the read. The note beside the formula bar now follows
  the cell as answers arrive, so a filled-in cell no longer shows #BUSY!.
- A chart of more periods than it draws (13 months as series) keeps the
  latest, on screen and in an Excel file, instead of the oldest, and says
  "Showing the latest 8 periods".
- Query history names whom a scheduled file was emailed to, or why not. A
  file not emailed is named in red on its schedule, with the mail server it
  tried and where to fix it (Email settings), and in the Run now message.
- A difference of two pivot values in the formula bar keeps only the digits
  they hold (-399297614.6, not -399297614.599976), as the file does.
- At desktop widths the status strip keeps **Details** on its line, shortening
  the compute detail (whole on hover) instead of wrapping.
- Email addresses for scheduled exports must be plain addresses: a quoted
  local part (`"a b"@example.com`) is refused, as it could carry spaces or
  envelope parameters into the message to the mail server. The mail server may
  be `::1`, TLS to a server without it says the encryption failed rather than
  that the server could not be reached, and a line break in the user name is
  named as one.
- **Read the whole table?** opens with Cancel focused: an Enter pressed on
  after typing a formula no longer agrees to read a billion rows.
- Pivot changes closed without Update are named in the bar above the pivot
  ("Changes waiting") and in the Pivot panel's heading, after the message
  about them has gone.
- `#CYCLE!` explains a cell that only reads a circular one ("is in a
  circular reference, or reads a cell that is"), and values typed on a
  blank sheet no longer claim a Snowflake source in their tooltip.
- Demo data sums are exact to the cent, as the warehouse's NUMBER sums are:
  a month's Net sales is 521447326478.9, not 521447326478.8994, so a
  difference shown against a target and the files written from it carry no
  float noise.
- An Excel pivot with several values under each month has two heading rows,
  as the pivot shows them: the month merged across its values, then each
  value's name. Other files keep one joined heading row.
- Closing the Pivot panel before **Update** no longer drops the changes
  silently: they are kept for that worksheet, and a message offers **Update**.
  **Discard changes** in the panel drops them.
- An export record's "Flags" line always names the on-plan band ("no on-plan
  band" when none is set) and says a change that rounds to nothing at the
  decimals shown (100.0%) is left blank.
- A formula showing `#REF!` because the column it reads is hidden says so and
  names the column ("points at Transactions on Worksheet 1 (written F), which
  is hidden"), instead of blaming rows not loaded and suggesting Go to.
- An export record's "Sorted by" names a month as its heading reads ("under
  Dec 2025", not "under 2025-12-01"), and "Value columns" names every column
  by its heading ("Sum of Net sales: as read").
- Formatting a pivot value from the toolbar says which values changed ("Sum of
  Net sales formatted, every cell"), since a value's format covers all its
  cells.
- Undoing a Number format choice names it ("Percentage format undone").
- A formula that names the sheet it is on (`=SUM(Targets!C:C)` in C5 of
  Targets) is read as that sheet's own reference, so a formula inside the range
  it totals shows `#CYCLE!` instead of counting itself and doubling the total.
- Arrowing through the Number format menu is one change: one Ctrl+Z goes back
  to the format before it, not to the step before the last.
- A difference of two large totals in an exported file keeps only the digits
  they hold (-6959210.4, not -6959210.4007).
- Large money amounts in exported files no longer carry float noise: a total
  of $521,447,326,478.90 is written 521447326478.9, not 521447326478.899, and
  Excel cells hold plain decimals instead of exponents (5.21447326478899e+11).
- The row density button shows a row-height icon (⇕) instead of ☰, which
  looked like a menu and was the same icon as Views.
- Sorting a pivot by a value is instant when every row is already here: the
  rows are put in order on screen instead of asking Snowflake again. A Top N, a
  value rule, or rows cut off still ask Snowflake, which must choose the rows.
- A column heading's right-click menu has **Fit column width**, as a
  double-click on its edge does.
- A pivot with its own search and filters no longer also says "Search and
  filters follow Worksheet 1" in its banner.
- A formula reading another worksheet's columns keeps to them: hiding Order
  ID there turns `=SUM('Worksheet 1'!E:E)` into `D:D`, still Net sales, instead
  of silently totalling Transactions, and a column no longer shown there gives
  `#REF!`. Moving this sheet's columns no longer rewrites another sheet's
  letters.
- An export record names its pivot values in its Value columns line ("sum of
  Net sales as % of sum of Target sales from SALES_TARGETS", not "value 1 as %
  of value 2") and a compared table's fields as the grid does ("Month
  (month)", not "month@month"). It gains a Sorted by line and, in Excel, a
  Flags line saying what F and U mean.
- A scheduled pack's Provenance times each sheet from its first query, so its
  credit estimate no longer reads "for 0.0 s".
- A deleted schedule's runs stay in Query history, marked "(deleted)".
- Query history's "Count of all rows" is no longer named with the worksheet's
  filters, since it counts the whole table.
- The Scheduled exports form describes an Excel pivot as laid out as shown.
- Ctrl+Z and Ctrl+Y undo and redo a pivot value's format, name, Show values
  as or On plan band changed in its settings, as from the toolbar. Opened from
  the grid (right-click › Number format…), the settings go back to the grid
  when done.
- A formula on a pivot value in Millions or Thousands keeps that format
  instead of a raw number, and `=SUM(A1:A9)` takes A1's format. Money divided
  by money shows as a percentage (92.5%, not $0.92).
- Entering a formula with parentheses still open closes them, and Enter after
  `=SUM(Targets!C:C` no longer turns the reference into a function name.
- A pivot variance within its on-plan band keeps its sign: a shortfall reads
  -$6,959,210.40, unmarked, not $6,959,210.40 as if it were a beat.
- A pivot worksheet shows the toolbar's Number format menu and decimal
  buttons again, so several selected values can be formatted at once.
- The worksheet toolbar fits on one line at 1400 pixels: "Refreshed …" takes
  only the width its time needs.
- A pivot's Excel file has the pivot's F and U: each value shown against
  another (attainment, a variance to target) is followed by an "F/U" column
  marked by the value's direction and on-plan band. As on screen, there is no
  mark on target, in a partial period, or on a total that includes one.
- A pivot's Excel file marks the partial periods it keeps, as the pivot does:
  "Oct 2025 (partial)" down the side (still a date) or in a heading, and a
  Provenance line saying which periods are partial. Before this, a partial
  month's 13.2% attainment read like a real miss.
- Exports' Provenance sheet (and Parquet metadata, and the export record) names
  the warehouse and its size and estimates the credits, and scheduled exports
  in Query history have an estimate too. Both read "at most", since the time
  includes writing the file.
- On a pivot, the toolbar's number format menu and decimal buttons work: they
  format every value under the selection at once (Net sales and Target sales
  in Millions together), with no new query, and Ctrl+Z and Ctrl+Y undo and
  redo on a pivot worksheet. Before this, the toolbar was off on a pivot, so
  each value was formatted one at a time in its own value settings.
- Query history's "Count of all rows" says where the count came from: the
  counting query's time and ID, an earlier count of the session, the table's
  metadata, or a background count and when it finished. Before this, the
  entry had no query ID and an estimate of credits that were not spent.
- Unique rows, with the table's key shown (Order ID in the demo), says at once
  that every row is already unique and offers **Hide Order ID**, instead of
  asking to read 1.2 billion rows to find that out.
- In a narrower window the status strip under the title wraps onto a second
  line instead of cutting its notes short ("Full source tab…"), and the
  toolbar's "Refreshed 11:00 AM" is no longer cut off below 1480 px.
- The Pivot panel's Rows and Columns headings have a space before their hint
  ("Rows  Up to four").
- A pivot value's open note past its due date has the red corner a sheet cell's
  has.
- Selecting an indented pivot row label, or a pinned column's cell, draws the
  selection on that cell instead of shifted over the next one.
- Messages at the bottom of the screen stay long enough to read (4 to 10
  seconds, by length), and while the pointer rests on them.
- A pivot export's Provenance names every value it reads, numbered as its Value
  columns line counts them, including the compared table's, instead of only
  the first table's. The record shown when an export starts names fields as
  the file does (Net sales, not net_sales).
- The On plan within (±%) band is shared by every pivot value compared with the
  same value, so a region no longer reads on plan in its Var % and
  unfavourable in its Attainment.
- `=B2-C2` on a report sheet, over GETPIVOTDATA cells shown as currency, shows
  currency too (−$10,546,685,972.90) instead of a raw number with float noise.
- A pivot value whose field is changed in its settings takes the new field's
  summary (Labor % on Average, then Net sales, is a Sum), unless another
  summary was chosen for the old field.
- A pivot compared with a targets table, and filtered by a field that table
  lacks (Status = Watch), keeps the targets to the regions it shows, so its
  grand-total attainment is right, instead of adding every other region's
  target.
- An Excel export's data sheet, and every sheet of a scheduled pack, is named
  as its worksheet tab is, instead of Export or the pivot's fields.
- `=SUM(Targets!C:C)`, and AVERAGE, MIN, MAX and COUNT of another table
  worksheet's whole column, total that table where it lives instead of showing
  #REF!.
- SUMIFS and the other conditional totals over the demo's Sales targets table
  give its totals instead of #VALUE!.
- A formula typed in again asks once more about reading another worksheet's
  large table, after the question was declined, instead of keeping #BLOCKED!.
- An Excel pivot export, and a pivot's sheet in a scheduled pack, keeps the
  rows in the order the pivot shows them: by the value it is sorted by (under
  the column sorted from, or in total) or by its labels Z to A.
- A pivot sorted by a column's value puts its sort mark on that column's
  heading, not on the Total.
- A scheduled Parquet export is written: it failed with "the export stopped
  part way" because the file was closed twice. A failed scheduled run now
  points to File › Download support bundle for the details.
- A formula totalling another worksheet's money or percent column, such as
  `=SUMIFS('Worksheet 1'!E:E, …)`, shows as money or a percentage.
- A pivot sorted by a value shown as a share names it as shown in its banner
  ("largest Dec 2025 · Sum of Net sales (% of Sum of Target sales)").
- A pivot worksheet no longer shows the data sheet's sort chip.
- A calculated column's heading, with its fx and filter, stays on one line.
- Changing a pivot value's Show values as or Compared with shows at once, with
  no Update or new query, as a number format does.
- A scheduled export cut short says how many rows it wrote ("cut short at
  the row limit (5,000 rows)"), not a limit the run never reached.
- Sorting a pivot from a value under a column (Dec 2025) puts the rows in
  order of that column's values, and the banner names the column.
- An overdue note's corner marker is red.
- A note's row label starts with the note's own cell when it names the row
  (Restaurant R1149), so notes on different cells of one row are told apart.
- A long column heading no longer wraps onto a second line: it ends in "…"
  and its sort arrow always shows.
- In the one-line status strip, the warehouse size and credits detail shortens
  first, so "Full source table" and "Demo data" stay whole on narrower screens.
- A new pivot with no fields no longer shows the data sheet's first cell in
  the formula bar and name box.
- Unique rows on columns that never repeat says there are no duplicates, and
  the Rows column is wide enough for its heading and sort arrow.
- An export's record (the Provenance sheet, Parquet metadata and saved note)
  names fields as the grid does, such as "Business date (month)", rather than
  by their column keys.
- A pivot value's "Compared with" list no longer offers a value with the same
  summary as the one being edited (which read 100% everywhere), as the value
  is changed in the dialog.
- A scheduled pack's sheets are named after their worksheet tabs, and adding
  a sheet whose name the pack already has says so.
- After renaming a sheet with Enter or Escape, or removing a pivot, the grid
  has the keyboard again, so arrows and Ctrl+Z work at once.
- Exported money is written without float noise (at most four decimals), and
  a pivot's difference of money is written as money.
- Sorting a pivot by a value shown as a percentage or difference (such as
  attainment) now orders the outer groups (regions) by their subtotals too,
  not only the rows inside each group.
- Pivot values in Thousands or Millions keep the dollar sign on money, on
  screen and in Excel files; a share that reads exactly 100.0% is no longer
  marked U; a percentage field becomes an Average rather than a Sum; and a new
  pivot no longer starts compared with the last pivot's other table.
- Money and percentage columns are written as numbers in Excel, JSON Lines
  and Parquet exports, so an exported revenue column can be added up. They
  were written as text.
- Colour rules on a new pivot's values are kept after the workbook is saved
  and opened again. A value left at its default settings is now the same
  value before and after a reload.
- The status bar and Copy keep worked-out numbers to 15 significant digits,
  as their cells show them: `=0.1+0.2` copies as 0.3, and a sum reads
  50,321,491,482.3701 rather than 50,321,491,482.370056.
- A chart legend shows longer value names whole, such as "Sum of Net sales
  (Moving average)", and names each entry when you point at it. The chart
  builder's note gives the real limits: 400 points on a line, 100 categories
  on a bar or stacked bar, and 30 on other charts.
- Conditional formatting… on a pivot value starts its new rule on that value,
  not the first one, and a new calculated column is made wide enough for its
  heading.
- Enter after searching an Is one of list keeps the values it lists when none
  is ticked; the Pivot button is no longer lit on a worksheet of rows; + Add
  calculated column no longer covers the last column (and the command palette
  offers it); a pivot worksheet made from a pivot worksheet is no longer titled
  "pivot pivot"; the pivot panel's Row ranking and filter heading matches the
  others.
- The toolbar no longer moves under the pointer: Matching rows no longer wraps
  the line of figures above it, a saved view's name no longer widens the Views
  button, the refresh time turning into a loading message no longer wraps the
  toolbar, and a chart dialog that is not docked stays at the top as its
  options change.
- A line chart of two row fields with several values draws a line per region
  and value along the inner field, instead of one long axis of every region
  and week. A target far from every value is not drawn (a note says so)
  rather than squashing the lines, and values cut off by a Minimum or Maximum
  set by hand are counted under the chart.
- A date's grouping in the Pivot panel's field list and on its Rows or
  Columns chip no longer disagree: changing either changes both, so a pivot
  chosen by month is not built by day.
- Unique rows with Order ID shown, in the demo, shows each row once with a
  Rows count of 1, as Snowflake does, instead of asking to read the table and
  then refusing; a refusal gives one message, without Try again.
- Double-clicking a column's edge fits the column again; the header was
  drawn again between the two clicks, so the double-click was lost.
- Asking again right after a Cancel (the pivot question on a very large
  table, Export all rows, Save changes?) no longer takes the Cancel as the
  new answer, and a note saved right before the next one is opened no longer
  stops that one from saving.
- Numbers worked out for an export (averages, shares) are written to 15
  significant digits, so 0.1 + 0.2 reads 0.3.

- A calculated column that looks up whole columns of a blank sheet
  (`Quotas!A:A`, `Quotas!B:B`) no longer fails when one column has a total
  below the others.
- Sorting a pivot by a value shown as a difference or a percentage orders the
  rows inside each group by what is shown.
- Rows available on a pivot sheet no longer keeps a blank sheet's 1,000 after
  switching from it.
- Continue on the question before a pivot of a very large table always builds
  the pivot; it could do nothing when the panel had been opened again meanwhile.

- A formula naming a quoted sheet with brackets, such as `='Pivot (2)'!B2`, is
  no longer refused as an unknown function, and words inside quoted text are
  not read as functions.
- Chart axis labels close together no longer repeat ("3M 3M 3M"); they take
  the decimals they need.
- The formula bar stays on a pivot sheet, read-only, showing the active cell's
  full value, and the name box names the pivot cell (B2 for the first value).
- Whole-column totals on demo data carry a query ID, so Query history offers
  Copy query ID for them as for every other question.
- A chart legend keeps to two lines across the card, with "+N more" for the
  rest, instead of taking up to half the chart's height. Pies and scatter
  charts sit below their legend.
- On a new pivot, the first value added by dragging to Values or with **+ Add
  value** replaces the starting Count of rows, as ticking a number already did.
- A new pivot worksheet with no fields yet no longer shows the table's rows
  after the window is resized; it keeps asking for fields.
- A new pivot worksheet's "Choose fields" prompt wraps beside the Pivot panel in a
  narrow window, instead of running under it with its button out of view.
- Chart data labels use the value's cell format and the same decimals across
  a series: 118.0% beside 134.1%, not 118% beside 134.1%.
- Adding a calculated column no longer resets **Matching rows** to Not counted
  when no filter, search or Unique rows reads it.
- A pivot moving average or running total past the cell limit shows "—" with
  the reason, instead of $0.00 from periods that were not read.
- With the periods down the rows and fields across, the Total column shows its
  moving average or running total instead of "—".
- The question before a large read states the matching rows when a filter or
  search is on ("works over the 17.5 million rows that match… found by
  reading up to 1.2 billion rows"), instead of quoting only the table's size.
  A pivot on a large table says how many rows Update reads.
- A blank sheet's column headings show their letter once, instead of "A A".
- The grid draws enough rows and columns to fill itself when it grows, so a
  new blank sheet no longer shows only its first nine rows until reloaded.
- A blank sheet's heading is its worksheet's name, instead of "Blank sheet"
  beside a tab called Worksheet 2; renaming the heading renames the tab.
- Opening the Pivot panel clears its field search, so the previous search no
  longer hides fields.
- A pivot change too small to show at its precision reads as no change, such as
  `0.0%`, instead of `-0.0% U`.
- A new calculated column takes Currency or Percentage from the first column
  its formula names, as a spreadsheet formula does: `[Net sales]/[Transactions]`
  starts as Currency instead of Number. Counts, tests and text keep their own.
- A chart keeps its Also plot values when the pivot changes. A sum shown as a
  moving average or against last year was matched to the plain sum and dropped
  when a row field was added, leaving the chart with one value per region.
- A new blank sheet takes the keyboard on A1, so typing starts at once instead
  of going nowhere until a cell is clicked.
- Enter after typing across a row with Tab goes to the next row under the cell
  where the Tabs began, instead of straight down from the last cell, so typed
  rows no longer step diagonally.
- A colour rule on a pivot value colours only that value. When several values
  summed the same field (as it is, as a % difference, as a moving average), the
  rule's column list could not tell them apart and a rule on one coloured all.
- Whole columns of a blank sheet, such as `Quotas!A:A`, work in formulas and in
  calculated columns (`=XLOOKUP([Region], Quotas!A:A, Quotas!B:B)`), reading
  down to the last row used in them, instead of failing as an invalid formula.
- Typing on a selected cell through an input method (Japanese, Chinese or
  Korean text, or an on-screen keyboard) replaces the cell, as typing on the
  keyboard does, instead of being lost or landing in front of the old value.
- A filter opened from an amount column's heading starts on Greater than, as
  number filters do in other spreadsheets, instead of a long list of amounts
  to tick.
- Agreeing to read a very large table lasts until the browser tab is closed,
  so a reload no longer asks again for every whole-column formula; the
  question says what Continue covers, and an agreed formula that reads the
  whole table again by itself says so instead of spending credits silently.
- **Matching rows** shows a count already made for the same search and filters
  after a reload, or on returning to that filter, from the server's cache and
  without counting again, instead of "—".
- A new Pivot worksheet asks for its fields until the first are chosen, instead
  of showing the table's rows as if they were the pivot.
- Chart axes leave out a phrase every category starts with, such as "Week of",
  so week labels read "Oct 26, 2026" instead of being cut to "Week of Oct 26…".
- **Copy as picture** says it is copying straight away, and explains when the
  browser has not finished after a few seconds, instead of giving no answer.
- A formula over a currency or percent column, such as `=SUM(E:E)` typed in a
  text column, shows its answer in that format (`$36,827,864,511,351.40`)
  instead of a bare number; a count (`=COUNT(E:E)`) stays a plain number, and
  a format set on the cell still wins.
- The formula bar shows the selected pivot cell (a value as its number, a label
  as its text) and can't be typed into while a pivot is shown, instead of
  keeping the last grid cell's value.
- **Chart**, clicked while the pivot is still being built, opens the chart
  settings once the pivot is ready, instead of reopening the pivot settings.
- Query history names a unique-rows view "Unique rows · sorted by Rows", not
  by an internal column name, and a date field by its bucket, such as
  "Business date (month)".
- A chart keeps the values it plots when the pivot's values are reordered or
  added to, instead of drawing whichever value took their place; its Also
  plot values follow too.
- In a percent column a filter amount is a percentage with or without its
  sign: `22` means 22%, as when typing into a percent cell.
- Text in a Number calculated column (an IF that answers "High" or "Low") is
  left-aligned like text.
- Bar and line chart axes tick at round values ($0, $200B, $400B, $600B)
  rather than quarters of the largest value. A line whose values sit far from
  zero no longer starts at zero, so a weekly trend is not drawn flat.
- A pivot with two values starts its chart as bars, not a scatter chart.
- A chart's legend that wraps to several lines no longer covers the top of the
  plot.
- A chart of a Percentage value on automatic decimals shows one decimal, not
  none.
- A new calculated column that returns labels is typed as Text (and
  left-aligned) until you choose a Type, rather than always starting as Number.
- A pivot value on automatic decimals keeps its decimals: an average ticket
  reads $16.84, not $17, and a selection of such cells sums to what they show.
- In the demo data, a calculated number column sorts by number, not as text
  ($45.32 above $9.97).
- Pivot from a Unique rows sheet works: the new pivot worksheet keeps the
  filters but not the sort or filters on the row count.
- "Difference from the previous row" compares rows along the innermost row
  field and leaves outer subtotals blank, rather than comparing one region with
  the next. Its tooltip shows formatted amounts.
- Moving averages and other worked-out pivot values on automatic format show
  two decimals, the same before and after a reload.
- Escape cancels a new worksheet straight after clicking +, and the table search
  has focus.
- Typing on a pivot explains why nothing changed even before a cell is selected.
- Copy as picture says to use Download PNG when the browser refuses a picture
  on the clipboard.
- Each pivot value's × button is named for screen readers by the value it
  removes ("Remove Average of Labor %"), not "Remove value".
- Agreeing to read a very large table for one thing no longer agrees to every
  later read: whole-column formulas, a selected column's statistics and
  totals, colour rules that rank, and Unique rows each ask on their own, unless
  **Don't ask again for this table in this session** is ticked. The question
  names the warehouse and its credits an hour.
- A pivot worksheet no longer shows the table's rows while its pivot builds
  or refreshes. It says it is building, and after a cancel or an error it
  offers **Build it** or **Try again**.
- A worksheet added with + can be cancelled: Cancel or Escape on its table
  picker removes it and goes back to the worksheet you were on.
- Filter chips show amounts as their column does: *Net sales Greater than
  $35,000*, not *35000*.
- A chart of a value shown as a running total, moving average, year to date or
  change from last year plots those figures, not the plain sum, and a value on
  Automatic format is labelled in its column's currency ($3.1T, not 3.1T).
- With months (or other periods) across a pivot's columns, the grand total row
  and subtotal rows show a moving average, running total, year to date or same
  period last year from their own totals; before, they were blank.
- On a wide pivot scrolled right, the heading above the pinned row labels stays
  in place instead of being covered by the headings scrolling under it.
- When a filter or sort change takes the selection back to A1, column A comes
  into view with it.
- A pivot's subtotal rows show their values when the pivot is too big to show
  whole (Restaurant by Business date, say), and averages, medians and distinct
  counts have subtotals: Snowflake works each outer row field's subtotals out.
  Before, they showed "—".
- In the demo data, unique rows can be filtered by a source column (Labor %
  under 22%, say), which picks the rows before they are grouped, and can be
  counted; before, the filter left the grid in an error and the count was
  unavailable. The command palette shows Unique rows as On while it is on.
- A calculated column written with cells by letter, such as `=E2/F2`, reads
  each row's own columns (saved as `=[Net sales]/[Transactions]`); before, the
  check passed and every row showed #REF!.
- Turning a pivot's sort by value off (Default row order) puts the rows back
  in their own order; before, a remembered result kept the sorted order. A sort
  made on some row fields no longer carries over when the row fields change.
- A % change or share in a pivot shows one decimal instead of taking a
  whole-dollar value's none, so a small change no longer reads "-0%".
- Values chips, the chart's value lists and chart titles say how a value is
  shown, as in "Sum of Net sales (Running total)", so two values of one field
  can be told apart. A pie of values shown as a share draws each row's share.
- A whole-column total that finishes after switching to a pivot or another
  worksheet no longer raises an error.
- Selected pivot cells are summed in the status bar in the value's own format
  ("Sum $570,721,243,025"), not as plain decimals.
- A sheet opened from a pivot period is named as the pivot shows it
  ("Central · Nov 2025"), not by the period's first day.
- Copying pivot cells also copies an HTML table, so a paste into a message or
  slides keeps the rows and columns.
- Escape closes the Pivot panel even from its field search, and closes Query
  history and other side panels while the grid has focus.
- Typing, F2, Delete or Backspace on a selected pivot cell says why nothing
  changes, instead of doing nothing.
- The status bar's Sum, Average, Min and Max read like the selected cells: a
  currency column sums as "$22.56" rather than "22.560976", a percent column
  as a percent, and a column in millions in millions.
- Unique rows that cannot be shown leave the grid as it was, with a message
  saying why (such as "Every Order ID is different"), instead of turning it
  into "These rows could not be loaded" with a Try again button that kept
  failing.
- A worked-out number in a text or date column shows at most 15 significant
  digits, as a number column does: `0.3`, not `0.30000000000000004`.
- A whole-column formula such as `=SUMIFS(E:E, B:B, ">=2026-09-01")` on a
  table of more than 100 million rows no longer quietly adds up only the
  loaded rows until a whole-table read has been agreed to elsewhere. It asks
  (**Read the whole table?**) and shows `#BUSY!` meanwhile; declined, it shows
  `#BLOCKED!` and says how to be asked again.
- Pivot charts draw a value as the pivot shows it: a share of a total or a %
  difference is plotted as that percentage, not as the underlying sum. A line
  chart shows up to 100 points, so a year of weeks fits instead of the first
  30. An untitled chart is named after its value and row fields, with the date
  grouping (*by Business date (week)*), not the field's key, and the title box
  no longer suggests "Sales by region".
- The demo data's numbers agree with each other. Pivots, matching-row counts,
  column statistics and filter value lists counted only its first 100,000 rows
  while the header showed 1,248,395,172, so a pivot total, a column summary and
  a SUMIFS on the same rows disagreed. They now all count every row. A filtered
  view also pages and jumps (Ctrl+Down) through every matching row, ending at
  the matching-row count.
- A pivot can show the same field as a value twice, such as Sum of Net sales
  beside the same sum as a % difference from the previous column. Adding it a
  second time was refused, and a pivot that had it failed with "aggregate
  measures must be unique" while the old result stayed on screen.
- A filter on a percentage column reads `30%` as 0.3, as a cell does, instead
  of quietly filtering for 30. Amount filters also take `1,250`, `$1,250.50`
  and `(40)`; chips show percentages as percentages; and a value that isn't a
  number is refused with a note instead of being saved.
- PROPER starts a word only after a space, punctuation or digit, as Snowflake
  does, so a calculated column and its preview agree (`5€off` stays `5€off`).
- IFERROR catches an error from a function inside another function's
  argument, such as `IFERROR(TEXTBEFORE(TEXTAFTER(A1, " "), " "), "")`,
  instead of reporting the formula as malformed.
- Paste from the right-click menu keeps the formulas of a block of several
  rows copied in Gridline, rather than pasting what they showed.
- A whole-column COUNTIF or SUMIF that no row meets gives 0 instead of an
  error.
- Formulas and names keep to their columns when columns are hidden, shown or
  moved: `=SUM(F:F)` becomes `=SUM(E:E)` when a column before it is hidden,
  instead of quietly adding up another column. A formula whose own column is
  hidden shows `#REF!` until the column is shown again.
- On a table without row keys, hiding, showing or moving a column no longer
  loses the cells you typed and formatted.

## 0.113.0 - 2026-12-22

### Added

- COUNTIF, SUMIF and AVERAGEIF in cell formulas, with spreadsheet conditions:
  text (ignoring case, with `*` and `?` wildcards), comparisons such as
  `">1000"` and `"<>Closed"`, `""` for blank and `"<>"` for not blank. Over
  whole columns, as in `=SUMIF(C:C, "West", E:E)`, Snowflake adds up the
  matching rows of the whole table.

## 0.112.0 - 2026-12-22

### Added

- Whole-column references in cell formulas. `=SUM(F:F)`, and AVERAGE, MIN,
  MAX and COUNT of `F:F` or `F:H`, cover every row of the table in the filters
  and search on screen, added up in Snowflake, instead of only the loaded rows.
  The cell shows `#BUSY!` while it works. Copying the formula sideways moves the
  columns.

## 0.111.0 - 2026-12-22

### Changed

- Conditional formatting's top N, bottom N and color scale rules rank the whole
  table, in the filters and search on screen, instead of only the loaded rows.
  Snowflake works out each rule's cutoff, or its lowest and highest value, in
  one query, and the cells are colored against it. A table of more than 100
  million rows asks once before the first whole-table read, as other
  whole-table actions do; agreeing repaints the colors.

## 0.110.0 - 2026-12-21

### Fixed

- A calculated column that gives `""` in one case and a number in another, such
  as `=IF([Net Sales] > 2000, [Net Sales], "")`, failed on Snowflake ("Numeric
  value '' is not recognized") and no rows loaded. A blank result now gives a
  blank cell in IF, IFS, IFERROR and SWITCH.

## 0.109.0 - 2026-12-21

### Changed

- Selecting whole columns totals every row. Count, Sum, Average, Min and Max in
  the status bar now cover the whole column in the filters and search on
  screen, worked out in Snowflake in one quick query, instead of only the loaded
  rows. A table of more than 100 million rows asks once before the first
  whole-table read, as other whole-table actions do; until then the bar still
  covers the loaded rows and says so.

## 0.108.0 - 2026-12-21

### Changed

- Find (Ctrl+F) goes past the loaded rows. Once they hold no further match,
  Enter (or Shift+Enter) asks Snowflake for the next matching row of the whole
  result, in the sort and filters on screen, and goes there, starting again
  from the top or bottom once. One press reads at most 100,000 rows; a longer
  gap says so, and Enter keeps looking. Matching is worked out in Snowflake
  over the columns on screen, ignoring case.

## 0.107.0 - 2026-12-21

### Changed

- Ctrl+Down and Ctrl+Up past the loaded rows now ask Snowflake where the data
  ends in the whole result, with the sort, filters and search, so they stop at
  the same blank a spreadsheet would instead of running to the first or last
  row. A column with no blanks goes to the end from one quick count, without
  waiting for the row count. One press reads at most 100,000 rows of the
  column; a longer run stops there with a note, and pressing again continues.

## 0.106.0 - 2026-12-21

### Fixed

- Releases could go out without some of their macOS downloads, when GitHub had
  no macOS machine free for one of the four macOS jobs. All four are now built
  by one job, and a cancelled macOS job is run again automatically, up to
  three more times, adding the files to the release when it finishes.

## 0.105.0 - 2026-12-21

### Added

- **Query history** opens from the refresh time beside SQL ("Refreshed 7:50
  PM"). It lists this session's views of the table on screen, newest first:
  each sort, filter, search and pivot that ran, when, how long it took, how
  many rows it covered and its Snowflake query ID, with Copy and, for a live
  sign-in, a link to the query in Snowflake. **Return to this** reads an
  earlier view again, and Ctrl+Z puts back the sort, filters and search you
  had. Running the same view again updates its entry. Only the definitions are
  kept, in memory, up to 50 per table; no rows, and nothing is saved with the
  workbook. It is also in the command palette as "Query history".

## 0.104.0 - 2026-12-21

### Fixed

- A pivot filter's value suggestions now come from the rows the pivot covers:
  the worksheet's filters and search, and the pivot's own filters on other
  columns. They used to list every value in the table, with counts to match.
  Status columns get suggestions too.
- The column filter panel's value list follows the worksheet's search as
  well as its filters.

## 0.103.0 - 2026-12-21

### Added

- Ctrl+Space selects the column and Shift+Space the row.
- The column's filter panel (⌁) sorts it, with the directions named for its
  type: A to Z, Smallest to largest, Oldest to newest. Shift+click adds it to
  the sort. The command palette sorts the active cell's column too.

### Changed

- Pressing a column heading selects the column, as in other spreadsheets;
  Shift extends and dragging across headings selects each one passed. It no
  longer sorts: sort from the column's ⌁ panel, its right-click menu or the
  command palette.
- Ctrl with an arrow stops at the edge of the data, as in other spreadsheets:
  the last filled cell before a blank, or the next filled cell. A run that
  reaches the loaded rows goes on to the table's first or last row (the last
  once the rows are counted); rows not loaded are not looked at for blanks.

## 0.102.0 - 2026-12-21

### Added

- Screen readers read the grid as a spreadsheet grid. Rows are numbered from
  the start of the table rather than the loaded page, the grid's size is the
  exact row count once it is counted (and "unknown" until then), column
  headings say their name and sort, row numbers and pivot labels head their
  rows, and the active cell is announced as it moves, even while rows are
  replaced during scrolling.
- A polite announcement when rows finish loading, a sort or filter takes
  effect, a jump lands ("Now at C1000000"), a formula is worked out
  ("F3 is 5") or a pivot is ready.

### Fixed

- A cell scrolled into view by the keyboard is never hidden under the column
  headings or frozen columns.

## 0.101.0 - 2026-12-21

### Changed

- Padding, margins and gaps follow one spacing scale on a 4 px base, so the
  interface keeps one rhythm. Most spacing moved by a pixel or two, and none
  grew: in-between values went to the smaller step. A test keeps new spacing
  on the scale.

### Fixed

- A pivot's footer again shows its leaf cells, not the detail rows' page,
  after the grid is resized.
- Keyboard focus on a chart's buttons survives the chart being redrawn, as
  when settings beside the grid close.

## 0.100.0 - 2026-12-21

### Added

- **A scrollbar for the whole table.** Its thumb shows where you are in all the
  rows, by the exact count or, until it arrives, the estimate. Drag it to any
  row: a label gives the row, and the rows are read once when you let go.
  Clicking the track goes there, and Escape abandons a drag. A filtered view
  uses it once its matching rows are counted.
- **Ctrl+End goes to the last row of the table**, not just the last loaded row,
  once the rows are counted.
- **Settings beside the grid.** The pivot panel and the settings for charts,
  calculated columns, pivot values and row comparison now sit to the right of
  the grid instead of covering it, and "As of" opens under its button. The grid
  can still be scrolled and selected. Escape closes them and focus goes back.
- **See changes as you make them.** Chart settings preview the chart before it
  is saved, and pivot value settings update the pivot while they are open when
  automatic updates are on.
- **Calculated-column references in colour**, matched on the columns they use.

### Fixed

- Jumping to a far row no longer stops the table's row count from arriving, and
  a jump replaced by another no longer hides the newer one's progress.
- The footer's row range no longer starts two rows above the top row.
- Settings for one worksheet no longer stay open after switching to another.
- The data rows no longer flash over a pivot that is being worked out again.

## 0.99.0 - 2026-12-21

### Added

- **Compact or tabular pivots.** Row fields share one indented column, or take
  a column each with the labels repeated on every row, for copying. Subtotals
  sit at the top or the bottom of each group. Layout changes apply at once,
  without another query.
- **A menu on every pivot field.** Add or move a field to Rows, Columns, Values
  or Filters, move it up or down, or remove it, with the keyboard or the mouse.
- **Charts as tables.** A button on each chart shows its numbers as a table.
- **Charts start as the kind that suits the pivot.** A date gives a line, a
  category gives bars with the largest first, and two values give a scatter. A
  new Order setting chooses between largest first and the pivot's order.

### Changed

- Pivot totals are marked by weight and a rule, and ordinary pivot rows are no
  longer bold.
- Chart colours are chosen separately for the light and dark themes, in an
  order that stays distinct for colour-blind readers. A chart now draws at most
  8 series instead of 12, so no colour is used twice.

### Fixed

- A chart keeps showing the same value when the pivot's values are reordered or
  one before it is removed.

## 0.98.0 - 2026-12-21

### Added

- **Formula references in colour.** While a formula is typed in the formula
  bar, each reference takes its own colour, and the column headings and loaded
  cells it points at carry the same colour.
- **Error cells are marked and explained.** Error cells have a red corner;
  selecting one explains the error in the formula bar. #NUM!, #LOOKUP! and
  #FORMULA! now have explanations too.
- **Did you mean.** A mistyped function or column name suggests the nearest
  valid one, and a refused formula stays in the formula bar, with the caret
  where the problem starts, instead of being thrown away.

## 0.97.0 - 2026-12-21

### Added

- **Command palette.** Ctrl+Shift+P (⌘⇧P on a Mac) or the new ⌕ button opens
  a search over 51 commands, from the File menu, the toolbar, the column and
  worksheet controls, and actions such as Go to and Find. It matches names,
  synonyms ("summarise" finds the pivot) and letters in order ("frz"), lists
  recent commands first, shows each shortcut, greys out unavailable commands
  with their reason, and returns focus when it closes. Toolbar and File menu
  tooltips now show their shortcuts.

## 0.96.0 - 2026-12-21

### Changed

- **Three row densities.** The row density button now steps through Standard
  (28 px rows, 12 px text, the new default), Comfortable (34 px, 13 px) and
  Compact (24 px, 12 px); the header steps with them. The grid text is a
  point larger than before at the default.
- **One colour palette.** Colours come from a single themed set of tokens: 32
  unused ones are gone and near-identical shades are merged. A few spots that
  stayed light in dark mode (the change notice, the pinned-table button, the
  control-total and variance colours, the row comparison) now follow the theme.
  The field focus ring and the favourite star are darker in the light theme so
  they stand out at 3:1. A test checks text and cue contrast in every theme.

## 0.95.0 - 2026-12-21

### Added

- **Unavailable controls say why.** A greyed-out button keeps its place in the
  Tab order, shows its reason as a tooltip, and says it again when clicked, for
  example "This is the first page" or "Choose at least one column". Greyed-out
  fields show the reason as a tooltip, and so do greyed-out menu entries.

## 0.94.0 - 2026-12-21

### Added

- **Sort chips.** The sort now shows as chips beside the filter chips: click a
  chip to reverse that column, or its × to remove it from the sort.
- **Hidden columns are marked.** A notch on the next heading shows where columns
  are hidden; hover it to see which, and click it to show them again. The
  column count says how many are hidden.
- **Number headings are right-aligned** over their values.

## 0.93.0 - 2026-12-21

### Added

- **NULL reads null.** A cell with no value in Snowflake now reads *null* in
  muted italics, so it is never mistaken for an empty text, which stays blank.
- **Cancel a slow query.** While Snowflake works, the rows you had stay on
  screen instead of being covered. After a second a status at the foot of the
  grid counts the elapsed time, with **Cancel** (or Escape) to stop the query
  and keep those rows. After ten seconds it says the query is still running.
- **When no rows match**, the grid lists the search and each filter with a
  button to remove it, and **Clear all**.

### Added

- **A plan for the interface**: [docs/ui-design-plan.md](docs/ui-design-plan.md)
  sets out what research on productivity and spreadsheet interfaces found
  (speed and visible state matter most; the evidence is thin on density and
  label wording), what the app lacks today, and ordered steps from telling
  NULL, empty and loading cells apart to a command palette, role-named design
  tokens, an accessible grid and panels instead of modal dialogs. It is a
  proposal; nothing in it is built yet.

## 0.92.0 - 2026-12-21

### Added

- **Balances and ratios in pivots.** In a value's settings, a Sum can be
  combined across dates by its **Last date (closing balance)**, **First date
  (opening balance)** or **Average per date**, so a balance is not added up
  across months while regions and accounts still add up. **Ratio (sum ÷ sum)**
  divides one field's sum by another's in every cell and total. Both run in
  Snowflake in the pivot's one query, and were checked on the five-million-row
  test table against plain sums on the first and last dates.

## 0.91.0 - 2026-12-20

### Added

- **Frozen packs.** File › Pin every table to now pins every table in the
  workbook to the same moment, so the workbook reproduces the same numbers when
  opened later, within Snowflake's history window. A bar states the time and
  offers Read current data. Opening any workbook whose tables are all pinned to
  one time shows the bar. The history limit and what ends a freeze are in the user
  guide.

## 0.90.0 - 2026-12-20

### Added

- **A record for very large exports.** A large export that Snowflake prepares in
  the background now has a **Record** button in File › Exports. It saves a text note
  with who ran it, when, the table, search, filters, sort, columns, calculated
  columns, the time the table was read as of, the rows written, whether every
  matching row is included, the warehouse query ID and the file names.

## 0.89.0 - 2026-12-20

### Added

- **Finance keyboard shortcuts.** F4 in the formula bar cycles the reference at the
  caret (A1, $A$1, A$1, $A1). Alt+= adds up the numbers above or to the left of the
  cell (or puts a sum under each column of a selected block). Ctrl+; enters today's
  date. Ctrl+` shows formulas in place of values and back; it is a view setting and
  is not saved. All four are in the shortcut sheet.

## 0.88.0 - 2026-12-20

### Added

- **Function reference.** A page listing every formula function with what it does,
  an example, where it works (cells, calculated columns, or both) and how it treats
  blanks, text, dates, case and rounding. The formula assistant links to the
  selected function's entry.

### Fixed

- `ROUND` in a cell formula now rounds a negative half away from zero (-2.5 gives
  -3), as it already did in a calculated column; before, the two differed by one on
  exact negative halves.

## 0.87.0 - 2026-12-20

## 0.86.0 - 2026-12-20

### Added

- **More formula functions.** `SWITCH`, row-wise `MIN` and `MAX`, `DATE`, `WEEKDAY`,
  `DAYS`, `DATEDIF`, `FIND` and `TEXT` (for a short list of number and date formats)
  in calculated columns and cells. A live check compares 500 warehouse values with
  the browser engine.
- **Lookup columns.** A calculated column can bring in a column of a second table
  by an exact match on a key, with `LOOKUP(value, "DATABASE.SCHEMA.TABLE", "key
  column", "return column")`. The key must be unique in that table, which is
  checked in the warehouse, and a repeated key is refused with an example instead
  of multiplying or mis-matching rows.

## 0.85.0 - 2026-12-20

### Added

- **Time calculations in pivots.** A value can be shown as year to date, quarter
  to date, trailing twelve months, the same period last year, or the change from
  it, along a month, quarter, year or fiscal period field. Periods that are not
  fully covered by the pivot are left blank with the reason, not understated.

## 0.84.0 - 2026-12-20

### Added

- **Fiscal calendar grouping in pivots.** Set the month the fiscal year starts in,
  then group a date field by fiscal year, quarter or period (FY2027, FY2027 Q1,
  FY2027 P01). Worked out in the warehouse; drilling in selects the dates the
  group covers.

## 0.83.0 - 2026-12-20

### Added

- **Values limited to some rows in pivots.** A pivot value can carry a condition
  ("sum of net sales where status equals Actual"), worked out by the warehouse in
  the same query as the rest of the pivot, so actuals and budget can sit side by
  side from one table. Totals count only the matching rows.

## 0.82.0 - 2026-12-20

### Added

- **Variance values in pivots.** A value can be shown as its difference, or
  percentage difference, from another value of the same pivot or from the previous
  column. Mark whether higher or lower is favourable and each change shows F or U
  with a colour; a flag threshold marks the changes large enough to comment on.
  Worked out in the browser from the pivot's totals, so nothing is queried again.

## 0.81.0 - 2026-12-20

### Added

- **Control totals.** With a number column selected, the column statistics panel
  has a "Check against a figure" box: type the total you expect from your source
  system and see whether the sum matches or by how much it differs. When a search
  or filters are on, "Also total the whole table" adds the whole-table sum and
  compares that too. The comparison is exact to the cent, and the real-account
  check confirms the column total equals the pivot's regional totals added up.

## 0.80.0 - 2026-12-20

### Added

- **Exports say where they came from.** An Excel file ends with a Provenance
  sheet and a Parquet file carries the same items as file metadata: who exported
  it, when, the table, search, filters, sort, columns, calculated columns, the
  as-of time, rows written, whether the file holds every matching row, the
  warehouse query ID and the version. CSV, TSV and JSON Lines stay plain, and
  File › Save export record… saves a text note for them. Very large exports
  prepared in Snowflake do not carry a record yet.

## 0.79.0 - 2026-12-20

### Added

- **Thirteen more formula functions** in calculated columns and cell formulas:
  `IFERROR`, `IFS`, `ISBLANK`, `MOD`, `SIGN`, `FLOOR`, `CEILING`, `POWER`,
  `VALUE`, `QUARTER`, `EOMONTH`, `EDATE`, `CONTAINS` and `SUBSTITUTE`. They run
  in the warehouse for calculated columns and give the same answers as the
  browser, which the real-account check now compares row by row.

### Fixed

- A text value that looked like an operator, such as `"-"` or `","`, was read as
  the operator inside a formula. Text is now always text.

## 0.78.0 - 2026-12-20

### Added

- **Finance number formats**: Accounting, Thousands, Millions and a **Custom…**
  format code (`positive;negative;zero;text`, brackets for negatives, `[Red]`
  and other colours, a dash for zero, scaling commas, `%`, quoted text, padding).
  A bad code is refused with the reason. The decimal buttons edit the code.
  Pivot values and chart labels use the same formats, saved with the workbook,
  and the values themselves are never changed. Ctrl+Shift+1, 3, 4 and 5 apply
  number, date, currency and percentage formats. Aggregate requests accept the
  three new display names.

## 0.77.0 - 2026-12-20

### Added

- **A plan for finance and spreadsheet power users**: [docs/finance-features-plan.md](docs/finance-features-plan.md) sets out what the research found (trust in each number matters most; the evidence is thin on as-of reads and spend caps), what the app lacks today, and an ordered set of steps from provenance on every export to fiscal calendars and annotations. It is a proposal; nothing in it is built yet.

## 0.76.0 - 2026-12-20

### Added

- **Tests for startup**: how the data mode, identity, staged export and Snowflake settings are read from the environment (and refused when wrong), the access token (kept private, reused after a restart, never printed to a log), the listen address, and a local run in demo mode. The root package goes from 27% to 49% coverage.

## 0.75.0 - 2026-12-20

### Added

- **Tests for the demo data provider**: its column statistics, distinct values, groups (including by month), exports, paging and catalogue are now checked against an independent count over the generated rows, taking the package from 29% to 88% coverage.

## 0.74.0 - 2026-12-20

### Added

- **Time travel checked on the real account**: `scripts/live-check.mjs` now reads the 5,000,000-row test table as of two hours ago (same exact count, right rows including a deep sorted jump) and checks that a time before the table existed is refused with a clear message.

## 0.73.0 - 2026-12-20

### Changed

- **Deep jumps in a sorted view are much faster after the first**: a sorted query session now saves one numbered Snowflake result on its first deep read and reads every later page from it. On the 5,000,000-row test table the first deep read took about 2.8 s (it was 7 to 16 s) and later reads about 1.1 s at any depth. Only the Snowflake query id is kept, tied to the session and dropped when it ends; results over 20,000,000 rows and calculated columns are not saved, and `GRIDLINE_SORTED_RESULT_REUSE=off` turns it off.

## 0.72.0 - 2026-12-20

### Added

- **Real-account check for reusing a sorted result**: `docs/deep-jump-design.md` now records that a saved Snowflake result read by position loses the sort order, while one with a stored row number returns identical pages at about 1.1 s at any depth. Design only.

## 0.71.0 - 2026-12-20

### Changed

- **Slow sorted jumps explain themselves and can be cancelled**: a jump to a far row in a sorted view now says that Snowflake is sorting every row and that the first such jump can take 15 seconds or more, in the Go to box. Cancel (or Escape) stops the jump and leaves the grid where it was.

## 0.70.0 - 2026-12-20

### Added

- **Design for deep jumps in sorted results**: `docs/deep-jump-design.md` records timings from the 5,000,000-row test table, why a first sorted jump takes 7 to 16 s, and a plan to reuse the sorted result. Design only; nothing changed in the app.

## 0.69.0 - 2026-12-20

### Changed

- **Exports are named after the table**: a download from a worksheet still called "Worksheet 1" is now named for its table (for example `ORDERS_BIG.csv`), with `-filtered` added when a filter or search applies. A worksheet you renamed keeps its name.

## 0.68.0 - 2026-12-20

### Added

- **Smoke test for typing in Go to**: real key presses confirm the box opens with the selected cell highlighted, so typing replaces it.

## 0.67.0 - 2026-12-20

### Fixed

- **The reason a refresh failed is on the page**: the "Refresh failed" badge in the table header now shows the reason (shortened if long, whole in the tooltip) instead of only on hover.

## 0.66.0 - 2026-12-20

### Fixed

- **Refresh keeps your place**: refreshing a table (or automatic refresh) now returns to the row and cells you had selected, instead of jumping back to row 1. If that row no longer exists, it lands on the last row.

## 0.65.0 - 2026-12-20

### Fixed

- **Escape returns keyboard focus to where you were**: closing the Filter or Columns panel with Escape while focus was inside it left focus on a control that had just disappeared. Focus now goes back to the button that opened the panel.

### Added

- **Smoke tests drive real key presses**: the File menu, side panels, connection dialog and cell menu are checked with Tab, Enter, arrows, Home/End, Shift+F10 and Escape through the browser itself, along with control names, tab order and a visible focus ring.

## 0.64.0 - 2026-12-20

### Added

- **Smoke tests for export formats, dark mode and the keyboard**: Excel, JSON Lines and TSV downloads are checked as valid files that match the filter; dark mode is checked for readable contrast and for surviving a reload; and moving, jumping, cancelling an edit, searching and the shortcut help are checked with key presses alone.

## 0.63.0 - 2026-12-20

### Added

- **More tests for query validation**: the model package (filters, as-of times, distinct-value and row-comparison requests, pivot row rules and requests) is now 91% covered, up from 48%.

## 0.62.0 - 2026-12-20

### Added

- **Race detector in CI**: the Ubuntu job now also runs the Go tests with `-race`.

## 0.61.0 - 2026-12-20

### Added

- **Tests**: a browser smoke test for failed loads (a refused search is explained in the grid and recovers), and `scripts/live-check.mjs`, a read-only check of counts, deep jumps, row order, pivot totals and a filtered export against a real Snowflake test table. The live check runs on the owner's machine only and skips itself without the private connection file.

## 0.60.0 - 2026-12-20

### Fixed

- **A failed load now says so in the grid**: when the rows cannot be loaded (for example a search on a table where search is off), the grid shows what went wrong, how to recover ("Clear the search box…"), and a Try again button, instead of a blank grid that looked like it was still loading. It goes away on the next successful load or worksheet switch.
- **Adding the same filter twice**: applying a condition that is already in the worksheet's filters now says "That filter is already applied." instead of adding another identical chip.

## 0.59.0 - 2026-12-17

### Added

- **Worksheet tab menu**: right-click a worksheet tab to rename, duplicate, move it left or right, or delete it. A duplicate is a full copy (data source, filters, formulas, typed values and formats) with its own identity, so editing one never changes the other.

### Changed

- **Saved file names**: a saved workbook is named after its first worksheet once that has been renamed, and otherwise after the table it shows (for example `RESTAURANT_PERFORMANCE.gridline`) instead of `Worksheet-1.gridline`.

## 0.58.0 - 2026-12-17

### Added

- **Search highlighting**: text that matches the search is marked in the cells that show it, in the columns the search covers.
- **Freeze from the cell menu**: the right-click menu on a cell now offers "Freeze up to this column" (and "Unfreeze columns" when something is frozen), as the column menu already did.

## 0.57.0 - 2026-12-17

### Changed

- **Chart without a pivot**: clicking Chart on a plain table now opens the pivot panel (with a note that a chart summarises a pivot) instead of stopping at a message. Charts stay tied to a pivot because Snowflake does the aggregating over the whole table.

## 0.56.0 - 2026-12-17

### Changed

- **Go to past the end**: asking for a row beyond the end of a result now closes the dialog and lands on the last row, with a note saying so, instead of moving the grid and showing an error at the same time.
- **Formula errors explain themselves**: hovering a cell that shows `#REF!` (or `#NAME?`, `#DIV/0!`, `#VALUE!`, `#CYCLE!`) says what it means. For `#REF!` it explains that row numbers count across the whole result and names the rows currently loaded.
- **Filter from the toolbar** starts on the column you have selected instead of the first column.

## 0.55.0 - 2026-12-17

### Added

- **Spreadsheet navigation keys**: Home and End go to the first and last column, Page Up and Page Down move a screen, Ctrl with an arrow goes to the edge of the loaded rows or columns, Ctrl+Home returns to the first row (reloading the start of the result if it is no longer loaded) and Ctrl+End goes to the last loaded row. Shift extends the selection with any of them, and the active cell now moves with the view, so the name box always matches what you see. They are in the shortcut list.

### Changed

- **Number format**: choosing Number now shows two decimals until you pick a count, and a calculated column's results show at most two decimals (whole numbers stay whole). Stored values in Automatic keep every digit, and the formula bar still shows the full value.
- **New calculated column**: after you save it, the grid scrolls to the new column and selects its first cell.
- **Row numbers**: the row-number column widens to fit the largest loaded row number, so numbers in the millions are no longer cut off.

## 0.54.0 - 2026-12-17

### Added

- **Remember an added connection**: "Remember this connection" now also works when you add another connection beside the current one. It is saved like the main sign-in (settings in your profile file, secrets in the system keychain) under `user@account` plus the role, shows in the saved-connections list, and is never reopened by itself at start-up. When a worksheet's connection was closed, "sign in again" now chooses the matching saved connection for you, so there is nothing to type. If saving fails the connection stays open and the dialog says it was not remembered.

## 0.53.0 - 2026-12-17

### Fixed

- In a narrow window (under 700 px) the table's name now gets the room: the source path and the saved-state wording are hidden (the dot stays, with its tooltip) instead of squeezing the name to a few letters.
- Closing an added connection now also stops page requests still running for tables pinned to an earlier time. Before, only the unpinned ones were stopped.

## 0.52.0 - 2026-12-17

### Added

- **Large exports can be pinned**: with a table pinned to an earlier time (As of), a large export prepared in Snowflake now reads the table as of that time, as direct exports already did. The time is stored with the export, so the query run again with a row number (for a result too big for one file) reads the same moment. Before this the request was refused.

## 0.51.0 - 2026-12-17

### Added

- **Compare rows**: when the change notice says a table changed since you last looked, "Compare rows…" shows which rows were added, removed or changed, not just how many. You choose the column or columns that identify a row (up to four; the choice is remembered per table), and Snowflake reads the table now and as it was then, matches rows on those columns and returns the counts with up to 25 sample rows of each kind. A changed row highlights the cells that differ and shows what they were on hover. It reads the whole table twice, so it runs only when you ask, and it warns when the chosen columns do not identify a row uniquely. It needs the table's history (up to 90 days) and counts toward your daily estimate and cap.

## 0.50.0 - 2026-12-17

### Added

- **A daily spending cap**: File, Daily credit alert now also has "Stop queries at (credits)". Once today's estimate reaches it, Gridline refuses the requests that reach the warehouse (rows, counts, statistics, pivots, exports, change checks) with a message saying so, while the catalog, the connection and this dialog stay available so you can raise or remove it. The cap resets with the day. It counts the estimate (query time times the warehouse size's hourly rate), so a query already running can take it a little over, and it is a guard for yourself rather than a security control. It is offered on a local run, where the server keeps your ledger.

## 0.49.0 - 2026-12-17

### Added

- **Spending follows you across browsers**: on a local run, today's estimate, each workbook's running estimate and the daily credit alert are now kept by Gridline in a file beside your saved connections (`spend.json`) instead of in one browser. The browser and the desktop window on the same computer add to the same figures, and the alert speaks once a day whichever of them passes it. Figures counted earlier in a browser are handed over the first time. It is still an estimate that never stops a query; a hosted deployment keeps its figures in the browser as before.

## 0.48.0 - 2026-12-17

### Added

- **Cost of this workbook**: beside today's estimate, the Compute tile now shows a running estimate for the open workbook (`workbook ≈…`, once it is more than today's figure), and its tooltip says how many queries it covers and since when. It is the same estimate as before (query time times the warehouse size's hourly rate), kept in this browser for the 50 most recently used workbooks. It does not follow you to another browser or computer.

## 0.47.0 - 2026-12-17

### Added

- **Changes since you last looked**: when a table is read again (on open, on Refresh, or automatically) and Snowflake reports that it changed after the previous read, a note says so. **Count the difference** then counts the table's rows as they were at your last read and as they are now, and shows the change. It counts rows only; edits to existing rows do not change the count, and nothing is compared row by row.
- **Automatic refresh**: a table can read itself again every 5, 15 or 30 minutes or hourly while the page is open and showing (the selector beside Refresh). It waits while the window is hidden or a cell is being edited, and never runs for a table pinned to a time. Each refresh is one query on your warehouse. The choice is saved with the workbook.

## 0.46.0 - 2026-12-17

### Added

- **As of**: a worksheet's table can be read as Snowflake held it at an earlier time, up to 90 days back (the table's time travel). Choose the As of button above the grid, pick a date and time, and rows, counts, filters, pivots, statistics and exports all read that moment. The pin is saved with the workbook, and Back to now removes it. Demo data has no history, so the button is hidden there. Large exports prepared in Snowflake cannot be pinned yet.

## 0.45.0 - 2026-12-17

### Added

- An Excel export of rows now lists the cells you typed into the grid on a second sheet named Edits (worksheet, row, column, kind, typed text), up to 5,000 cells. Typed formulas are written as text and never run. Other file types, pivots and large exports still leave typed cells out, and say so; File › Export edits as CSV still works for those.

## 0.44.0 - 2026-12-17

### Changed

- A large export of 5,000,000 rows or more that has a sort order now writes its first 100,000 rows as a small sample, weighs them, and if the whole result would come to over 4 GB writes it as several files straight away instead of first failing a single 5 GB file. Smaller or unsorted exports are unchanged.

## 0.43.0 - 2026-12-17

### Added

- A table whose connection was closed now says "not signed in" with a link-style notice: select it and the Connect dialog opens ready to add that connection, with the account, user and role filled in. Signing in closes the dialog and reads the table again. The password or key is never remembered, so it is typed again.

## 0.42.0 - 2026-12-17

### Added

- Large exports prepared in Snowflake (the "prepare" choice for very big results) now work from a table on an added connection. The job remembers its connection, so checking, downloading, cancelling and the cleanup of expired files all go to the account that ran it. If that connection is closed, the export stays in the list as last seen, and asks you to add the connection again to use or remove it.

## 0.41.0 - 2026-12-17

### Added

- Direct exports (CSV, TSV, JSON lines, Parquet, Excel) now work from a table on an added connection. The download remembers which connection it was started on, so it can never read from the main one; if that connection was closed in between, the download says so and asks you to add it again and restart the export.

### Known gaps

- Large exports prepared in Snowflake (the "prepare" choice for very big results) are still refused from an added connection, with a message suggesting a direct export or a filter.

## 0.40.0 - 2026-12-17

### Added

- Connect to a second Snowflake account (or the same account in another role) without signing out of the first. In **Connect to Snowflake**, tick "Add as another connection", fill in the sign-in and choose **Add connection**; up to three can be open beside the main one, and each is listed there with a **Close** button. The "Choose data for this worksheet" screen then has a **Connection** choice, a worksheet remembers which connection it is on (by name only, never a credential), and the title bar names the connection when it is not the main one.
- A worksheet whose connection is no longer open says so ("not signed in") and asks you to add it again, instead of reading the main connection's data. Pivot and drill-through worksheets stay on the connection of the table they came from.

### Known gaps

- Exports from a table on an added connection are refused for now, with a message, until a download remembers its connection.
- Closing the app forgets added connections (they are never saved), so a workbook opens with those tables "not signed in" until you add them again.

## 0.39.0 - 2026-12-17

### Added

- The local server can hold up to three more Snowflake connections beside the primary one (`/api/v1/connections`, and an `X-Gridline-Connection` header on a request). Each keeps its own sessions and cached results, and closing one never touches the others. There is no screen for it yet, so nothing changes in the app, and exports from an added connection are refused for now. Design: docs/multi-connection-design.md.

## 0.38.0 - 2026-12-17

### Fixed

- A large export with no sort order that is too big for one file is now also written as several files. Its query is run again once with a stored row number, so the parts neither repeat nor miss rows. Splitting into parts was also checked against the real test table.

## 0.37.0 - 2026-12-17

### Added

- A large export prepared in Snowflake that is too big for one 5 GB file is now written as several ordered files (`<name>-part-001`, `-part-002`, ...) instead of failing. The Exports list says how many files there are and has a button for each. An export that fits one file is unchanged, and one with no row order still fails with the same message.

## 0.36.0 - 2026-12-17

### Added

- File › Open log folder shows the folder that holds Gridline's log file in the computer's file manager. It is available only in local runs (the browser and Gridline must be on the same computer), and it opens only that folder; the request names no path.

## 0.35.0 - 2026-12-17

### Added

- A pivot worksheet whose search or filters were edited (so it stopped following its data worksheet) now shows a line above the grid with "Follow <worksheet> again". Choosing it takes the data worksheet's current search and filters again and reloads the pivot. The pause is saved with the workbook. The button is not offered once the data worksheet is deleted or reads another table.

## 0.34.0 - 2026-12-17

### Added

- File › Export edits as CSV lists the values and formulas typed into the active worksheet (worksheet, row, column, kind, what was typed) as a file of its own. It appears when there are typed cells. Texts that a spreadsheet would run as a formula are marked with a leading apostrophe.

### Changed

- An export of all rows now says how many typed cells it leaves out and points to Export edits, since typed cells live in the browser and cannot be in a file the server writes.

## 0.33.0 - 2026-12-17

### Added

- The Compute tile now says when the warehouse is suspended (the next query resumes it, billed for at least a minute) or resuming, and its tooltip gives the auto-suspend time. The state is re-read at most every 15 seconds, when the window comes back, and once a minute while it is showing; it does not wake the warehouse.
- The Compute tile shows today's estimated warehouse use in this browser, and File › Daily credit alert… sets a figure at which Gridline says once a day that it was reached. The estimate is query time times the warehouse's hourly rate; the alert only tells and never stops a query.

## 0.32.0 - 2026-12-17

### Added

- In the desktop app, Export all rows (and a prepared export's Download) opens a save dialog, writes the file where you choose, and offers "Show in folder" in the confirmation. A browser still downloads to its own download folder. Only export downloads can be saved this way, and the page never names the destination.

## 0.31.0 - 2026-12-17

### Changed

- The search column picker lists text columns first; number and date columns are one click away ("Show N number and date columns"), and columns already chosen always stay listed.
- Choosing four or more search columns on a table of 100 million rows or more (exact or approximate) now shows a note that the search can run for a while and use warehouse credits.

## 0.30.0 - 2026-12-17

### Changed

- When the number of matching rows is not known, the "Export started" message no longer says every matching row downloads: it says the file stops at the row limit if more rows match, and points to Count matches.

## 0.29.0 - 2026-12-17

### Changed

- A chart that shows only the first categories of a large pivot now says to narrow the pivot to chart the rest, and the pivot's status line reports the real number of leaf cells shown instead of a fixed 500.

## 0.28.0 - 2026-12-17

### Changed

- A pivot worksheet now follows the search and filters of the worksheet it was made from, taking the current ones whenever you open it (the pivot banner says so). Editing the search or filters on the pivot worksheet itself gives it its own from then on.

## 0.27.0 - 2026-12-17

### Changed

- The chart dock's height can be dragged (or set with the arrow keys on its top edge; double-click resets it), and whether it is collapsed is saved with the worksheet.

## 0.26.0 - 2026-12-17

### Added

- Local runs keep a log file for the current and previous run (5 MB cap each, readable only by you), and the support bundle includes the previous run so a crash can be looked into after a restart.

## 0.25.0 - 2026-12-17

### Added

- A ▾ beside the search box lets you choose which columns the search covers (up to 16), instead of only the table's first eight text columns. The choice is saved with the worksheet, applies to the row count, pivots, column statistics and exports, and can be undone. A note explains that each added column adds work for Snowflake on a large table.

## 0.24.0 - 2026-12-17

### Changed

- Accessibility: muted text, links and small labels now meet the 4.5:1 contrast ratio in both the light and the dark theme (they were around 3:1), keyboard focus shows a clear ring on every control, the page arrows and the SQL block have names a screen reader can read, and reduced-motion and high-contrast system settings are honoured.

## 0.23.0 - 2026-12-17

### Added

- File › Download support bundle: a zip with the version, platform and the last 1,000 log lines (secrets and your home folder removed) to attach when asking for help. Local runs only.

## 0.22.0 - 2026-12-17

### Changed

- The Columns panel pin control says "Pin" or "Pinned" instead of a bare circle, and the pivot field ticks explain what they do on hover.

## 0.21.0 - 2026-12-16

### Changed

- With a Top N or value rule on a pivot, the total row is labelled "All rows" (hover for why), since it still covers every row and not only the rows shown.
- A pivot with few columns keeps readable column widths instead of stretching across the whole window.
- The refresh note next to the refresh button no longer repeats the query time, which the status strip already shows (and which could differ for a pivot).

## 0.20.0 - 2026-12-16

### Added
- Undo and redo now also cover calculated columns: adding one, changing its formula, and removing it (undoing a removal brings back the cell edits made in that column). Not yet covered: worksheet operations.

## 0.19.0 - 2026-12-16

### Added
- Undo and redo now also cover the column layout: hiding or showing columns, reordering, freezing and resizing, in order with cell edits, sorts and filters. Not yet covered: calculated columns and worksheet operations.

## 0.18.0 - 2026-12-16

### Added
- Column statistics and "Total all rows" ask before reading a table of 100 million rows or more ("Read the whole table?"), once per table per session. Cancel leaves everything as it was.

## 0.17.0 - 2026-12-16

### Added
- The table picker shows an example value beside each column (the first non-empty value in the first five rows, read with one bounded statement as you). It appears a moment after the column list and never blocks opening the table.

## 0.16.0 - 2026-12-16

### Added
- Star tables in the table picker. Starred tables are listed first, then recently opened ones, and are remembered per connection in this browser.

## 0.15.0 - 2026-12-16

### Added
- Undo and redo (Ctrl+Z, Ctrl+Y) now also step back and forward through sorts, filters and searches, in order with cell edits. Each step reloads the rows with the earlier definition. Not yet covered: column layout, calculated columns and worksheet operations.

## 0.14.0 - 2026-12-16

### Added
- Searching for a table also finds tables by the columns they have: when there is room after the name matches, a table whose columns match every word you typed (and whose name did not) is listed with the matching columns ("Columns: REGION, NET_SALES"). Column names come from one bounded read per database (at most 50,000 columns, kept for 10 minutes). Checked on a real account.

## 0.13.0 - 2026-12-16

### Added
- Once you are connected, the connect dialog's Warehouse and Role fields suggest the warehouses and roles your sign-in can use (`GET /api/v1/connection-choices`), so you pick a name instead of typing it from memory; the fields still accept any text. A hosted deployment, whose connection cannot be changed from the browser, offers none. Checked on a real account.

## 0.12.0 - 2026-12-16

### Added
- The query dialog shows how much data the query scanned (for example "29 MB scanned") once Snowflake's history has it. It reads the signed-in user's own recent queries (the last six hours) through `GET /api/v1/query-stats`; when the history does not have the query, the dialog simply omits the figure. Checked on a real account.

## 0.11.1 - 2026-12-16

### Changed
- A direct export that will be cut at the row limit now says so when the number of matching rows is known: "only the first 1,000,000 of 5,000,000 matching rows fit in one download". Before, the message only said "up to 1,000,000".

## 0.11.0 - 2026-12-16

### Added
- The query dialog has an "Open in Snowflake history" link to the query's page in Snowsight, shown when you connected with your own sign-in (the account is known). A hosted deployment does not show the account to the browser, so it has no link there. Checked on a real account.

## 0.10.0 - 2026-12-16

### Added
- Table lists and search results show what the catalog already knows about each table: its row count and when it last changed (for example "5M rows · changed 7 d ago"). Views show neither. This reads Snowflake's own metadata, so it costs no extra query. Checked on a real account.

## 0.9.0 - 2026-12-16

### Added
- The Account field accepts what you have to hand: the address you sign in to, a Snowsight address (`app.snowflake.com/myorg/myaccount/...`, including the older region/locator form), a host name or the bare identifier. A line under the field says which account it resolves to before you connect.

### Changed
- Connection failures are explained in plain language: account not found, wrong user name or password, a key pair or access token Snowflake did not accept, a role or database that does not exist or is not allowed, no warehouse, a sign-in window that was closed or timed out, and an unreachable network. Provider codes are no longer shown.

## 0.8.0 - 2026-12-16

### Added
- The table picker has a refresh button (↻) that reloads the tables of the chosen database, so a table created or shared after you connected appears without reconnecting. The picker's table lists also expire on their own after 10 minutes.

## 0.7.2 - 2026-12-16

### Changed
- Jumping deep into a sorted, filtered or searched table is much faster when the target lies in the second half of the result: the page is read from the far end of the sort and turned around, so Snowflake skips far fewer rows. On a 5,000,000-row table, row 4,500,001 sorted by order ID went from 7.4 s to 1.0 s. It needs one count of the matching rows first, only for offsets of 100,000 or more, and it is not used with calculated columns.

## 0.7.1 - 2026-12-15

### Added
- `GRIDLINE_QUERY_TIMEOUT_SECONDS` raises the 60-second limit on warehouse queries (up to 1,800 seconds), for large sorts on small warehouses.

## 0.7.0 - 2026-12-15

Version 0.6.0 was tagged but never published, because GitHub had no macOS runners free; its change is included here.

### Added
- Sort by up to four columns: Shift+click more headers, or choose Then sort in a column's right-click menu. Headings are numbered, a plain click returns to one column, and the order is saved with the worksheet and used by exports.
- Dark mode: the page follows the system's light or dark setting, and the ◐ button beside the help button switches between system, light and dark. The choice is remembered in the browser. Charts and conditional formats read on either: pie slices are separated by the page color, a fill with no text color gets dark text, and "Red text" lightens on a dark page.
- Find in the loaded rows: Ctrl+F opens a find bar that jumps between the cells containing some text. Enter goes to the next match, Shift+Enter to the previous, and it wraps around. It covers only the rows loaded on screen; the search box above the grid still searches the whole table.

### Changed
- macOS builds now run beside the others and no longer hold up a release; they are added to it when they finish.

## 0.5.0 - 2026-12-14

### Added
- Filter by ticking values: opening a column's filter lists its values with row counts, a search box and a Select all box. Values that contain commas stay whole, and blank cells can be ticked. Dates still use conditions.

## 0.4.0 - 2026-12-14

### Added
- Right-click menus on cells, row numbers and column headers: cut, copy, paste, clear, filter by a cell's value, sort, hide, freeze, column totals and calculated columns. The menu key and Shift+F10 open them for the active cell.

### Fixed
- Demo data: a search or filter that matches very little no longer keeps generating rows for minutes. A demo page now looks through at most a million of them, and stops when the request is cancelled. Snowflake tables are not affected.

## 0.3.1 - 2026-12-14

### Changed
- The browser version now needs an access token, so another account on the same computer cannot use your signed-in session. Gridline opens your browser with a single-use link and you stay signed in; if the page asks for the link, start Gridline again or use the one shown in its window. Scripts can set `GRIDLINE_ACCESS_TOKEN` and send it as a bearer token.

## 0.3.0 - 2026-12-14

### Changed
- Release downloads are built with the latest stable Go, which includes its security fixes.
- Fixed: paging a large table without a configured key could repeat some rows and never show others when it was sorted, filtered or searched. On a real 100,000,000-row table, re-reading one sorted page returned 500 different rows. Those pages now end in a fixed tie-breaker (the configured key, or a hash of every column), which costs about 0.5 to 2 seconds a page at that size. Plain browsing is unchanged.
- Numbers are no longer rounded to three decimals: `0.00001234` showed as `0` and `1234.56789` as `1,234.568`. Currency, percentages and a chosen number of decimals round as before.
- Selecting a column of a table that is only partly loaded now says **Loaded rows only** in the status bar, and the footer button reads **Total all rows**. Column statistics include the Sum and Average of a number column over the whole table.
- A new pivot no longer keeps its starting Count of Rows once you tick a number: ticking Net sales gives just the Sum, and unticking every value brings the count back. The Decimals box says it takes 0 to 6, and the pivot panel's field list is taller on large screens and no longer scrolls sideways. From a walkthrough in the desktop window.
- Pivots now take up to four row fields, three column fields and six fields combined (before: three, two and four). Timed on a real warehouse: five and six combined fields over 5,000,000 rows ran in 1.5 to 3.5 seconds on an X-Small warehouse, about the same as four.
- The search box now works on any table opened from a local sign-in. It searches the table's text columns (at most eight); before, search stayed off unless the operator had set `SNOWFLAKE_SEARCH_COLUMNS`. That setting also accepts `auto`, and hosted deployments keep search off until it is set.
- The row limit for large exports (`GRIDLINE_EXPORT_STAGED_MAX_ROWS`) may now be set up to 1,000,000,000; it still defaults to 50,000,000, and direct downloads keep their own limit. A 100,000,000-row table exported whole as one Parquet file (1.59 GB, about 8 minutes on an X-Small warehouse) with every row present and in order.
- Searching a table that has no search columns configured now says so: "search is not turned on for this table; whoever runs Gridline can turn it on by setting SNOWFLAKE_SEARCH_COLUMNS to the columns to search". Before, the browser showed only "Snowflake request failed; check the server logs", because the helpful message contained the word Snowflake and was hidden with other provider errors. Found while testing a real account.
- Fixed: pivots and column statistics on a real Snowflake account. A pivot grouped by a date showed `2026-01-01T00:00:00Z` labels and a date column's range in the statistics footer showed the same; both now show the date alone. A pivot grouped by a date bucket (week, month, quarter or year) failed with "invalid identifier"; it now works, including with a row rule. Found while testing a 100,000,000-row table on a real account, where pivots and statistics answered in 0.6 to 7.5 seconds and cancelling a slow pivot stopped its query in Snowflake at once.
- Large exports were checked on a real account with a 100,000,000-row table: CSV and Parquet were cut at the 50,000,000-row limit, ready in about 7 minutes, and the Parquet file read back with exactly 50,000,000 rows in order (see the improvement plan, step 31). TSV and a filtered export were checked the same way; a 50,000,000-row JSON Lines file is over the 5 GB single-file limit and fails with a message saying so.
- Fixed: on a real Snowflake account a DATE column showed a time and a zone (`2026-04-23T00:00:00Z`) in the grid, in direct exports and in pivot exports; it now shows the date alone (`2026-04-23`). Timestamps keep their time. Found while testing large exports on a real account.
- Fixed: a saved pivot with more than five values came back with only the first five; all eight are now kept.
- In the desktop app the Open and Save dialogs start in the folder of the file the window autosaves to, or else of the most recent workbook, instead of the system's default folder.
- Replacing the workbook (Open, Recent, New workbook, a dropped or double-clicked file) asks "Save changes to this workbook?" with Save…, Don't save and Cancel, in Gridline's own dialog instead of the browser's confirm box. It asks only when the workbook has changes that are in no file: a window autosaving to a file, a workbook just saved or opened, and an empty one are replaced without a question, also after the app is restarted. Errors from Recent and Show in folder appear as a message in the window instead of a browser alert. Also fixed: if a desktop open failed after the question, the browser copy already held the other file's workbook, which a reload would then have shown while autosaving to the current file; the copy is now put back.
- Typing on a selected cell starts editing it, replacing what was there, as in other spreadsheets; before, only `=`, F2 or a double-click did. Enter in the formula bar now commits and moves down (Shift+Enter up), and Tab commits and moves right (Shift+Tab left). On the grid `?` is typed into the cell; use Ctrl+/ or the ? button for the shortcut sheet there.
- File menu: Open, Save, Recent and the exports moved from a row of top-bar buttons into one File menu (New workbook, Open…, Recent, Save, Save as…, Show in folder, Export view as CSV, and Export all rows with one item per file type). Ctrl+O, Ctrl+S and Ctrl+Shift+S work anywhere in the page (Command on a Mac), and the menu opens with the Down arrow, moves with the arrow keys and closes with Escape. The top bar now holds the File menu, the autosave status and the connection button.
- More room for rows: the table name is now the page title (rename it by typing over it) with its source beside it, the cell format controls and the refresh time sit in the main toolbar, and the separate table header row is gone. At 1440 × 900 the first row of data starts 82 px higher. The header's Configure button, which only opened Columns, was removed.
- Keyboard shortcut sheet: press `?` (or Ctrl/Command+/), or the ? button in the top bar, to see every shortcut, grouped. The list is tested against the key handlers, so it stays complete.
- Shift+Enter moves up in the grid, and Ctrl+Shift with D, R, Y, A, K or G no longer acts as the plain shortcut.
- Columns fit their names: the first time a column is drawn it widens to fit its name and the values shown with it (up to 360 px), so names such as "Business date" are no longer cut off. Widths you drag stay as you set them.
- Smoke test: split into one file per feature under `scripts/smoke/`, each starting from an empty browser profile with the demo table open, so any feature runs on its own (`node scripts/smoke/pivots.mjs`, or `node scripts/smoke.mjs pivots charts`).
- Go packages: the server code moved out of one `package main` into `internal/model`, `internal/snowflake`, `internal/demo`, `internal/server` and `internal/desktop`; the root only starts the program. The desktop page bridge is now `window.go.desktop`. Behavior is unchanged.
- Code layout: the Snowflake provider is split by job (connection, metadata, paging, filters, aggregates) so no Go file is over about 550 lines. Behavior is unchanged.
- No placeholders: before a table is chosen the title reads "No table chosen", the status strip is hidden and the footer no longer shows the previous worksheet's figures; while the first page loads the strip says "Reading the table…". The left rail, which held one inactive icon, is gone.
- The label beside the title says where the workbook is kept: "Saved in this browser", or in the desktop window "Not saved to a file" until you save, after which the autosave status replaces it. If storing fails it says "Not saved" in red.

### Added
- The pivot panel shows what the last pivot on the table cost ("Last run ≈0.0022 credits") beside the cell limit, from its warehouse time and the warehouse size, as a guide to the next run.
- Large exports in the browser (where `GRIDLINE_EXPORT_STAGED=on`): when more rows match than a direct download holds, **Export all rows** asks whether to download the first rows now or **Prepare in Snowflake**. **File › Exports…** lists your prepared files with their state and size, with **Download**, **Cancel** and **Delete**; it updates while a file is preparing and a message appears when one is ready, also after a reload. The question is asked only when the matching row count is known, and never for Excel files or pivots. `GET /api/v1/connection` now also reports `exportRowLimit` and `largeExportRowLimit` when large exports are on. Tested in the browser against the real routes with a stand-in warehouse.
- Downloads for large exports (API only, off by default): `GET /api/v1/export-jobs/{id}/files/{name}` sends a ready job's file to its owner. The server copies the file from the owner's user stage, as the owner, into a temporary folder, streams it with its size and type, and deletes the copy; the file stays in the stage until the job is removed or expires after 24 hours, so a failed download can be repeated. Four downloads run at once per instance; another person, an unfinished job or a file the job did not list answers 404. Tested only against a fake Snowflake.
- Version history and the trash for server workbooks: **File › Version history…** lists a workbook's versions (when, who, and whether saved, autosaved or restored). The owner can restore one, which saves it as a new revision after recording any autosaved changes not yet in the history, so a restore can be undone; anyone who can open the workbook can save a version as a copy of their own. In **Open from server…**, **Delete** moves a workbook to the trash, and **Trash** lists deleted workbooks with **Restore**, for 30 days. New API: `GET /api/v1/workbooks/trash`, `POST /api/v1/workbooks/{id}/restore`, `GET /api/v1/workbooks/{id}/versions`, `GET /api/v1/workbooks/{id}/versions/{version}` and `POST /api/v1/workbooks/{id}/versions/{version}/restore`, with the same owner and viewer checks as the rest. Tested against a fake Snowflake and in the browser against the real server code with a test identity.
- Read-only sharing of server workbooks: the owner uses **File › Share…** to list Snowflake user names (up to 50; case does not matter). Those people see the workbook under **Shared with you** in Open from server and open it view only: a bar says who shared it, nothing they change is saved, and **Save as a copy…** makes a copy of their own. Their queries run as them, so their own access rules apply; values the owner typed or pasted are shown as saved, which the share dialog says. Removing someone, or deleting the workbook, takes it away from them. The shares table is added to `deploy/spcs/bootstrap.sql`. Tested against a fake Snowflake and, in the browser, a local stand-in for the server.
- Open from and save to the server in the browser (hosted deployments that keep workbooks): **File › Open from server…** lists your workbooks and **Save to server…** saves this one under a name. The window then stays linked to it: changes save two seconds after the last edit (an unchanged workbook sends nothing), Ctrl+S also records a version, and a reload reopens it, picking up a newer copy saved elsewhere when this window has no changes. If someone saved it after you opened it, autosave stops and a bar offers **Save as a copy…** or **Discard my changes and reload**. Opening a file or starting a new workbook ends the link. Tested in the browser against a local stand-in for the server, not a real deployment.
- Large exports written by Snowflake (API; the browser controls are the entry above; off by default): with `GRIDLINE_EXPORT_STAGED=on`, `POST /api/v1/exports` with `"staged": true` runs the export query in the background and then has Snowflake write the file (CSV, TSV, JSON Lines or Parquet, up to 5 GB) into the user stage of whoever ran it, so no one else can read it. `/api/v1/export-jobs` lists, checks, cancels and removes a person's jobs; any instance can move a job on, with jobs kept in `<GRIDLINE_EXPORT_TABLE>_JOBS` when that is set (created by `deploy/spcs/bootstrap.sql`). Limits: two running and ten kept per person, 60 minutes, 50,000,000 rows, removed after 24 hours. Tested only against a fake Snowflake.
- Server workbook storage and API (hosted, off by default; no browser controls yet): with `GRIDLINE_IDENTITY=caller` and `GRIDLINE_WORKBOOK_TABLE` set, `/api/v1/workbooks` creates, lists, opens, saves and deletes workbooks owned by the verified person. A save names the revision it started from and is refused with 409 if someone saved since; explicit saves, and autosaves at most every ten minutes, are kept in a history of the newest 100 versions; deleted workbooks stay in a trash for 30 days. Someone else's workbook answers like one that does not exist. The tables are created by `deploy/spcs/bootstrap.sql`. Tested only against a fake Snowflake.
- Shared export downloads (hosted, off by default): with `GRIDLINE_EXPORT_TABLE` set, export download tickets are kept in a Snowflake table, so a download can reach any server instance; each ticket still works once, only for its owner, for two minutes. The table is created by `deploy/spcs/bootstrap.sql`. Tested only against a fake Snowflake.
- Shared query sessions (hosted, off by default): with `GRIDLINE_SESSION_TABLE` set, query sessions are kept in a Snowflake table so any server instance can serve, cancel or close them; a cancel on one instance reaches the others within two seconds and expired rows are swept every five minutes. A query session is now only its stored definition, so closing an idle person's connections no longer ends their sessions. The table is created by `deploy/spcs/bootstrap.sql`. Tested only against a fake Snowflake; see `docs/shared-state-design.md`.
- Hosted deployments (experimental, off by default): `GRIDLINE_IDENTITY=caller` runs each person's queries under their own Snowflake identity through caller's rights. Snowflake names the person (`SELECT CURRENT_USER()` with the caller token); requests that did not come through Snowflake's sign-in are refused; each person gets their own connections, metadata and counts. Background (asynchronous) counts run as each person, on a connection opened during their request, and are stored under their name, so no one sees another person's count; each person may have two at once. Tested only against a fake Snowflake so far; see `docs/spcs-deployment.md`.
- Pivot values: drag a field onto Values to add it (a number as a Sum, anything else as a Count of its non-blank values; a field dragged from Rows or Columns moves), and give any value a Custom name in its settings. The name replaces "Sum of Net sales" in the grid, charts, ranking text and the full pivot export, is saved with the workbook, and renaming does not run a new query. Value settings also offer every table field when counting.
- Export full pivot: with a pivot showing, File › Export full pivot saves every cell of the pivot as CSV, TSV, JSON Lines, Parquet or Excel, not only the cells the grid shows. Each line is one combination of row and column fields with its values; the pivot's filters and ranking apply. Snowflake runs the pivot's own query and streams the leaf cells, up to the export row limit.
- Pivot ranking on any row field: every row field has a Top 10 button, and Row ranking and filter has a Rank choice. Ranking an inner field keeps its top members within each member of the field above (the top 5 restaurants in each region); ranking an outer field keeps its top members and everything beneath them. Snowflake ranks the field's subtotals in the same pivot query, partitioned by the fields above it.
- More chart types: stacked bar, pie, donut and scatter, drawn from the same bounded pivot results as bar and line. Pie and donut slices are the pivot's row totals (a donut shows the total in the middle); a scatter chart plots each pivot cell by two of the pivot's values, with round ticks on both axes that stay distinct when the values are close together.
- Conditional formatting: the Conditional formatting button (◧) in the format bar opens a panel of rules that color cells, such as greater than, between, text contains, blank, top or bottom N, and color scales, with familiar fill presets. Rules are saved with the worksheet and in workbook files; the first matching rule colors a cell. They color only the rows loaded in the grid, so top N and color scales rank those rows.
- Column statistics: select a whole column by its letter and press Column statistics in the footer to see its rows, blanks, distinct values, minimum and maximum, with a ten-bar distribution for numbers and dates or the ten most common values for text. Snowflake computes them over the worksheet's current search, filters and calculated columns (`POST /api/v1/column-statistics`); the distinct count is an estimate there. Changing the column, search or filters withdraws the numbers until you press Compute.
- A README for people trying Gridline, with screenshots, and a user guide (`docs/user-guide.md`) covering every feature. Operator settings moved to `docs/architecture.md`. `node scripts/screenshots.mjs` regenerates the screenshots from the demo data.
- Double-click to open: on Windows the desktop app registers `.gridline` files for the current user, so double-clicking a workbook opens it and autosaves to it. If the app is already open, the file goes to that window instead of starting a second one. You are asked first only if the current workbook has changes that are in no file.
- Desktop self-check: `GRIDLINE_DESKTOP_SELF_TEST=1` makes a desktop build open its window, open the demo table, call the file bridge and exit with the result. CI runs it on Windows, so a desktop build that cannot start or serve the page fails CI.
- New workbook: replaces the workbook in this window with an empty one after a confirmation, keeping the previous one under the same backup key as Open. In the desktop window it stops autosaving to the old file until the new workbook is saved.

### Fixed
- Opening a file in the desktop window within two seconds of an edit could write the old workbook into the newly opened file. Pending edits are now written to the old file before the window switches.

## 0.2.0 - 2026-12-07

Highlights: one spreadsheet-style pivot (Group folded in, live updates, filters, its own worksheet, up to eight values and 5,000 cells, Top 10); workbook files with native dialogs, Recent and autosave in the desktop app; workbooks kept in IndexedDB so large ones open.

### Added
- Desktop recent files and autosave: Save in the desktop window asks where once, then writes straight to that file, and the window keeps saving to it about two seconds after each change ("Autosaving to plan.gridline" shows beside the buttons, in red if a write fails). A Recent menu lists the last ten workbook files (Save as… is at its end), and Show in folder opens the file's location. Opening a file, from the dialog or the recent list, makes it the autosave file once you agree to replace the workbook. The list keeps file paths only, in the Gridline folder of your user configuration directory. In a browser these controls are hidden and the workbook stays in browser storage as before.
- Pivot limits and Top N: a pivot may have up to eight values (was five); a Cell limit setting (500, 1,000, 2,000 or 5,000) controls how many leaf cells Snowflake returns, with row and column totals bounded to match, and when the result is cut the banner says so and what to do (raise the limit, or filter). The ranking controls moved into a collapsed "Row ranking and filter" section, and the first row field has a Top 10 button that keeps the ten rows with the largest first value (click again to remove). The grouping API keeps its own 500 cap. Field limits (three rows, two columns, four combined) are unchanged: raising them needs timing measurements on a real warehouse first.
- Pivot worksheets: clicking Pivot on a data worksheet now inserts a new "Pivot" worksheet beside it, with the same source, filters, search and calculated columns, and opens the panel there; the data worksheet is left exactly as it was. Charts are built on the pivot worksheet. The banner's "Show detail rows" is now "Remove pivot", which turns the pivot worksheet back into a plain data view; drill-through still opens a detail worksheet. On a worksheet that already has a pivot or charts, Pivot edits in place.
- Pivot filters: a Filters section in the Pivot panel narrows the pivot without touching the worksheet's own filters. Pick a field, a condition and a value (text fields suggest common values from the warehouse), then Add; each filter is a chip you can remove, up to ten. Pivot filters are combined with the worksheet's filters by AND, run inside Snowflake in the same grouping query, are kept in the workbook file, shown as a count in the pivot banner, and carried into drill-through. Pivots without filters are saved exactly as before.
- Live pivot updates: the pivot re-runs about 0.7 s after each change in the Pivot panel (ticking a field, moving it, changing a value, a layout switch) and the panel stays open; a newer change replaces a run still in progress, and nothing runs when the draft already matches the pivot on screen or is incomplete. An "Update automatically" checkbox turns it off (the button then says Update); the choice is remembered on this computer. Sources of 100 million rows or more start with automatic updates off, with a hint, until you turn them on.
- Workbook files: Save writes the whole workbook (worksheets, sources, filters, pivots, formulas, edited cells, formats, calculated columns, charts) to a `.gridline` file, and Open replaces the open workbook with one (a confirmation first; the previous workbook is kept under a second storage key). You can also drop a `.gridline` file on the window. A file holds no query results and no credentials, and is re-queried as whoever opens it; a file from a newer version is refused with a clear message. In the desktop window the dialogs are native (the file capability is a small Go binding, `DesktopFiles`); in a browser, Save downloads and Open uses a file picker.
- Pivot display options, all worked out in the browser from the totals Snowflake already returns: each value can be shown as a share of the grand, row or column total; the grand total row, the grand total column and outer-row subtotals can each be switched off (a Layout section in the panel); and clicking the row heading sorts rows by label (ascending, descending, off). Label sort orders the rows already returned, so on a result cut at 500 rows it does not reach rows Snowflake left out; clicking a value's Total header still ranks in Snowflake and replaces the label sort.
- The pivot field list has a checkbox per field: ticking a number adds a Sum to Values and ticking anything else adds a row; unticking removes the field everywhere it is used. The Row and Column buttons stay for choosing an axis. Each value is now a line with a settings button that opens a dialog for the summary, column, number format and decimals.
- Pivots no longer need both axes: a pivot can have only row fields (one value column and a grand total row) or only column fields (a single Total row). Charts follow. A row ranking needs at least one row field and is dropped otherwise.
- `docs/archive/pivot-redesign.md`: a phased plan to turn Group and Pivot into one spreadsheet-style pivot (phases 1 and 2 are built).
- Date buckets in groups: a date column can be grouped by day, week, month, quarter or year (a picker next to the field in the Pivot panel). Snowflake runs it as `DATE_TRUNC` over the column; drilling into a bucket opens its rows with a date-range filter. Pivots take the same buckets: a date field in the Pivot panel has the same picker, before and after it is placed on rows or columns, and a date column sits on a pivot once whatever its bucket.
- Show the SQL: a SQL button opens a read-only view of the statement Snowflake ran for what is on screen (rows, a group, or a pivot), with its values inlined so it can be pasted into another editor, plus the query ID, time and warehouse, and a Copy button. The browser still never sends SQL; the server reports it with each result. Demo data has no SQL and says so.
- Find a table by typing: the table picker has a search box over every table and view in every database you can see (all words must match; exact and prefix names rank first). It searches up to 40 databases in parallel with a time limit and says when it did not cover them all (`GET /api/v1/source-search`). With the box empty it lists the tables you opened recently on this connection (up to 8, remembered per connection in the browser, names only).
- Reconnect on launch: the app remembers the saved connection you used last (a profile name in a `last-connection` file beside the saved connections, never a secret). On the next launch it reconnects automatically when that connection signs in silently (key pair or access token from the keychain), showing "Reconnecting to ...". Single sign-on and password connections are offered as a "last used" card that comes first instead of starting a browser or needing an MFA code unasked. Disconnecting clears it, a deleted connection is never offered, and a failed attempt is explained once and not retried in a loop this session.
- A welcome card on first run (demo mode, one worksheet, no table chosen yet): connect, or explore the demo data. When saved connections exist it lists them as one-click cards (name, user at account, sign-in method) that connect with the keychain's secrets or open your browser for single sign-on, and shows as a slim reconnect card above a worksheet until dismissed for the session.
- Compact rows (30 px) are the default, with a toolbar button for comfortable rows (43 px); the choice is remembered. Row height for virtual scrolling and the CSS row height change together.
- `docs/archive/desktop-audit.md` and `docs/archive/desktop-roadmap.md`.

### Changed
- Workbooks are kept in the browser's IndexedDB store instead of local storage, so a workbook as large as a workbook file (20 MB) can be opened and kept; a workbook saved by an earlier version moves over on first load.
- Closing the desktop window waits (up to three seconds) for pending saves to reach the workbook file.
- `scripts/test.ps1` now runs staticcheck and govulncheck like CI instead of skipping them when not installed (set `GRIDLINE_SKIP_VULNCHECK=1` offline).
- Group is now part of Pivot: the Group button and panel are gone, and a pivot with only row fields is the grouped view. Saved groupings in existing workbooks open as rows-only pivots (the workbook format is version 3; nothing is lost). Outer rows of a multi-level pivot show subtotals for counts, sums, minimums and maximums (averages stay blank on outer rows, and no subtotals are shown when the result was cut at 500 leaf rows).
- At 1180 px and wider, the connected-table strip and the cell-formatting bar share one row, giving the grid another 34 px (about 20 visible rows at 900 px). Narrower windows stack them as before.
- The status tiles (rows, query time, compute, freshness) are one thin line by default so the grid has more room; a Details toggle restores the cards and the choice is remembered.

### Removed
- The unused grouping endpoint `POST /api/v1/aggregate`; grouped views are rows-only pivots through `/api/v1/pivot`.

### Fixed
- Exporting a pivot as CSV no longer includes the expand and drill arrows in the row labels.
- The README's run and test commands contained stray control characters.

## 0.1.3 - 2026-12-04

### Added
- Freshness and cost stamps: a "Data freshness" tile shows how long ago the data on screen was read and, for a table, when it last changed (flagged when it changed after the read; a view reads current data each time). The Compute tile adds the warehouse size and an estimated cost for the last query and for the session (query time x the size's hourly credit rate; labelled an estimate because billing is per second with a one-minute minimum and the warehouse is shared). A new `GET /api/v1/source-info` reads the table's change time and the warehouse size (cached two minutes); a role that cannot see the size simply gets no cost estimate. The session tally is not saved with the workbook.
- Export all rows: an "Export all rows" button downloads every row the current
  search and filters select, in the current column order. A file-type picker
  offers CSV, Excel (.xlsx, at most 1,048,575 rows), Parquet (numbers as DOUBLE,
  everything else as text, Snappy-compressed, 20,000-row groups), JSON Lines and
  TSV. The row cap and time limit are settings
  (`GRIDLINE_EXPORT_MAX_ROWS`, default 1,000,000, ceiling 50,000,000;
  `GRIDLINE_EXPORT_MAX_MINUTES`, default 15). CSV is UTF-8 with a byte-order
  mark and CRLF line endings. The browser sends the same
  structured definition as the grid; the server validates it and returns a
  one-time, two-minute, per-person download link, then streams the rows from
  Snowflake straight to the file, so nothing is buffered in the server or the
  browser. Limits: 1,000,000 rows, 15 minutes, one running export per person and
  four overall. Text that begins with a formula character is prefixed with an
  apostrophe so spreadsheet programs do not run it. A failed stream ends the
  connection so a partial file is not mistaken for a whole one. Each export is
  written to the server log with the person, row count, and query id. The demo
  data exports at most 5,000 rows.
- Matching-row counts: while a search or filter applies, a "Matching rows" tile
  offers "Count matches". It runs one exact `COUNT` in Snowflake over the same
  validated definition as the grid (`POST /api/v1/matching-count`), shows the
  share of the table when the table count is known, and gives the filtered
  result its page total. The count is on request, cancelled and forgotten
  whenever the search, filters, calculated columns, worksheet or source change,
  and kept separate from the full-table count. Results are cached per person.
- Development Snowflake setup (`devtest/`) with a capped warehouse, live tests,
  and secret-leak guards (`scripts/check-secrets.mjs`).
- Per-person providers behind the handlers (not yet enabled by any setting).

## 0.1.2

### Fixed
- macOS desktop builds failed to link (missing UniformTypeIdentifiers framework).
  The release workflow passes it to the linker, and CI now builds the macOS
  desktop target on every pull request.
- A new worksheet no longer shows the previous worksheet's filter chips and
  banners while its source picker is open.
- The Columns panel's "Freeze through" label follows the selection while open.
- CSV file names collapse runs of hyphens and trim them from both ends.

### Changed
- Charts are drawn only while their pivot is showing, and sit side by side in a
  dock below the pivot instead of floating over it. Their width can be dragged;
  they can no longer be moved around.
  The dock collapses to a slim "Charts" bar to give the pivot the room back.
  Each chart card has a delete button.
- Grouped and pivot results hide the formula bar and format toolbar, which do
  not apply to them. The header tiles take less height.
- The filter panel shows "Group" and "Group match" only once a condition exists.
- Clicking a pivot Total header ranks the rows: largest first, smallest first,
  then off.
- The search box hint reads Ctrl K or Command K by platform.

### Removed
- Controls that had no behavior: the toolbar Sort button, Share, More options,
  Saved views, Query history, the placeholder avatar, and the static Live and
  Healthy labels. Sorting is from column headers.

## 0.1.1

### Changed
- The browser code is split into small, tested ES modules under `web/app/`;
  `web/app.js` is now only startup wiring. Behavior is unchanged.

### Fixed
- Formula suggestions highlight the first entry when they reappear after an
  empty list, so Enter and Tab work again.
- Dropping a pivot field onto another field on the same axis puts it at that
  position instead of moving it to the end.
- Chart labels, tooltips and tiles treat automatic decimals as "automatic"
  rather than zero decimals. Counts stay whole numbers.

## 0.1.0

First public release: a spreadsheet-style grid over very large Snowflake
tables with server-side paging, sorting, filtering, grouping, pivot tables,
charts, calculated columns, formulas and CSV export. Runs as a local web app or
a desktop app, with a built-in demo dataset and managed mode for hosted
deployments.
