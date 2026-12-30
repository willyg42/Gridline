# User guide

How Gridline's spreadsheet features work, in more detail than the
[README](../README.md). In the app, the ? button opens Help: **Start here**
(short steps for the first tasks), **Words used here** (the terms the app
uses) and **Keyboard shortcuts**; the `?` key (or Ctrl/Cmd+/) opens the
shortcuts directly.

Everything here works on governed Snowflake data without changing it: values
you type, formulas and formats are kept in your workbook, never written back to
the source table.

## Browsing a table

- Choose a table by typing part of its name, or pick a recent one. Tables and
  views do not need a primary key.
- The demo data has two tables. **RESTAURANT_PERFORMANCE** holds 1.2 billion
  sales rows. **SALES_TARGETS** is a small planning table: each region's target
  sales and transactions for each month the sales cover. Opened on its own,
  SALES_TARGETS browses, sorts, filters, pivots, exports and schedules like
  any table. Column statistics, whole-column totals, unique rows and find
  cover only the large table, and say so. The demo costs nothing: the header
  says *Demo data · no charge*, and very large reads there go ahead without the
  question asked on your own Snowflake account.
- F6 moves focus to the next part of the page: the header (File, Help,
  Connect), the toolbar, the formula bar, the grid (or the table picker of a
  new worksheet), the charts under a pivot, an open side panel, the sheet tabs and the status bar (zoom and paging);
  Shift+F6 goes back. Over an out-of-date pivot it stops at **Update** too.
  From the line of figures it goes to the toolbar. Inside the grid, a pivot's
  too, Tab and the arrows keep moving between cells. Where a browser keeps F6 for itself, the command palette's
  **Go to the next part of the page** does the same. The side panel is
  whichever is open: Columns, Filter, Pivot, Conditional formatting, or the
  settings for a chart or a calculated column. Running a panel's command from
  the palette while it is open goes to it.
- In a right-click menu, type the start of an item's name to go to it (`sort l`
  for **Sort largest to smallest**), then press Enter.
- In the pivot panel the field list is one Tab stop. Up and Down move from
  field to field, Left and Right between a field's tick, grouping, **Row**,
  **Column** and menu, and Home and End go to the first and last field. Focus
  stays where it was after you add a field. Ctrl+Enter applies the pivot. On
  the pivot itself, Alt+Down opens the panel at a filter on the cell's field.
- The grid shows 100, 250 or 500 rows at a time and loads more as you scroll.
  Only those rows are fetched; the rest stay in Snowflake.
- **Columns** lets you search, hide, reorder (drag, or Alt+↑ and Alt+↓ on a
  column in the list; a column heading's right-click menu also has **Move
  column left** and **Move column right**, past hidden columns and within the
  frozen ones), resize and freeze columns (up to
  12 frozen), and restore the default layout. Enter in its search goes to the
  first matching column on the sheet, on the row you are on, and Shift+Enter
  to the next one; the panel stays open. Drag a column heading's right
  edge to resize it; double-click the edge to fit the column to its heading and
  the values on screen, or right-click the
  heading › **Fit column width**. Ctrl+Z undoes either. A number or date that
  does not fit its column shows as `#####`, never cut short; hover the cell or
  look at the formula bar for its value. A column the window's edge cuts is not
  marked: scroll to read it. Text that does not fit ends in "…"; on a blank
  sheet it runs on over the empty cells to its right. A
  blank sheet's column widens by itself for a number typed or worked out in it,
  unless you have set its width.
- A column's filter button, or Alt+Down on one of its cells, lists its values
  with their row counts. Tick the
  ones to keep and apply. The list shows the 100 most common; search to find
  others, and your ticks stay while you search. With nothing ticked, pressing
  Enter after a search keeps the values it lists (type `Southeast`, press
  Enter). Down goes from the search box into the list, which is one Tab stop:
  the arrows, Home, End or a value's first letters move through it, and Space
  ticks. Up to 500 can be ticked. On an
  amount (a number, currency or percent column) it starts on **Greater than**
  with a box for the amount instead; pick **Is one of** to tick values.
- **Filter** also builds conditions by column type: text, ranges, blanks and
  relative dates, grouped with All or Any. A date column's
  filter opens on **Years and months**, latest first with their rows: tick a
  year or some of its months. Months in a row are kept as one *Between*
  condition, months apart as one each under *Any of*, and opening the filter
  again shows them ticked. The list holds the latest 480 months, and rows
  without a date are found with **Is blank**. A pivot's own filters have the
  conditions, without the ticks. Relative dates are Today, Yesterday, This week or Last calendar week (weeks
  start on Monday), and the same for month, quarter and year, Year to date, and Last N days,
  weeks or months, counted from the warehouse's current date, so a saved
  filter moves on with the calendar. *Last calendar month* is the month before
  today's, even where the data ends earlier; the last month the data covers in
  full is what a pivot calls the *latest whole month*. Last N weeks and Last N months are whole
  ones before this one (in December, *Last 2 months* is October and November);
  Last N days ends today, counting today. The same conditions are in a pivot's
  filters, and a schedule works them out again at each run.
  **Day of week is** and **Month of year is** keep every Monday or every
  January, whatever the year. A relative date's chip says which dates it covers today
  (*Business date Last calendar quarter (Jul 1 – Sep 30, 2026)*). Click a filter chip to
  edit it. Amounts can be typed as you would in a cell: `30%`, `1,250`,
  `$1,250.50` or `(40)`; in a percent column every number is a percentage, so
  `22` means 22%. A chip shows an amount as its column does (*Net sales Greater
  than $35,000*, *Labor % Less than 22%*), and text that isn't a number is
  refused with a note.
- **Views** keeps the sort, filters, search, unique rows and hidden columns
  on screen under a name (choosing a view hides its columns again, so a
  *No pay* view leaves pay out of sight however it was shown since; a view
  saved before views kept columns leaves them as they are), so one worksheet can hold several ways of looking at its table
  (*Southeast DM*, *Over 30% labor*, *Last week*). **Save current view…** names
  it; choosing a view from the menu reads its rows, as any sort or filter
  change does, and Ctrl+Z goes back. The button shows the view on screen (a
  long name is cut short, with the whole name on hover, so the buttons beside
  it stay put), and goes back to *Views* when you change the rows. **Update** saves what is on
  screen into the view, and **Rename** and **Delete** (with Undo) manage it;
  **Show all rows** clears the sort, filters and search. A table keeps up to 20
  views, saved with the workbook and copied when its worksheet is duplicated.
  The column layout and pivot are not part of a view. A calculated column made
  later is left out of the views saved before it, also when one of them is
  scheduled; a message says so, the menu says *without Share of dept, made
  since*, and **Update** adds it.
- Right-click a cell, row number or column header for a menu: cut, copy, paste
  and clear; filter by that cell's value; sort, hide or freeze the column; its
  totals; and calculated columns. A header's **Filter this column…** opens the
  filter on it, calculated columns included when Snowflake works out their
  formula. The menu key or Shift+F10 opens it for the active cell.
- Click a column heading to select the column; Shift+click or drag across
  headings to select several. Ctrl+Space selects the active cell's column and
  Shift+Space its row.
- Hold Ctrl (Cmd on a Mac) to select separate areas: Ctrl+click or Ctrl+drag
  adds cells, row numbers or column headings to what is selected, and
  Ctrl+click on something selected takes it out. (One cell cannot be taken out
  of a whole column: Ctrl+click the heading.) The last area holds the active
  cell, and Shift extends it. A plain click or an arrow key goes back to one
  area. From the keyboard, press **Shift+F8**, move to the next cells and hold
  Shift to select more of them; press it again before each further area, and
  Escape to finish. Up to 500 areas can be selected.
  - Formats, Delete, Ctrl+Enter, hiding columns, column widths and the status
    bar take every area; a cell in two areas counts once.
  - Copy puts areas over the same rows, or the same columns, side by side.
    Other mixes are refused with a message.
  - **Chart** takes columns over the same rows, such as Region and Net sales
    with others between them.
  - Cut, Paste, Fill, column groups and names need one block and say so.
  - A pivot's own cells are selected as one block.
- To sort, open the column's filter (funnel) panel and choose a direction (A to Z, Smallest
  to largest, Oldest to newest, or the reverse), or right-click the heading.
  Shift+click a direction to add the column to the sort, up to four columns:
  later columns settle ties in the earlier ones, and the headings are numbered
  1, 2, 3 and 4. A plain click goes back to one column. Sorting, filtering and
  search all run in Snowflake over the whole table.
- The sort shows as chips beside the filter chips, above the grid: click a chip
  to reverse that column, or its × to remove it from the sort.
- **Custom order** sorts a text column in the order you give, such as Low, Mid,
  High. Right-click the heading (or open its filter panel) and choose **Custom
  order…**, then drag the values, or move them with the arrow buttons or
  Alt+↑ and Alt+↓, and choose **Sort**. The order is saved with the workbook,
  is the same on every sheet of that table, and applies to the grid's sort (Z
  to A reverses it), pivot rows and columns and their charts, the SORT of a
  list formula, exports and scheduled sends. Values you did not list, and
  blanks, sort after the listed ones. A column whose values are all days of the
  week or month names sorts in calendar order on its own; **Sort A to Z
  instead** puts it back. The dialog lists up to 100 values, the most common
  ones when there are more. A restricted column's values are never listed, and
  its order is not saved.
- Where columns are hidden, a blue notch sits on the edge of the next heading
  (or the last one); hover it to see which, and click it to show them again.
  The column count says how many are hidden. Number headings are right-aligned
  over their values.
- **Group columns** to collapse and expand them together: select the columns
  (their headings or letters) and press **Alt+Shift+→**, or right-click a
  heading and choose **Group columns**. A bracket above the headings spans the
  group; its **−** collapses it, hiding its columns (Snowflake stops reading
  them), and a **+** on the next heading (or, for a group at the end, the one
  before it) expands it again. Tab to a − or + and press Enter or Space, or use
  **Collapse the active column's group** and **Expand the group beside the
  active column** in the command palette. Groups nest, up to four levels; the
  numbered buttons in the corner show the outline to a level (**1** collapses
  every group, the highest number expands them all). **Alt+Shift+←** or
  **Ungroup columns** takes the selected columns out of their innermost group,
  splitting it if they were in its middle, and **Clear the column outline** (in
  the command palette) removes every group. Grouping and ungrouping never hide
  or show a column; a column you hid by hand stays hidden until its group is
  expanded, and showing a column of a collapsed group opens the group. Frozen
  columns in a collapsed group are frozen again when it opens. Dragging a
  column into the middle of an open group adds it to the group, and dragging it
  away takes it out. Groups are saved with the worksheet and undo with Ctrl+Z.
- **Rows available** is the size of the whole table. While a search or filter
  applies, **Matching rows** counts the rows it selects when you ask. The line
  of figures stays on one line, shortening its details, so the toolbar below
  it does not move when Matching rows appears. A count
  already made for the same search and filters comes back by itself after a
  reload, or when you return to that filter, without running again (until the
  app is restarted); **Recount** asks Snowflake again. An exact count the app already has is shown without
  asking: when every matching row is loaded (the last row's number), or when
  the column profile has counted the rows of the same search and filters;
  hover the number to see where it came from. Adding or changing a calculated column keeps the count
  unless a filter, the search or Unique rows reads it. While it counts, the
  button reads **Stop**: pressing it cancels the query in Snowflake. A page
  of rows or a pivot that takes more than a moment shows **Cancel** (or press
  Escape) in its loading status, and the rows you had stay on screen.
- Select a column (its heading or its letter), then **Column
  statistics** in the footer. Snowflake counts its rows, blanks and distinct
  values (an estimate on large tables) and finds its minimum and maximum, over
  the current search and filters. Numbers and dates get a ten-bar
  distribution, each bar with both ends of its band; text gets its ten most
  common values. If you pick another
  column or change the search or filters, press **Compute** to update.
- A column of numbers also gets its **Sum**, **Average**, **Median** and **25th**
  and **75th percentile** there (the median and the percentiles are estimates on
  Snowflake, marked ≈). When the
  table has more rows than are loaded, the button reads **Total all rows**,
  and its answer also replaces the loaded-rows figures in the status bar;
  selecting the column again, sorting, or coming back from another sheet
  reuses it rather than reading the table again, until the search, the filters
  or a calculated column it depends on changes, or you choose Refresh.
  Once the status bar shows the whole column's total, the button reads
  **Column statistics** again.
- **Check against a figure.** Below a number column's summary, type the total
  you expect from your source system (commas, a currency sign or brackets for a
  negative are fine). The panel says whether the sum matches or how far off it
  is, to the cent. With a search or filters on, **Also total the whole table**
  adds the whole-table sum and compares that as well. The figure you type is
  kept only while the page is open.
- **Ctrl+F** finds text in the table: Enter goes to the next match and
  Shift+Enter to the previous. The rows loaded on screen come first, and on a
  table that goes on past them the count says which rows it is of
  (*2 of 42 in rows 1–250*) with a **Search whole table** button; past them,
  Enter asks Snowflake for the next matching row of the whole result, in your
  sort and filters, and goes there, starting again from the top (or bottom)
  once. One press reads up to 100,000 rows; if none of them match it says so,
  and Enter keeps looking. It matches the columns on screen, ignoring case. To
  show only the matching rows, use the search box (Ctrl+K) instead: it keeps
  the rows with a value that contains what you type, and the arrow beside it
  says which columns it reads (every column of the demo data; in Snowflake the
  table's first eight text columns, or those your administrator set) and lets
  you choose others. On a pivot
  it goes through the pivot's own cells: a label, or an amount as it is shown.
- **Restrict column in this workbook…** (right-click a column heading) keeps a sensitive column,
  such as pay, from being shown or summed by accident. The column is hidden and
  left out of the pivot field and value lists, the filter column list, the
  search, formula suggestions and exports. A grey marker between the headings
  shows where it was, so the letters' jump is explained; clicking it opens
  Columns, where only **Lift** shows it again. A filter that already used it
  keeps working. Every pivot that uses it as a field or a value loses it and
  keeps its other fields and values. A pivot of only that value shows Count of
  Rows instead, and one with no other row or column field asks you to choose
  another. The Restrict dialog names each of those pivots by its sheet and says
  what it will show, and the bar above the pivot goes on saying so (*Shows
  Count of Rows instead of Sum of Pay*, *Without Pay band (restricted)*). Restricting is one step for Ctrl+Z, on
  every sheet it changed: undoing it, or lifting the restriction, gives the
  pivots back their values, fields, sort and chart settings. A pivot you
  changed since stays as it is, and the message says so. Where pivots wait for
  **Update**, the sheet says the restriction is why, and shows no figures until
  then. A calculated column built from it keeps working too,
  and the Columns panel and its heading (**fx·R**) say it is built from a restricted column; while you
  type a formula that reads one (`=[Pay]*1`, or through another calculated
  column), the line under it says so, and tells a formula that gives back the
  column's own values, or lets them be worked back, from one that shows only a
  rank, a band or a total. Saving a column, or an edit, that reads a restricted
  column it did not read before then offers **Save and restrict**, which adds
  it hidden and left out of files as the column itself is, or **Save
  anyway**. A file's
  Provenance names such a column without its formula (*Formula left out:
  built from a restricted column*), so a pay band's cut-offs do not travel
  with the file. A scheduled export keeps the view or pivot as it was when it
  was scheduled, so the Restrict dialog names the schedules that still send
  the column, with **Take it out of … too** ticked, which names the calculated
  columns built from it that go as well: it removes them all from the views and
  pivots those schedules send, from their next run. Columns built from another
  restricted column stay. The dialog also lists the formulas on
  any sheet that read the column and become #REF! until it is back, and those that
  read a column built from it and keep their figures (their tooltip and the line
  beside the formula bar say so), and says how
  many files a schedule already wrote with it (no file is changed). It says what
  goes with the column, such as a
  Top N, and names the schedules that only filter, sort, search or match two
  tables by the column: that stays, and their files say so. Left unticked, the
  schedule goes on sending it, its card, file and email say so (*Uses
  restricted columns*), and the query history records that it was left in.
  Undoing or lifting the restriction changes no schedule by itself: the message
  names those that still leave the column out, with **Put it back**. Each such
  schedule's card says so too, with its own **Put it back**, whichever sheet is
  showing and also after a reload. It asks first, naming who receives the
  values, and a pack with several sheets leaving the column out can put it back
  on all of them at once. Until then each run's email says the column is still
  left out. When a sheet of a schedule would lose its only
  row or column field, the dialog says which and offers to leave that sheet out
  (or to pause a schedule that has nothing else) until the restriction is
  lifted and you put it back: lifting alone sends nothing again. The card says
  what each sheet lost, naming the restricted column. A view or
  pivot that you schedule, add to a schedule or put in place of the scheduled
  one asks first when it would begin to send a restricted column or one built
  from it: **Leave it out** or **Send it too**. The restriction is saved with the workbook and covers the table on every sheet:
  each sheet of the same table restricts it too, and a new sheet of that table
  neither offers it in its column list nor shows its sample values. To show
  the column again, choose **Lift** beside it in the Columns panel (on any of
  those sheets, which lifts it on all), then show it. A restriction is not access control:
  anyone who can open the workbook can lift it. To protect data, use the
  table's policies in Snowflake.
- **Restrict … for everyone…** (the same menu) restricts a column of the table
  itself, not only of this workbook. Nobody can then read it through Gridline, in
  any workbook: grid, pivot, filter, formula, total, lookup, file, scheduled
  email or report sheet. A notice over the table names the columns, and its
  **Details** (also File › Restricted for everyone…) lists who changed what and
  lifts a rule. On your own computer you may set these; on a hosted Gridline only
  the data stewards its operator named. Before you confirm, the dialog names the
  scheduled exports that use the column (everybody's, with who made each), and
  takes an optional reason: with an audit log it is kept there, and on your own
  computer it is shown beside the rule. It governs Gridline only, not Snowflake:
  anyone Snowflake gives the column can still read it there, views and copies of
  the table are not covered, a calculated column built from it is left out with
  it (and a formula that reads that column shows #REF!) until the rule is lifted,
  and files already sent are not recalled. There is no table-wide rule for hiding
  small groups. A lifted column comes back where it was. The audit log of a
  scheduled run lists the columns it sent, and apart from them those a rule kept
  back and who set it.
- **Unique rows** (at the foot of the Columns panel) shows each combination of
  the visible columns once, with a **Rows** column saying how many rows it
  stands for, most first. Hide columns to choose what to group by: Region and
  Status alone give one row per pair. Snowflake does the grouping; the table is
  not changed. While the table's key is shown (Order ID in the demo, or the
  key columns set for a Snowflake table's seek paging), every row is already
  its own: a message says so at once, without reading the table, and its
  **Hide Order ID** button hides the key and shows the unique rows of the
  other columns. While another column whose values never repeat is shown,
  each row is its own combination, standing for 1 row, and a message says there
  are no duplicates on the shown columns. If the combinations
  cannot be shown (the demo groups a few columns at a time), the grid keeps
  every row and one message says why. The search and filters choose rows before they are grouped, and a
  filter on Rows (for example Rows greater than 1, to find duplicates) chooses
  combinations. Sort, find, totals and exports work on the combinations; pivots,
  charts and column statistics still read every row. The tile beside the table's
  row count counts the combinations. On a table of more than 100 million rows it
  asks first, as other whole-table reads do. While it is on, the Columns button
  is underlined, and the command palette lists Unique rows as On; untick it to
  show every row.
- The ◐ button at the top right switches between the system's light or dark
  setting, light and dark. Chart and conditional-format colors are chosen to read
  on either.

### Jumping to a row or cell

The name box takes a row number, a cell such as `B1000001`, whole columns such as
`C:C`, a range such as
`A1000248:C1000255`, a defined name (see Editing and formulas), or a
column's name such as `Net sales`, which goes to that column in the current
row. The start of a name, or of one of its words, is enough (`transac` for
Transactions); Go To suggests the names as you type, and the command palette
lists *Go to column …* for the columns what you type matches. A range
longer than the grid can hold, such as `E2:E5000000`, is selected as with
Ctrl+Shift+Down, and the summary under the grid totals it. Ctrl/Cmd+G opens Go To. Gridline fetches only the rows
around the destination. Very deep jumps can take longer, and Back and Forward
remember up to 50 positions per worksheet.

**Go To Special** (Special… in the Go To dialog, or the command palette)
selects every blank cell, typed value, formula or error among the loaded rows,
or only within the selection when it covers more than one cell. The cells are
selected on their own, without the cells between them, and the summary says how
many. Delete clears them, the formatting buttons format them, and typing a
value or formula and pressing Ctrl+Enter puts it into each of them, with a
formula's references moving with each cell. Copy, paste, fill and AutoSum need
one block of cells and say so. Moving the active cell goes back to an ordinary
selection. Up to 10,000 cells are selected at a time.

The scrollbar beside the grid stands for the whole table, not only the loaded
rows. Drag its thumb to any row; the label says which, and the rows are read
when you let go. A faint band marks the rows already loaded, which scroll
without waiting. Until the exact count arrives, the scrollbar uses the
estimate, and says "about". A filtered view uses it once you count its
matching rows; before that the scrollbar spans the loaded rows. Ctrl+End goes
to the table's last row once the rows are counted; under a search or filters
it counts the matching rows first (Stop is on the Matching rows tile) and then
goes to the last of them.

Ctrl with an arrow goes to the edge of the data: the last filled cell before a
blank, or across blanks to the next filled cell. When the run reaches the end of
the loaded rows, Snowflake is asked where it ends in the whole result, with your
sort, filters and search, so Ctrl+Down stops at the same cell it would if every
row were on screen. A column with no blanks goes straight to the last row. One
press reads up to 100,000 more rows; if the run goes on past them, it stops
there and says so, and pressing again continues. On a demo view that is
filtered or searched, Ctrl+Up goes to the first row and Ctrl+Down to the last
once the rows are counted.

Add Shift to select as you go: Ctrl+Shift+Down selects from the current cell to
the end of the data, even when that is a billion rows away, and Ctrl+Shift+End
and Ctrl+Shift+Home select to the table's last or first row. The name box shows
the whole range (`F2:F1248395172`), and the summary under the grid totals
exactly those rows in Snowflake: count, sum, average, minimum and maximum, in
your sort, filters and search. On a table of more than 100 million rows it
covers the loaded rows until you have agreed once to read the whole table, as
for a selected column. Shift and an arrow then move the far end of the
selection. Copying reads the rows it needs first, up to its limit; clearing and
formatting act on rows the grid can hold (see Editing and formulas).

## Editing and formulas

Select a cell and start typing to replace it, type `=` to start a formula, or
press `F2` to edit what is there; the editing happens in the formula bar.
Text from an input method (Japanese, Chinese or Korean, or an on-screen
keyboard) replaces the cell the same way.
A calculated column's cell shows the column's formula. Changing it there and
pressing Enter opens the column's settings with the new formula, to save for
every row; a plain value goes over the one cell.
A value typed over a table's cell stays in the workbook; Snowflake's table is
unchanged, which a message says the first time. Its tooltip gives Snowflake's own value, and right-click ›
**Restore Snowflake value** shows that value again (Ctrl+Z brings the typing
back).
Typing a function name suggests functions with signatures, examples and
checks; Tab or Enter inserts one. Enter commits and moves down (Shift+Enter
up), Tab commits and moves right (Shift+Tab left), and Escape cancels. After
typing across a row with Tab, Enter goes to the next row under the cell where
the Tabs began, so a table can be typed row by row.
Ctrl+Enter puts the entry into every selected cell and keeps the selection; on
the grid, without typing, it copies the active cell into the rest of the
selection.

- Cell formulas work on the rows currently loaded. They support cell references,
  ranges, parentheses, comparisons, `+`, `-`, `*`, `/`, `^`, `&`, aggregates,
  conditionals, logical, text and basic date functions.
- A whole-column reference such as `=SUM(F:F)` covers every row of the table,
  in your filters and search: SUM, AVERAGE, MIN, MAX and COUNT take `F:F` or
  `F:H`, and Snowflake adds them up (the cell shows *Loading…* for a moment).
  Values you typed over in the grid are not included, and the line beside the
  formula bar and the cell's tooltip say so. When a filter or a search leaves
  rows out, they also say which rows the total covers: *42 of 78 rows:
  filtered on this sheet*. The status bar says the same beside a selected
  column's total (*Excludes 1 typed value*). (The status bar's summary
  of loaded cells does include them, and says how many: *Includes 1 typed
  value*; so does the tooltip of a formula that totals a range.) On a table of more than
  100 million rows the formula asks before the first whole-table read
  (**Read the whole table?**; not on the demo data, which costs nothing), naming the warehouse it runs on and its credits
  an hour. With a filter or search on it asks **Read the matching rows?**
  instead, giving the number of matching rows once they are counted, and noting
  that Snowflake may read the whole table to find them; a whole-table total
  leaves the filters aside and asks about the whole table. The question opens
  with Cancel focused, so a key pressed on after typing never agrees to the
  read. Cancel and it shows `#BLOCKED!` rather than a total of only the
  loaded rows; **Ask again** beside the formula bar (or typing the formula in
  again) asks once more. Agreeing covers
  that kind of read of that table until you close the browser tab (a reload
  keeps it), and the question says which: whole-column formulas, a selected
  column (its statistics, Total all rows and the selection's summary), colour
  rules that rank, Unique rows, pivots, **Count matches** (also when
  Ctrl+End counts for you), or a filter's list of values each ask on their
  own. Sorting and searching do not ask: a line beside them says about how many
  rows they can read, unless a filter already narrows the table.
  A column's filter menu opens without a question: sort, or type a value with
  Equals or Contains. For **Is one of**, **List values…** (or Down arrow in the
  box) asks and then lists the values to tick. Once you agree to counts, each
  new search or filter on that table is counted by itself. A pivot asks
  when you first apply one to the table. Changing, sorting, collapsing or
  refreshing it after that does not ask again; Cancel leaves the pivot panel
  open and builds nothing. Agreeing to a selected column's statistics or
  totals under a search or filters covers that many rows (or, before they
  are counted, that search and those filters): a larger read, such as the
  whole table once the search is cleared, asks again, and until then the
  status bar keeps to the loaded rows. Tick **Don't ask again
  for any read of this table until this tab is closed** to agree to all of them
  at once. When an agreed formula reads the whole table again by itself, after
  a filter or a calculated column changes, a message says so.
  For a calculated column worked out in the browser, `F:F` covers the loaded
  rows. Copying the formula sideways moves the columns (`$F:$F` stays put).
- A range that runs past the loaded rows, such as `=SUM(F2:F5000000)`, is
  added up by Snowflake over exactly those rows of the result, in its sort,
  filters and search, for SUM, AVERAGE, MIN, MAX and COUNT. Where the rows have
  no fixed order (see **Total selected rows** below) it shows `#REF!` instead.
  Other functions read a range from the loaded rows.
- Names stand for cells, ranges or whole columns. Select the cells, type a
  name such as `Sales` into the name box and press Enter; then `=SUM(Sales)`
  works like `=SUM($F$2:$F$500)`. A name can cover a whole column (select its
  heading first) or a selection made with Ctrl+Shift+Down, which Snowflake
  totals. Type a name into the name box, or pick it from the list under it, to
  select its cells again. A name starts with a letter or underscore, has only
  letters, digits and underscores, and can't look like a cell such as `Q1`.
  Names belong to their worksheet and are saved with the workbook.
- Formulas and names keep to their columns. Hide, show or move a column and
  the letters in your formulas change to match: `=SUM(F:F)` becomes
  `=SUM(E:E)` when a column before it is hidden. A hidden column still counts:
  a formula or name that reads it goes on working, the column takes a letter
  after the last one shown (`=SUM(H:H)`), and the formula's note says so. Show
  the column again and the letters come back as they were. A **restricted**
  column is the exception: a formula that reads it shows `#REF!`. References to another worksheet's columns follow that sheet's columns
  the same way: hide Order ID on Worksheet 1 and `=SUM('Worksheet 1'!E:E)`
  (Net sales) becomes `=SUM('Worksheet 1'!D:D)`, still Net sales. A formula learns the other
  sheet's columns once that sheet has been opened this session.
- The Name Manager (Ctrl+F3, or Name Manager in the command palette) lists the
  worksheet's names: add one, change what it refers to, rename it (formulas
  that use it follow), go to it, or delete it. A formula using a name that
  does not exist shows `#NAME?` until the name is defined. Changes to names
  are not undone with Ctrl+Z.
- **COUNTIF**, **SUMIF** and **AVERAGEIF** count, add up or average the rows
  that meet a condition: `=COUNTIF(H:H, "Open")`, `=SUMIF(C:C, "West", E:E)`.
  The condition is text to match (ignoring case; `*` and `?` are wildcards,
  `~*` a literal star), a comparison such as `">1000"` or `"<>Closed"`, `""`
  for blank or `"<>"` for not blank. With whole columns they cover every row of
  the table, worked out in Snowflake; with ranges such as `C2:C40`, the loaded
  cells.
- **COUNTIFS**, **SUMIFS** and **AVERAGEIFS** take several range and condition
  pairs and keep only the rows that meet them all:
  `=SUMIFS(E:E, C:C, "West", H:H, "Open")`. The range to add or average comes
  first. The ranges are all whole columns or all the same size.
- One condition may be several values, as a range of cells (`A10:A15`), a
  spilled list (`C1#`) or typed as `{"West","East"}`. As the whole formula on a
  blank sheet, `=SUMIFS(E:E, C:C, C1#)` gives one figure for each value, listed
  down the cells below (across, for a condition typed across a row); SUMIF,
  COUNTIF, COUNTIFS, AVERAGEIF, AVERAGEIFS, MAXIFS and MINIFS do the same, for
  up to 500 values. Put SUM (or MAX, AVERAGE and the like) around it for one
  figure of them all, as `=SUM(SUMIFS(E:E, C:C, {"West","East"}))`. Anywhere
  else a cell holds one value and shows `#VALUE!`. A scheduled sheet takes a
  range of its cells or `C1#` too, not `{…}`. A range given where one value is taken, such as
  `=LEN(A1:A3)`, is `#VALUE!` too.
- **MAXIFS** and **MINIFS** give the largest or smallest value whose row meets
  every condition, written as for SUMIFS: `=MAXIFS(E:E, C:C, "West")`. With no
  number meeting them they are 0.
- **XLOOKUP**, **VLOOKUP** and **MATCH** find a value and return what is beside
  it: `=XLOOKUP("ORD-0000000042", A:A, E:E)`,
  `=VLOOKUP("ORD-0000000042", A:H, 5, FALSE)`, `=MATCH("West", C2:C40, 0)`.
  Text matches ignoring case. With whole columns, XLOOKUP and VLOOKUP search
  every row in the filters and search on screen, in Snowflake, and return the
  first match in the order on screen; sort the table if several rows match and
  the first one matters. Across the whole table VLOOKUP needs FALSE (an exact
  match). MATCH and **XMATCH** (which matches exactly unless told
  otherwise) give a position within ranges. Over a whole column,
  `=MATCH("West", C:C, 0)` or `=XMATCH("West", C:C)` gives the row's place,
  counted from 1 in the order on screen. A table whose rows are in no fixed
  order has no places, so the cell says to sort that sheet first;
  `=ISNUMBER(MATCH("West", C:C, 0))`, which only asks whether the value is
  there, works either way. The demo numbers its large table only in its own
  order, unfiltered. **HLOOKUP** searches the first row of a range of cells and
  returns the value in another row of that column. XLOOKUP finds exact matches from
  the first row down; its match and search modes for the next smaller or larger
  value, wildcards or the last match show `#VALUE!`, and selecting the cell says
  so. No match shows `#N/A`, or XLOOKUP's fourth argument, and only when every
  row was searched: a lookup that failed, or that could not cover every row,
  shows `#VALUE!` with the reason. A lookup filled down a list goes to Snowflake
  as one query for up to 500 values, and SUMIFS, COUNTIFS and the like that add
  up the same column as one for up to 100 totals; Query history lists the query
  once and says how many values it was for.
- **INDEX** returns the value at a row (and column) of a range, counted from 1:
  `=INDEX(E2:E40, MATCH("R1042", D2:D40, 0))`. With whole columns,
  `=INDEX(E:E, MATCH("ORD-0000000042", A:A, 0))` searches every row as XLOOKUP
  does, and `=INDEX(E:E, 5)` is the cell E5. Here MATCH needs 0 (an exact
  match) as its last argument.
- **COUNTUNIQUE** counts the different values of a range or a whole column:
  `=COUNTUNIQUE(C:C)`, or `=COUNTA(UNIQUE(C:C))`. Blanks are not counted, and
  text differs by any letter, capitals included. A whole column covers every
  row, counted exactly by Snowflake, one column at a time.
- Ctrl/Cmd+C copies the selected cells (numbers as plain numbers, without
  headings). Pasted into a spreadsheet, a number also brings the format it is
  shown in (dollars, percent, decimals). **Copy with headers** in the right-click menu adds a first line
  of the columns' names. **Copy as shown**, there and in the command palette,
  copies the text the cells show ($704.9M) for a message or slides, and **Copy
  as shown with headers** puts the columns' names above it. In a
  pivot, the first Escape after a copy keeps the selection; the next one goes
  back to one cell.
- Paste tabular data with Ctrl/Cmd+V. It goes straight in and one undo takes it
  back. Over a table, a paste of several cells that would replace something you
  typed, a value or a formula, first shows a preview and says how many cells it
  replaces. Cells copied in Gridline bring their
  formulas, with references moved, and their formats: a table's money and
  percentage columns stay money and percentages on a blank sheet. Pasted here,
  cells copied with headers bring the names as their first row.
- **Paste Special** (Ctrl/Cmd+Alt+V, or **Paste special…** in the right-click
  menu) chooses what to paste: **All**, **Values** (what the cells show,
  without formulas or formats), **Formulas** (keeping the formats already
  there) or **Formats** (keeping the contents already there). **Transpose**
  turns the copied rows into columns, and **Skip blanks** leaves a cell as it
  is where the copied cell was blank. Text copied from another app pastes as
  values; formats need cells copied in Gridline. Where the browser does not
  allow reading the clipboard, Paste Special uses the last cells copied in
  Gridline. One undo takes back the whole paste.
- Delete or Backspace clears a selection. Drag the fill handle at the
  selection's lower-right corner in any direction to copy values or formulas;
  two numbers or dates in a row extend as a series. Ctrl/Cmd+D fills down and
  Ctrl/Cmd+R fills right.
- Ctrl/Cmd+Z undoes and Ctrl/Cmd+Y redoes, from any part of the page but a box
  you are typing in. Each worksheet has its own steps: with none left on this
  one, a message says which sheet the last change was on, and **Undo it** goes
  there and undoes it. A message names the cells changed (Cell edit undone in
  E3), and they become the selection. One action can change up to 10,000
  cells within the loaded rows. Adding, changing, moving, deleting or clearing
  conditional formatting rules, deleting a chart and renaming the connected
  table are each one step too.
- The sheet tabs keep their room whatever cells are selected; a whole column's
  **Column statistics** button takes a little of it. Figures that do not fit
  beside them are under **More**, by mouse or keyboard, and in the tooltip.
- The status bar shows Count, Sum, Average, Min and Max for the selection, in
  the cells' own number format (currency, percent, decimals or a format code)
  when they all share one; a mix of formats shows plain numbers, to 15
  significant digits as the cells keep them (Copy does the same, so `=0.1+0.2`
  copies as 0.3).
  Select whole columns (click a column letter, or Ctrl+Space) and it covers
  every row, in your filters and search: it starts with **All 5,000,000 rows**
  once Snowflake has worked it out, usually in a moment. A table of more than
  100 million rows asks once before the first whole-table read; until then, and
  for a cell range or a calculated column worked out in the browser, the bar
  covers the loaded rows and says **Loaded rows only**, with how many of the
  selected rows those are. Several whole columns are totalled together over
  every row; areas over different rows have no total beyond the loaded rows,
  and the bar says so.
  A selection keeps its first cell however far you scroll: click F5000, scroll
  to row 6,987 and Shift+click there to select F5000:F6987, or type a long range
  such as `E40000000:E40001000` in the name box. The name box shows a whole
  column as `F:F`, and takes that typed too. The grid still holds only the rows
  near the view, so Snowflake works out the exact figures over every selected
  row, in the order on screen, ties included: at once, or on a table of more than
  100 million rows after **Total selected rows** beside the figures and a yes.
  Sorting, filtering and searching keep them exact. A table with no row key set
  up that is not sorted, searched or filtered has no fixed order, so the rows
  Snowflake numbers 500 to 900 may not be those on screen: the bar keeps to the
  loaded rows and says **No exact total: the rows have no fixed order until you
  sort, search or filter**. A selection of every row is totalled all the same.
- Copy reads the selected rows that are not loaded first, up to 10,000 rows and
  100,000 cells at once, saying how far it is; Escape or **Cancel** stops it and
  leaves the clipboard as it was. A browser that does not let a page copy a
  moment after the key press says to press Ctrl+C once more. Past the limit Copy
  takes the loaded rows and says which; filter to fewer rows, or use **File ›
  Export all rows**. Fill, formats and Delete load a selection first when it is
  short enough for the grid to hold (1,250 rows at 250 a page), and past that say
  they changed nothing.

A value typed into a Snowflake column must suit it: a number column takes a
number, a percent column a percentage, and a date column a date, typed as
2026-10-27, 10/27/2026, 10/27/26, Oct 27, 2026 or 27 Oct 2026 and kept as
2026-10-27. Anything else is refused with a message, and the cell keeps its
value.

When a table has a verified row key, typed values follow their row through
sorts and filters. Otherwise they belong to a row's position under the current
sort and filter: if the table's data changes, or Snowflake returns an unsorted,
unfiltered table in another order, a typed value can end up beside a different
row. A formula that refers to a row that is not loaded shows `#REF!`.

### Formatting

Select cells to show them as numbers, currency, percentages, dates or plain
text, change decimal places and alignment, or clear formatting. Formatting
changes only how values look. Plain numbers show every decimal the value has,
and the numbers of a column or a pivot value left on **Automatic** show as many
decimals as the one that needs the most (0.90 beside 0.92), up to six; currency and percentages round to their usual places. Each press of a decimal
button adds or takes away one place from what the cell or pivot value shows: 0.63
becomes 0.6 or 0.627. A cell shows up to 15 decimals and a pivot value up to 6.

Finance formats: **Accounting** shows whole numbers with negatives in brackets and
a dash for zero; **Thousands**, **Millions** and **Billions** show the number
divided by 1,000, 1,000,000 or 1,000,000,000 with a K, an M or a B (1,235K,
20,094.0M, (9,785.1M), 505.4B); the cell still holds the full value. **Custom…** takes a format
code of up to four sections, `positive;negative;zero;text`, using `0`, `#` and `?`
for digits, `,` for thousands (a comma after the digits divides by 1,000), `.`,
`%`, quoted text, `\c` for one literal character, `_)` for padding, and colours
such as `[Red]` or `[Blue]`. For example `#,##0;[Red](#,##0)`. Date, scientific
and conditional codes are refused with a reason. The decimal buttons edit the
code. Pivot values offer Accounting, Thousands, Millions and Billions too (money
keeps its dollar sign: $503,214.9M, $505.4B); a pivot value's number format, decimals and name show at once, without **Update** or a
new query, and so do **Show values as**, the value it is compared with and its
better/worse, flag and on-plan settings, which are worked out from the totals the pivot
already has. On a pivot, the toolbar's number format menu and decimal buttons
format every value under the selection at once: select across Net sales and
Target sales and choose **Millions**, and both read in millions. The status
beside the toolbar names the values and their format, and Ctrl+Z puts the
formats back. Date, plain text and custom codes are for a sheet's cells, not a
pivot's values. Shortcuts:
Ctrl+Shift+1 (number), 3 (date), 4 (currency) and 5 (percentage).

Select a whole column (its letter, or Ctrl+Space) to format every row of the
table, including rows not loaded yet, such as Accounting for a calculated
column. A cell's own format still wins for what it sets; clearing formatting on
the whole column removes the column's format and its cells' formats.

**Point at cells for a formula.** While you type a formula, where a reference can
go (after `=`, an operator such as `+`, an opening bracket or a comma), click a
cell to write its reference in: `=E1+` then a click on F5 writes `=E1+F5`. Another
click replaces it, and typing an operator or a comma accepts it. Drag, or
Shift+click, for a range (`=SUM(B2:B5`); Ctrl+click adds another reference after a
comma; a column's heading gives the whole column (`E:E`), and dragging or
Shift+clicking headings a run of them. A formula can't read a whole row, so a row's
number writes nothing and says so. The arrow keys do the same from the cell you are
editing: `=SUM(` then ↑ writes `=SUM(B5`, each further arrow moves it, and Shift
stretches it. **F4** fixes the reference just written (`$F$5`), both ends of a
range together. You can scroll to a cell first, and frozen columns work too.

The cells pointed at have a dashed outline, where the selection's is solid, and a
screen reader hears "Pointing at B2:B5". The help under the formula bar makes way
when the mouse comes to the cells, and returns when you type. Typing anything else
ends pointing, so the arrows move the caret again; Escape cancels the whole edit.

To use **another worksheet's cells**, click its tab while the formula waits for a
reference, then its cells: `=SUM('Worksheet 1'!E1:E3`. This works for blank sheets,
tables and pivots. Enter goes back and stores the formula in the cell you began in;
Escape goes back and drops it. A click where no reference can go finishes the
formula and selects the cell, as Enter would; a formula with a mistake stays in the
formula bar, with what is wrong. While you type a **calculated column's** formula in
its settings beside the grid, a click on a column, or a cell in it, writes the
column's name: `=[Net sales]/[Transactions]`.

Other spreadsheet shortcuts: **F4** in the formula bar cycles the cell reference at
the caret through `A1`, `$A$1`, `A$1` and `$A1`. **Alt+=** puts a sum of the
numbers directly above the selected cell in it (or, with none above, those to its
left); with a block selected it puts a sum under each column (a single selected row
gets its sum to the right), in a loaded cell next to the block. **Ctrl+;** enters
today's date, from your computer's clock, in the selected cell. **Ctrl+\`** shows
each formula in place of its value, and again to go back; it changes only what you
see and is not saved. The sums cover loaded rows only, like any cell formula.

**Conditional formatting** (the ◧ button in the format bar) colors cells that meet a rule: greater than,
greater than or equal to, less than, less than or equal to, between, equal to,
not equal to, text contains, blank or not blank, top or bottom N
values, a color scale from the lowest value to the highest, data bars, or an
icon set. Rules apply to a column, are saved with the worksheet (up to 20), and
the first rule that matches a cell colors it; use ↑ to move a rule earlier.
Click a rule to edit it.

**Data bars** draw a bar behind each number, measured from zero: its length is
in proportion to the span from zero (or the lowest negative value) to the
column's largest value. With negative values a thin
line inside the cell marks zero and negative bars, in red, grow the other way.
Choose the bar's color. **Icon sets** put an icon before each number: arrows,
shapes, symbols or circles, the first for values in the top third of the range
(67% of the way from the lowest to the highest and above), the second for the
middle third and the last for the bottom third; when every value is the same,
each gets the first icon. Point at an icon to see its band. **Reverse the
order** gives low values the first icon, for a column where lower is better.
Data bars and icon sets need a number column. A data bar and an icon set show
together with a highlight rule's fill on the same column; a column shows only
its first data bar and its first icon set, so a later one of the same kind has
no effect.

**Formula is true** formats a cell when a formula over its row is true, such
as `=[On hand] < [Reorder point]` or `=AND([Region] = "West", [Units] < 10)`:
TRUE or a number other than zero formats it, and an error leaves it plain. The
formula reads the row as the grid shows it, typed values and calculated columns
included, and may name a hidden column. **Format the whole row** colors every
cell of a matching row, not only the rule's column. Formula rules work out each
loaded row in the browser; on a pivot they have no effect.

Top N, bottom N, color scales, data bars and icon sets rank the whole table, in your filters and
search: Snowflake works out the cutoff, or the lowest and highest value, and
each cell is colored against it, so "top 10" means the table's top 10. Until it
answers, and on a table of more than 100 million rows until you have agreed
once to read the whole table, they rank the loaded rows.

On a pivot worksheet the rules choose among the pivot's values (*Sum of Net
sales*, *Count of rows*) and color its body cells, as shown: a value shown as a
share is compared as a percent. Each value is listed separately, even when
several sum the same field shown different ways (as it is, as a % difference,
as a moving average), and a rule colours only its own value's cells. Subtotals
and totals stay plain. The whole
pivot is in the browser, so Top N, color scales, data bars and icons rank every
value cell of that value. The pivot's rules are its own worksheet's, so the
data worksheet keeps its own.

### Data validation

**Data validation…** in a column's header menu, or in the command palette,
sets what may be typed into that column:

- **List of values**: one of the values you list, such as Open, Pending,
  Closed, one per line (so a value may contain a comma) or separated by
  commas on one line. Case does not matter, and the entry takes the list's
  own spelling. The active cell shows a ▾ that opens the list; Alt+Down opens
  it from the keyboard (in other columns it opens the column's filter). The arrow keys, Home, End, Page Up and Page Down move,
  typing a letter jumps to a value, Enter chooses, and Escape or Alt+Up
  closes it.
- **Whole number** or **Decimal number**, optionally from a lowest to a
  highest value. In a percent column the limits are typed as percents: 0 to
  100 allows 0% to 100%.
- **Date**, typed as YYYY-MM-DD, optionally between two dates.
- **Text length**, optionally from a fewest to a most characters.

Choose what happens to an entry that breaks the rule: **Refuse it** keeps it
in the formula bar to correct after Enter or Tab, with a message saying what
the column allows (clicking another cell instead drops the entry);
**Keep it and mark it** keeps it and circles it in red, and pointing at it
says why. Ctrl+Enter over a selection and Ctrl+; are checked the same way. A
blank entry is always allowed, and formulas are not checked. Paste and fill
are not checked either, but **Circle invalid data**, in the command palette,
circles every loaded value that breaks a rule, whether typed or from the
table, and **Clear validation circles** takes the circles away; the circles
are not saved and go when you switch worksheets. Calculated columns have no
rules, since nothing is typed into them.
Rules are saved with the workbook; the table in Snowflake is not changed.
**Remove rule** in the dialog takes a rule away.

### Tracing formulas

To see where a number comes from, select its cell and press **Ctrl+[**: the
cells its formula reads are selected, and a message counts them. **Ctrl+]**
selects the other way: the formulas that read the selected cell. **Trace
precedents** and **Trace dependents**, in a cell's right-click menu or the
command palette, outline those cells in blue or green instead and keep the
traced cell outlined. The outline stays on its rows through sorts and filters,
and goes when you press Escape in the grid, choose **Remove trace**, or change
a cell.

Only the cells a formula refers to itself are traced, not what those cells
refer to in turn: click one of the selected cells and press Ctrl+[ again to go
a step further back. A name is traced to the cells it stands for, and a
formula that shows an error is still traced in full. A whole-column reference
such as `SUM(E:E)` outlines the column, because it reads every row of the
table. Tracing looks at the loaded rows; when a formula refers to rows that
are not loaded, the message says so. Ctrl+] looks through up to 10,000
formulas and says when it stopped there.

### Notes

Shift+F2, or **New note…** in a cell's right-click menu, writes a note on the
active cell, such as "Checked with finance, refund pending". Enter starts a new
line, and Save or Ctrl+Enter keeps the note. A cell with a note has an amber
mark in its upper-right corner, and pointing at the cell shows the note. Shift+F2
on that cell, or **Edit note…**, changes it, and **Delete note** removes it.
Undo and redo cover notes. A note keeps to its row as a typed value does: on a
table with a verified row key it follows the row through sorts and filters.

A pivot's values take notes too: select one and press Shift+F2, or right-click
it › **New note…**, to write "West RVP owns this" on West's attainment. The
note belongs to that value and those field items, so it stays on West when the
pivot is sorted, filtered or refreshed, and it is saved with the workbook. The
notes list shows it as *Pivot* with the value it is on; Go to selects it while
the pivot shows that value.

A note can name an **Owner** (who follows it up; owners already named are
offered as you type), a **Status**, Open or Done, and a **Due** date. Pointing
at the cell shows them under the note (*Priya · Open · Due Jan 15, 2027*, or
*Overdue since Dec 1, 2026* once an open note's date has passed), and a done
note's corner turns grey; an overdue note's corner is red and a little larger, on a pivot's values as on a sheet's cells. **All notes…** (in
the note editor, a cell's right-click menu once the table has a note, or the
command palette's *Show all notes*) lists the table's notes with their cell,
the row they are about (up to three of its names and dates, such as *Order ID
ORD-0000000005 · Business date 2026-10-23 · Region Southwest*, the note's own
cell first when it names the row, as in *Restaurant R1149 · …*, kept when the
note is written), column, owner, due date and status: open ones first, the
soonest due at the top, and overdue ones in red. The heading counts the
overdue notes. Filter it by status (Open, Overdue, Done or All) and by owner,
including *No owner*. **Show: All worksheets** lists every worksheet's notes
together, each with its worksheet's name; Go to on another worksheet's note
opens that worksheet and goes to the note, and its **Mark done** (or
**Reopen**) changes it without leaving this worksheet. **Go to**
selects the note's cell. When its row is not on screen, the Cell column says
why (*Under another sort, filter or search*, or the row number when it is
further down), and Go to brings back the sort, filters and search the note was
written under (Ctrl+Z goes back) and then goes to its row; if the table has
changed so that row is another record, it says so. **Mark done** or **Reopen**
changes its status as one undoable step.

Notes are saved with the workbook, beside typed values and formats, so they
travel with a saved workbook file. They are not written to Snowflake: the table
stays as it is, and someone who opens the same table in another workbook does
not see them. Exported and scheduled files leave notes out, and say so: the
export message and the file's Provenance sheet count the notes left out, as
does a scheduled file's, along with any typed values the file leaves out. Go To
Special can select every cell with a note. A note holds up to 2,000 characters.

### Calculated columns

**+ Add column**, after the last column of the grid (or *Add
calculated column…* in the command palette, or a formula typed in the empty
area beside the table, then Enter), applies one formula
to every row of the table, computed in Snowflake. Typing `=` suggests functions
and typing `[` searches columns, for example
`=ROUND([Net sales] / [Transactions], 2)`. A cell named by letter reads that
column in each row, as a formula filled down a sheet does: `=E2/F2` is saved as
`=[Net sales]/[Transactions]` when Net sales is E and Transactions is F, and the
hint says so before you save. A total of a whole column, such as `=SUM(E:E)`, is
one figure, the same on every row: the settings say so, and **Put it on a blank
sheet** (or **Blank sheet** in the message beside the table) enters it in a new
sheet's active cell as `=SUM('Worksheet 1'!E:E)`. Until you pick a Type, a new column's type follows
what the formula returns on the loaded rows: a label such as
`=IF([Labor %] > 0.3, "Over 30%", "OK")` is Text (left-aligned), a date is
Date, a number takes Currency or Percentage from the first column the formula
names (`[Net sales]/[Transactions]` is Currency) unless it counts or tests, and
anything else is Number; text in a Number column still sits on the left.
**Accounting** shows a currency column with negatives in brackets and zero as
a dash, (1,500) and –, the way Format › Accounting does; choosing another
format takes it off again, and Ctrl+Z undoes the change with the column. A new
column's width fits its heading as well as its values.
Calculated columns can be renamed, formatted, hidden, reordered, resized,
frozen, sorted, filtered and exported: the heading's fx edits the column and,
where Snowflake works it out, the funnel beside it filters by it. Escape closes the
settings, but when a name or formula has been typed the first Escape says so
and a second discards it.

Supported functions: comparisons, `&`, arithmetic, `IF`, `AND`, `OR`, `NOT`,
`ROUND`, `ABS`, `COALESCE`, `YEAR`, `MONTH`, `DAY`, `UPPER`, `LOWER`, `TRIM`,
`LEFT`, `RIGHT`, `LEN` and `CONCAT`, plus `IFERROR`, `IFS`, `ISBLANK`, `MOD`, `SIGN`,
`FLOOR`, `CEILING`, `POWER`, `VALUE`, `QUARTER`, `EOMONTH`, `EDATE`, `CONTAINS`
and `SUBSTITUTE`. Division by zero gives a blank. `IFERROR(x, fallback)` uses the
fallback when `x` is blank or an error. `MOD` takes the sign of the divisor.
`EOMONTH` and `EDATE` move a date by whole months and stay within a shorter month.
`FLOOR` and `CEILING` round to a step, `FLOOR([Pay], 5000)`; the step has to be
above zero (without one it is 1).
`CONTAINS` ignores case. `IFS` gives a blank when no condition is true.
`""` as a result gives a blank cell, so `=IF([Net Sales] > 2000, [Net Sales], "")`
is a number column with blanks. `TEXTBEFORE` and `TEXTAFTER` take the text before
or after a delimiter, for example `=TEXTAFTER([Account], "-")`; they respect
case and give a blank when the delimiter is not there.
`INDEX(TEXTSPLIT([Campaign], "_"), 2)` is the second part of a name split at
every underscore, blank past the last part; in a column and in a cell,
`TEXTSPLIT` works only inside `INDEX`; on its own it says so.

A calculated column whose formula gives text (`TEXT`, `LEFT`, `RIGHT`, `MID`, `&`
and the like) starts with the type Text, so `03` keeps its zero.

`REGEXMATCH(text, pattern)`, also called `REGEXTEST`, says whether a pattern is
found in a text (`TRUE` or `FALSE`),
`REGEXEXTRACT(text, pattern)` gives the first piece it matches (or what its
first group in brackets matched), and `REGEXREPLACE(text, pattern,
replacement)` replaces every match. They work in cells and in calculated
columns, for example `=REGEXEXTRACT([Campaign], "_(20[0-9]{2})")` or
`=REGEXREPLACE([Campaign], "[^A-Za-z]+", " ")`. Matching respects case;
to match either, list both, such as `[Bb]rand`. A pattern
can use `.`, `[...]`, `\d \w \s` (and `\D \W \S`), `^`, `$`, `|`, groups, `*`,
`+`, `?` and `{2,4}`; a replacement can use `$1` to `$9` for the groups and `$$`
for a dollar sign. Look-around, lazy repeats and back-references are refused. A
pattern is at most 200 characters, and in a calculated column it is typed into
the formula as quoted text, not read from a column. When nothing matches,
`REGEXEXTRACT` is blank in a column and `#N/A` in a cell.
`LET` names a value so a long formula writes it once:
`=LET(margin, [Net Sales] - [Cost], IF(margin > 0, margin / [Net Sales], 0))`.
Give pairs of a name and its value, then the calculation; a name can use the
names before it, and works in cells too, where it can also stand for a range
such as `=LET(sales, E2:E40, SUM(sales) / COUNT(sales))`.

**Text to columns** (right-click a text column's heading) splits the column at
a separator into new calculated columns, so every row of the table is split in
Snowflake and the column itself is left as it is. Pick the separator (comma,
space, hyphen, slash, semicolon, pipe, or your own) and the number of columns;
the dialog suggests both from the loaded rows and previews the first five. The
first new column takes the text before the first separator (all of it when
there is none), and the last keeps the rest of the text, so nothing is lost on
a row with more pieces. The new columns are added at the right end, as any
calculated column is, and named after the column (`Order ID 1`, `Order ID 2`).
Ctrl+Z takes them all away at once.

**Fill from examples** (Ctrl+E, the command palette, or a text column's heading
menu) makes a new column from examples you type. Select the text columns to
read from (up to four; the active column alone when one is selected) and press
Ctrl+E: the dialog lists eight loaded rows with an empty box beside each. Type
what the new column should show for the first row, for example `CEN-1001` from
Central and R1001, and Gridline finds a formula that gives it: pieces between
separators (spaces, commas, hyphens, dots, @ and others), the last piece, the
text between two different separators (the part in brackets, the domain of an
email address), the first, last or middle characters, initials, capitals,
small letters or Proper Case, joined with text you typed. The other rows show
what the formula gives them, greyed; when one is wrong, type the right value
over it and the search starts again with both examples. With a single example
a few letters are taken as typed text (the same in every row, as the hint
says) rather than guessed from the row; initials such as `A.L.` need a second
example. The formula is shown under the rows,
and Add column adds it as a calculated column, so Snowflake fills every row of
the table and the source columns stay as they are. A row without the
separator the formula looks for gets a blank part. A formula has at most
eight parts, and only text columns are read.

The **function reference** (a link under the formula assistant, or `/functions.html`)
lists every function with its behavior for blanks, text, dates, case and rounding,
and says whether it works in cells, in calculated columns, or both.

A date plus or minus a number moves it by that many days, and one date minus
another is the days between them: `=[Business date] + 7`, the Monday of each
week as `=[Business date] - WEEKDAY([Business date], 2) + 1`, or
`=[Shipped] - [Ordered]`. A new column of dates is a Date column.

Also available: `SWITCH(value, match, result, ..., [default])`; row-wise `MIN` and
`MAX` in a calculated column (the smallest or largest of one row's values, ignoring
blanks and text); `DATE(year, month, day)`, where a month or day out of range rolls
into the next period; `WEEKDAY(date, [type])` with type 1 (Sunday is 1, the default),
2 (Monday is 1) or 3 (Monday is 0); `WEEKNUM(date, [type])`, the week of the year
with weeks starting on Sunday (type 1, the default) or Monday (type 2) and week 1
holding 1 January, or the ISO week with type 21; `ISOWEEKNUM(date)`, the ISO week,
where 1 January can be in week 52 or 53 of the year before; `DAYS(end, start)`; `DATEDIF(start, end, "D")`
(or `"M"`, `"Y"`) for whole days, months or years; `FIND(find, within, [start])`,
which respects case and counts from 1; and `TEXT(value, format)`. `TEXT` accepts
`0`, `0.00`, `#,##0` and `#,##0.00`, with `$` in front for dollars (`$#,##0`)
or `%` after to show a percentage; more zeros before the point, as in `00` or
`000`, write at least that many digits, so `TEXT(5, "00")` is `05`. Each comma
after the digits divides by 1,000, and K, M, B or a text in quotes behind it is
written after the number: `TEXT(705600000000, "$#,##0.0,,,B")` is `$705.6B`. It also
accepts a date made of `d` (the day, `5`), `dd` (`05`), `ddd` (the weekday,
`Mon`), `dddd` (`Monday`), `m`, `mm`, `mmm` (`Jan`), `mmmm` (`January`), `yy`
and `yyyy`, with spaces, commas, dots, `-` or `/` between them: `mmm d`,
`mmm d, yyyy`, `dd-mmm-yyyy` or `yyyy-mm-dd`. Any other format is refused
rather than guessed, and the line under a calculated
column's formula says so as you type. As in a spreadsheet, `TEXT` has no
quarter format: write `="Q" & QUARTER([Business date]) & " " & YEAR([Business date])`
for `Q4 2026`. When `DATEDIF` has an end before the start, or `FIND` does not
find the text, a cell formula shows an error and a calculated column is blank.

Cells and calculated columns also have `MID(text, start, count)`; `PROPER(text)`,
which capitalizes each word; `ROUNDUP` and `ROUNDDOWN(number, [digits])`, away
from and toward zero; `INT(number)`, rounding down; `ISNUMBER(value)`;
`CHOOSE(index, value1, value2, …)`, such as
`=CHOOSE(QUARTER([Business date]), "Q1", "Q2", "Q3", "Q4")`; `TODAY()`;
`NETWORKDAYS(start, end, [holidays])`, counting Monday to Friday with both
dates included, and less any holidays given as a range of dates in a cell (a
calculated column takes no holidays); and `TEXTJOIN(delimiter, ignore_empty,
text, …)`, where a calculated column needs `TRUE` or `FALSE` written out.
`MEDIAN(range)`, `QUARTILE` and `PERCENTILE` take a whole column (`E:E`) or a
range past the loaded rows, here or on another worksheet, one column at a time:
Snowflake works them out over every row, as Column statistics does. It gives an
estimate, so the cell reads *≈ $29,500.20* and its tooltip says so; the demo's
are exact. To take only the rows that meet a condition, give one of them
`FILTER` or `IF`: `=MEDIAN(FILTER(E:E, C:C="West"))` and
`=MEDIAN(IF(C:C="West", E:E))` are the same, over every row of the table (blank
cells are left out). So are PERCENTILE, QUARTILE, LARGE, SMALL, STDEV and VAR.
A table whose pivot hides small groups refuses these from another sheet, as it
does any figure of some of its rows. `STDEV.S` and `VAR.S` (or `STDEV` and `VAR`) give the standard
deviation and variance of a sample, `STDEV.P` and `VAR.P` those of a whole
population, and `COUNTA` counts the cells that are not blank, text included.
They too take whole columns and long ranges, here or on another worksheet, and
are exact. `SUMPRODUCT(range1, range2, …)` works over loaded cells and ranges,
and over whole columns of one table, as `SUMPRODUCT(E:E, F:F)` or
`SUM(E:E*F:F)`, which Snowflake multiplies row by row. Other arithmetic on whole
columns is `#VALUE!`.
Cells also take `SQRT`, `EXP`, `LN`, `LOG`, `LOG10`, `PI`, `TRUNC`, `MROUND`,
`PRODUCT`, `QUOTIENT`, `GEOMEAN`, `MODE`, `RANK.AVG`, `CORREL`, `SLOPE`,
`INTERCEPT`, `FORECAST`; `NPV`, `IRR`, `PMT`, `PV`, `FV`; `NA`, `IFNA`, `ISNA`,
`ISERR`, `ISERROR`, `ISTEXT`, `ISEVEN`, `ISODD`, `XOR`; `EXACT`,
`CONCATENATE`, `REPT`, `REPLACE`, `SEARCH`; `WORKDAY`, `COLUMNS` and
`COUNTBLANK`. Calculated columns do not take them.

So do the ranking functions: `RANK(number, range, [order])` (1 is the
largest, or the smallest with order 1; ties share a rank), `LARGE(range, k)`
and `SMALL(range, k)`, which also take a whole column or a long range for k up
to 10,000, `PERCENTILE(range, k)` for k from 0 to 1,
`QUARTILE(range, quart)` for 0 to 4, and `PERCENTRANK(range, x, [digits])`.
`RANK.EQ`, `PERCENTILE.INC`, `QUARTILE.INC` and `PERCENTRANK.INC` are the same
functions by their other names.
`TODAY()` is the computer's date in a cell and the warehouse's in a column.

## Pivots

**Pivot** opens a new worksheet beside your data, with the same table, filters
and calculated columns; the data worksheet is left as it was. Until you choose
its first fields, the new worksheet asks for them instead of showing the table's
rows; **Choose fields** opens the Pivot panel again if you closed it, with its
field search cleared so every field is listed. Once you choose some, it names
the fields picked so far and has an **Update** button of its own. In a narrow window the prompt
wraps beside the panel, so its button stays in view. **Remove
pivot** takes the worksheet back to its rows. A calculated column
is a pivot field like any other: group rows or columns by it, summarize it as a
value, filter the pivot by it, and drill into it. (In the demo data, summaries
of a calculated column that reads the order ID, which is different on every
row, cover the first 141,600 rows.)
The field list leaves out restricted columns; search for one by name and the
list says that it is restricted.

While Snowflake builds or refreshes a pivot, its worksheet says *Building the
pivot table in Snowflake…*; it never shows the table's rows in the meantime.
Escape cancels the build, and **Build it** (or **Try again** after an error)
starts it again.

- Tick fields to add them: text fields become rows, numbers become a Sum. Drag
  fields between Rows and Columns, add pivot filters (their suggested values
  come from the rows the pivot covers: the worksheet's filters and search and
  the pivot's filters on other columns), and use up to eight
  values (Count, Count distinct, Sum, Average, Median, 25th, 75th or 90th
  percentile, Min or Max), each with
  its own format and Show as setting (% of grand, row or column total).
  **+ Add value** opens a list of the fields to add: first the one it
  suggests (the last value's field again, ready to show as a change or a
  share; after a Count of rows the first amount not yet used), then every
  number field, then Count of rows. A second value with the same name is
  numbered, *Sum of Net sales (2)*. A number field dropped on Rows stays there,
  and a message offers **Use as a value instead**. Its ⚙ changes it. A percentage field becomes an Average, however it is added, since
  a sum of rates means nothing. A new pivot
  shows a Count of rows until you choose a value: the first value you add, by
  ticking, dragging to Values or **+ Add value**, takes its place. A count you
  have changed (its name, format or Show as) or chosen stays, and so does one
  you pressed **Update** to see: a value added then sits beside it. A small table
  updates by itself; the count it showed by itself still gives way, and a message
  offers **Keep the count**.
  Count distinct counts the different values of any field, such as how many
  restaurants sold in a region; Median is the middle value of a number field,
  and a percentile the value that share of rows is at or below (the 90th
  percentile of pay: 90% of people are paid that or less), found between the
  two nearest rows as PERCENTILE.INC does. Snowflake works them out for every
  row, subtotal, total and grand total, which reads every value of the field.
- **Lookup columns.** A calculated column can bring in a column of another table
  by an exact match on a key:
  `=LOOKUP([Region], "FINANCE.REF.REGIONS", "REGION_CODE", "MANAGER")`. The table is
  written as DATABASE.SCHEMA.TABLE and must be one you can read. The key column
  must be unique in that table, which is checked in the warehouse; a repeated key
  is refused with an example rather than risk returning the wrong row. Matching is
  exact (case and spaces count), a key with no match gives a blank, and the lookup
  table is read as it is now even when the worksheet is pinned to an earlier time.
  A table keyed by more than one column takes a value and key column for each
  further key, up to four keys:
  `=LOOKUP([Location], "PLAN.SUPPLY.FORECAST", "LOCATION", "UNITS", [Item], "ITEM", [Week], "WEEK")`.
  Every key must match, and the key columns together must be unique.
  A lookup table is meant to be a reference table of up to ten million rows. Lookups
  run in the warehouse only, so the demo data shows #LOOKUP! for them.
- **Whole-column functions.** A calculated column can read a column of the whole
  table, as a formula in a spreadsheet's table reads a column by its name:
  `=[Pay] / SUM([Pay])` is each row's share of the total, `=RANK([Pay])` its rank
  (1 for the largest; `RANK([Pay], 1)` for the smallest first), `=PERCENTRANK([Pay])`
  where it falls from 0 to 1, and `PERCENTILE([Pay], 0.9)`, `QUARTILE([Pay], 1)`,
  `MEDIAN`, `AVERAGE` and `COUNT` the column's figures. `NTILE([Pay], 4)` puts each
  row in one of 4 groups of about the same size, 1 holding the smallest (10 for
  deciles); equal values share a group, and `NTILE(4, [Pay])` is the same. `RANK([Pay], [Pay])` and the
  dotted names (RANK.EQ, PERCENTRANK.INC, PERCENTILE.INC, QUARTILE.INC) are read the
  same way. **WITHIN** works them out within each group of up to four columns:
  `=WITHIN(RANK([Pay]), [Department])` ranks each row within its department, and
  `=[Pay] / WITHIN(SUM([Pay]), [Department])` is its share of the department's
  total. A blank value has no rank and is left out of the figures. WITHIN
  works over the whole table too: each group's rank or total counts all its
  rows, whatever the sheet's search and filters, so a filtered sheet still
  shows each row's rank in its whole department. The panel says so while you type
  one on a filtered or searched sheet, and shows the right form when WITHIN is
  put inside the function (`SUM([Pay] WITHIN [Department])`).
  `SUMIF`, `COUNTIF` and `AVERAGEIF` count only the rows whose column meets a
  criterion, as a spreadsheet's do. `=COUNTIF([Status], "Active")` counts the
  active rows of the table. `=[Pay] / SUMIF([Status], "Active", [Pay])` is a
  row's share of the active rows' pay, and `=WITHIN(AVERAGEIF([Status], "Active", [Pay]), [Department])`
  is the active staff's average pay in each department. A criterion is a value
  (`"Active"`, matched without case), a number, a comparison (`">=40"`,
  `"<>Closed"`), `""` for blank or `"<>"` for not blank. It matches a whole
  value: `*` and `?` are not wildcards here. A SUMIF that matches no row is 0.
  `COUNTIFS` counts the rows that meet several conditions, such as
  `=COUNTIFS([Department], [Department], [Status], "Active")`, the active people
  in the row's own department.
  These work out over a part of the table without a filter.
  They read every row of the table, whatever the sheet's search and filters (as a
  spreadsheet's formula counts the rows a filter hides), so filtering on a rank keeps
  the rows ranked among all of them. Snowflake works each out as a window over the
  table every time the sheet loads a page, so on a very large table Gridline asks
  once before saving such a column. They read a table column, or a calculated column
  with no text or number in its own formula. In the demo they cover all 1.2 billion
  rows, but can't read the order ID.
  For a figure of each row's own group, name the column tested twice, as a
  spreadsheet does: `=COUNTIF([Department], [Department])` is how many rows
  share the row's department, and `=AVERAGEIF([Department], [Department], [Pay])`
  that department's average pay.
- **Time calculations.** With a date field grouped by day, week, month, quarter,
  year or a fiscal period last in Rows (or in Columns), a value's **Show values
  as** can be **Running total** (every period of the pivot up to this one),
  **Year to date**, **Quarter to date**, **Trailing 12 months**, **Moving
  average** over 3, 4, 6, 7, 12 or 13 periods, **Same period last year**, or
  the difference or % difference
  from it (marked better or worse like other variances). Year and quarter follow the
  fiscal year start. They are worked out in the browser from the pivot's exact
  totals, separately for each combination of the other fields. Running totals
  need a Sum or Count value; a moving average works for any summary (a missing
  period counts as nothing for a sum or count and is skipped otherwise). When
  the pivot stopped at its cell limit, a period that was not read is not taken
  as nothing: a moving average or running total that needs it shows "—" and
  says to raise the limit. With the periods down the rows and fields across
  the columns, the Total column has its own moving average or running total,
  worked out from each row's total. A period whose year (or
  quarter, or twelve months) is not fully inside the pivot, for example because a
  filter starts mid-year or the row cap cut it, is left as "—" with the reason in
  its title, rather than showing a total that is too small. With the periods
  across the columns, subtotal rows and the grand total row show them too, from
  their own totals; with the periods down the rows, subtotals and totals are not
  shown for these. Along days or weeks, last year is 52 weeks back, so a week
  is compared with the same week and a day with the same weekday; dates that
  are not every day (the first of each month, grouped by day) are compared
  with the same date a year before. When the data covers only part of the
  latest week, month, quarter or year, **Compare a partial latest period with
  the same days last year** in the value's settings compares, say, October 1 to
  27 with October 1 to 27 a year before, not with the whole month. It asks
  Snowflake one more question, over those days alone, and needs the pivot to
  cover them (the line above the pivot says so when it does not); an exported
  file has the values themselves. The value's settings say under **Show
  values as** which period a value is compared with. Until a date field grouped by day, week,
  month, quarter or year is last in Rows or Columns, they say
  so instead; a week
  belongs to the year it starts in, and a 4- or 13-week moving average reads
  four or thirteen weeks.
- **Selecting and copying.** Pivot cells are picked like a sheet's: click a
  cell, drag or Shift+click for a block, click a row number for the whole row,
  or press Ctrl+A for the whole pivot. Arrow keys move (Shift extends, Ctrl
  goes to the edge). A new pivot sheet starts with its first cell selected, and
  each pivot sheet keeps its own selection. The formula bar shows the active
  cell as it is shown ($4,439.3M, or a row's label), and
  the name box names the cell as if the pivot started at A1 with its headings
  in row 1 (the first value under one heading row is B2). The row numbers count
  the same way, and a reference typed in the name box or Go To selects that
  cell of the pivot. The status bar shows the Count, Sum, Average, Min and Max
  of what is picked, in the value's format (the Count alone when dollars,
  percentages and plain numbers are picked together), and Ctrl+C copies the
  numbers themselves, as a sheet's cells copy (as text, and as a table whose
  numbers keep the format they are shown in),
  ready to paste into another sheet, a message or slides. **Copy with
  headers** in the right-click menu adds the pivot's heading row and, beside
  the picked values, their row labels.
  Pasted into a worksheet here, the values arrive as numbers in the format they
  were shown in, so $503,214.9M is still 503,214,900,000 shown in millions and
  =SUM adds the pasted cells. Enter on a value, like a double-click, opens the rows behind it. The
  pivot itself stays read-only: typing into a cell says so, and points to the
  Pivot panel or copying the cells into a worksheet.
- **Collapse a group of rows** with the ▼ beside its label, or with Space on
  the label's cell, which also opens it again. From any cell in the group,
  Alt+Shift+Left collapses it and Alt+Shift+Right opens it. Both are in the
  cell's right-click menu and the command palette too. Groups stay collapsed
  after Update while the row fields they belong to are unchanged.
- **Right-click a pivot cell** (or press the menu key, or Shift+F10) for
  **Copy**, **Copy with headers**, **Copy as shown** (the text the cells
  show, $704.9M, for a message or slides) and **Copy as shown with headers**
  (the same text with the heading row and the rows' labels); on a value, **Sort largest to smallest** and **Sort smallest to
  largest** by that value (a value shown as a difference, a percentage or a
  share is ranked by what it shows, within each group of rows). On a value
  under a column field, the rows are put in order of that column's values (a
  group by its subtotal there, rows with nothing in it last), and the banner
  says so: *sorted by Net sales in Dec 2025, largest first*. With a Top or Bottom N, the
  rows are still picked and ordered by their totals. When every row is already
  here (no Top N or value rule, none cut off), a sort is instant, with no new
  query. On a row label, **Sort A to Z** and **Sort Z to A**;
  **Show the rows behind this**; on a value, **Number format…** (the value's
  format list) and **Conditional formatting…** (colour rules for the pivot,
  with a new rule starting on the value you clicked);
  **Value field settings…** for the value's
  summary, name and format; and **Pivot settings…**. The order the rows are
  already in is greyed out. A total covers many cells, so it has no rows of its
  own to show; double-click a cell inside the pivot instead.
- **Fiscal calendar.** Under **Layout**, set the month the fiscal year starts
  in. A date field can then be grouped by **Fiscal year**, **Fiscal quarter** or
  **Fiscal period** (the fiscal month). A fiscal year is named by the calendar year
  it ends in, so with an April start, April 2026 to March 2027 is FY2027, and
  values read "FY2027", "FY2027 Q1" or "FY2027 P01". Changing the start month moves
  the fields already grouped. Drilling into a fiscal group opens the dates it
  covers. A 4-4-5 or 52/53-week calendar is not supported yet.
- **Values limited to some rows.** In a value's settings, **Only rows where**
  limits the value to the rows that meet one condition, for example Sum of Net
  sales where Status equals Actual. Add the same field again with a different
  condition (Budget) to put them side by side, then compare them with a variance
  value. The condition is evaluated in the warehouse inside the same query, so
  totals and subtotals count only those rows, and a cell with no matching rows
  is blank. A condition uses one column and one operator; a list of values is
  not offered.
- **Balances and ratios.** A balance (inventory on hand, an account balance,
  headcount) must not be added up across dates. For a Sum, **Across dates** can
  be **Sum all dates** (the default), **Latest date only (closing balance)**,
  **Earliest date only (opening balance)** or **Average per date**, with the **Date field** that orders the rows. In each cell
  and total the warehouse adds up only the rows on that group's latest (or
  earliest) date, or divides the sum by the number of dates that have rows; other
  fields, such as region or account, are still added up. So a month column shows
  the balance on the month's last date, and the grand total shows the balance on
  the table's last date. A group's last date is the last date it has rows for,
  not the calendar's month end. **Ratio (sum ÷ sum)** with **Divided by** divides
  the sum of one field by the sum of another in every cell and total, so an
  average ticket is total sales over total transactions rather than an average
  of row-level ratios. Collapsed rows leave these values blank rather than add
  them up in the browser. A last or first date reads each row's date once per
  total, so these pivots cost more warehouse time than a plain sum.
- **Shares of a parent.** **Show values as** › **% of parent row total** shows
  each value against the subtotal of the group one level above it: a status
  against its region, and a region against the grand total. **% of parent column
  total** does the same across: with quarters under years, each quarter against
  its year; with one column field, against the row's total. The parent's total is
  the one its line shows. Where a Top N or value filter leaves rows out inside a
  group, its subtotal says *of rows shown* and the shares are of that, so they
  add up to 100% of it; an average has no such subtotal, so no share. A group's
  own share of the grand total is its subtotal over the *Total of all rows*. *Other*
  is a share of the same parent. An average or a median is divided by the
  parent's own average or median, so those do not add up to 100%. Sorting, value
  filters, colour rules, charts, files and emails use the shares as shown.
- **Ranks.** **Show values as** › **Rank largest to smallest** (or smallest to
  largest) shows each row's place among the rows beside it: each employee
  within their department, and the departments among themselves by their
  totals. **…, across all groups** ranks each row among every row at its level
  instead, so each employee has one place in the whole company and each store
  one place across every region. Ties share a rank, and the grand total has none. When the pivot is cut
  at its cell limit, the banner says the ranks count only the rows shown. A file
  of the pivot writes the values, and its header says so.
- **Variance values.** In a value's settings, **Show values as** can be a
  difference, a percentage difference, or a percentage (**% of another value**,
  such as attainment: 92.5% of target, marked better or worse like a change but with no
  sign, and unmarked when it reads exactly 100%), from another value of the same pivot
  (for example Actual against Budget, added as two values), from the previous
  column (for example this year against last), or from the previous row (each
  month against the one before when the months are in Rows; the first row of
  each group has none, and subtotals of outer row fields are left blank).
  Rows that are periods are always compared with the period before, also when
  the rows are sorted by a value; when a Top N or value filter leaves that
  period out, the change is blank. A percentage change shows one decimal unless the value's
  format is Percentage with its own. The same field can be a value
  more than once, so Sum of Net sales can sit beside the same sum shown as a %
  difference from the previous column. Its headings name the period it is from
  (*% change from Aug 2026*) unless you gave the value a name. The first column and the total have
  nothing before them, so the change has no column there, in the grid, in
  charts and in Excel files; where it is the only value, the grid keeps the
  column, headed *Sum of Net sales, % change*, with dashes. Say whether a higher or a lower
  value is better (revenue or cost) and each change is marked **better** or **worse**
  and coloured. Choose **Neither (headcount)** where a change is not good or bad
  in itself: it keeps its sign and its highlight, with no colour and no letter.
  A count compared with another period starts there.
  Untick **Mark changes better or worse** to leave the words out:
  the sign stays (or a ▲ or ▼ beside a percentage of another value), so the
  color never carries the meaning alone, and copies, files and emails leave
  the words out too. A rise reads +20,094.0, or plainly 20,094.0M in a format that
  brackets a fall, such as (9,785.1M). A change that rounds to zero, such as
  0.0%, is shown as no change, unmarked. Set **Highlight changes of at least (%)** and changes at least that large
  are shown bold with a bar so they can be commented on; smaller ones keep
  their mark, and their tooltip says they are under the highlight. Set **On plan within (±%)**
  and a value within that percent of the compared value, either way, is on
  plan: shown with its sign but without better or worse, and its tooltip says so. The band is one setting
  for every value compared with the same one (Attainment, Var vs target and
  Var % against Target sales): setting or clearing it on one sets it on all,
  and a value newly compared with it takes it. A change in a partial
  period, or worked out from one (against a whole month's target, last year's
  month or the month before, and a total that includes one), is shown but not
  marked better or worse, as in an exported file. A percentage is not shown
  when the compared value is zero. These are worked out in the browser from the
  pivot's exact totals, so they never query again, and a value that is blank in
  a subtotal row stays blank.
- **Comparing with another table.** Under the fields, open **Compare with
  another table**: **Compare with** lists
  the other tables in the same database, such as a table of targets or a
  budget. Choose one and its number fields are listed; tick one to add its sum
  as a value beside this table's values, named for it (Sum of Target sales).
  Each row and column field of the pivot is matched to a field of the same name
  in the other table; a date by month, quarter or year matches the other
  table's date field even under another name (Business date by month with
  Month). By week or by day, a monthly table is shared out by the days of each
  month, as a plan phased evenly through the month: a week from Mon 28 Sep to
  Sun 4 Oct takes 3/30 of September's target and 4/31 of October's, and an
  Average or Max of the other table holds for each day. The pivot's banner and
  an exported file's record say so. A subtotal or grand total of a Sum or
  Count adds up what its weeks were given, so it covers the same days as its
  rows; an Average keeps the other table's own figure. With partial periods
  left out, the month the first whole week starts in is still read, to be
  shared out over its days.
  A date filter that starts or ends inside a month (on or after 15 September,
  the last 30 days) shares that month's Sum or Count by the days it covers
  too, in a pivot by month, quarter or year: 16/30 of September's target
  stands beside the sales of those 16 days, in the rows and in every total.
  An Average, a distinct count or a ratio of the other table cannot be shared,
  so it is blank there. The line above the pivot, a file's record and its email
  name the months. This is for a table with one date a month; one with more is
  filtered by its own days, and one with a date a quarter or a year is read
  under the filter as it is. The month the table's data ends (or starts) in is
  shared the same way, whether or not a date filter cuts it: when sales end on
  27 October, October shows 27/31 of its target, so *on or after 15 September*
  and *between 15 September and 27 October* give the same figures, and the line
  says *data that ends Oct 27, 2026*. The data's last day is that of the whole
  table, whatever the pivot is filtered to. A table of monthly figures, every
  date the first of a month, is taken to cover its whole last month. The panel
  says what was matched. Filters on a
  field both tables have
  narrow both, so West's sales sit beside West's target. Each table is
  summarized by its own pivot query, at most the pivot's cell limit, and the
  two are lined up in the browser by their field values, with no join. A
  combination only the other table has, such as a target for a month with no
  sales, gets a row of its own, unless this table is filtered or searched by
  something the other table cannot be (Status = Watch over a targets table
  without a status): then the other table is kept to the rows this pivot has,
  on screen and in every file. Its subtotals and totals add up exactly those
  rows, so a grand total's attainment covers the same regions and months, and a
  month with a target and no sales that match is left out of both. The line
  above the pivot, a file's email and its record say how many are left out, and
  which when they are few: *2 months (Apr 2026 and Sep 2026) have values in
  SALES_TARGETS and no rows here, so they are left out*. Where some
  rows are left out, a total of an average, a distinct count or a ratio of the
  other table is blank, as it cannot be added up; so are its totals while the
  pivot is cut short by the cell limit. When a row field has no match (Status in a
  targets table) but the row fields above it do (Region, Month), the other
  table's values show on the subtotal rows of those fields and are blank on
  the Status rows, and the banner and panel say so; such a pivot's exports
  and scheduled files leave the other table's values out, and the schedule
  form, the file's record and its email say so and why. When the first row field or a column field has no match, the
  other table's values are left blank and the banner and panel say which
  field. Values from the other table can be compared with
  **Show values as**, for example sales as the % difference from the target.
  Rows can be ranked by them, or limited with **Only rows where**, too. Search
  applies only to this table, which keeps the other to its rows as above. When a
  filter or the search does not reach the other table, the line above the pivot
  says so, and so do a file's record and its email: *Restaurant is not in
  SALES_TARGETS, so its figures are for every restaurant*. One other table at a time; choosing **No other table**
  takes its values off. A partial first or last month is not like for like
  with a whole month's target.
- Drag a field onto **Values** to summarize it: a number becomes a Sum, any
  other field a Count of its non-blank values. A field dragged from Rows or
  Columns moves.
- Give a value a **Custom name** in its settings (⚙), such as "Revenue" for
  Sum of Net sales. The name shows in the grid, charts and the full pivot
  export, and is saved with the workbook. Clear it to go back to the default.
- Snowflake computes the pivot over the whole filtered table and returns at
  most 500 cells by default. Raise it with Cell limit to 25,000, or to 100,000
  for a pivot of up to four values (with five or more it stops at 25,000, and
  the banner says so), or press **Read up to … cells** in the
  banner of a pivot that was cut short. Totals always
  cover the whole filtered table. A pivot of row fields only that has more rows
  than that stops at the first rows by label; the banner then offers **Show
  the 100 largest**, which ranks the rows by the first value (Top 100, with a
  total of all rows), as the Sort and filter rows section does.
- A pivot cut short at its cell limit says so in the banner and the status
  bar, with how many cells there are in all when Snowflake counted them
  (*only the first 500 of 80,604 cells were read*). When whole rows are
  missing it says how many (*1,050 of 1,550 rows are missing, though the grand
  total counts them*), and a line above the grand total says so too; **Read up
  to … cells** in the banner builds it again with more. Cells it did not read
  show **…** on a hatched grey background, with the tip *Not read: past the
  cell limit*; a cell with no rows shows —.
- Pivots update as you change fields; turn that off with Update automatically.
  **Update** leaves the Pivot panel open, so you can keep changing fields;
  close it with × or Esc. A sort made on the pivot's headings meanwhile is kept.
  With it off (or on a very large table), closing the Pivot panel before
  **Update** keeps your changes: a message says they are not applied yet, with
  an **Update** button; the bar above the pivot says "Changes waiting" until
  you open the panel, and the panel's heading says they are not applied yet.
  Opening the panel on that worksheet shows them still waiting. **Discard
  changes** beside Update goes back to the pivot as it is shown.
  A new pivot starts with the search and filters its data sheet has. Once
  built it keeps them: filtering or searching the data sheet later leaves the
  pivot alone, through Update and a reload too. A line above it then says that
  the data sheet is filtered differently, and **Use Worksheet 1's filters**
  there takes that sheet's filters now; one Ctrl+Z goes back. Scheduled
  exports and formulas that read the pivot go by its own filters. The bar above a pivot
  names the search and filters that narrow it, and **Clear search** there takes
  its search away. With automatic
  updates off, a change there does not rebuild the pivot by itself: the pivot
  from before stays on screen in a dashed frame, marked out of date, with an
  **Update** button in the bar above it, as a pivot in other spreadsheets
  waits for Refresh. Reloading the page keeps it so: the pivot comes back over
  the rows it was built on, still out of date. On a table of 100 million rows or
  more a reload reads nothing for it, and when its figures are no longer held
  (they are for about 5 minutes)
  the sheet says so and waits for Update. Alt+F5, **Update pivot** in the right-click menu or the
  command palette, and **Refresh data** update it too. While a pivot is built
  again, whatever was changed, the one before stays on screen, greyed and
  marked as updating, until the new one is ready; **Cancel** goes back to it.
- Each update, sort or change of layout of a pivot is a step for Ctrl+Z and
  Ctrl+Y. The last few results are kept while the page is open, so stepping
  back usually asks Snowflake nothing. Refresh and changed rows drop them.
- A pivot sorted, filtered or laid out another way opens at its top left (one
  sorted from a heading keeps that column in view). Refreshed, or with another
  value or cell limit, it stays where you were.
- A pivot asked for again within 5 minutes may be answered from the results
  Gridline still holds, which costs nothing: Query time says *Cached*, and Data
  freshness and the time above the grid say when the figures were really read.
  **Refresh data** always reads again.
  Changing the filters on the pivot sheet itself gives it its own, even the
  first time, so they stay as you left them.
  Very large tables start with it off.
- **Clear pivot** in the panel, or Remove pivot in the bar above it, takes the
  pivot away at once; Ctrl+Z puts it back as it was, fields, settings, charts and
  collapsed groups included, and Ctrl+Shift+Z takes it away again. A sheet still
  named *Pivot* is renamed *Worksheet N* while it shows rows.
- Sort rows by a value, keep the Top or Bottom of any number of rows up to
  100 (**Rows to keep**, empty for all), or Top 10 with one click, and filter rows by a threshold. Clicking a total's heading, or a
  column's (*Sep 2026*, to sort by that month), sorts largest first, then
  smallest first, then not at all; **Default row order**
  under Sort and filter rows turns a sort off too. A sort belongs to the row fields it was
  made on: change them and the new rows come in their own order. Taking out an
  inner row field the sort does not use keeps it.
- Top 10 works on any row field. On an inner field it keeps the top members
  within each member of the field above (the ten largest months in each
  status); on an outer field it keeps the top members with every row beneath
  them. In Sort and filter rows, Within chooses the field, or Whole rows to sort
  each full row. The line beside that heading says whether each row's total or
  one column sorts the rows.
- **Show the rest as Other** (in Sort and filter rows) adds up the rows a
  Top N or value filter leaves out as one **Other** row above the grand total,
  so the rows shown and Other make up the total: the top 5 restaurants and the
  rest. It says how many items it holds, *Other (8,412 items)*, counted in the
  same warehouse query. A chart of the pivot draws Other as its last bar or slice.
  A new chart leaves it out, and says so under the plot, when Other is more than
  five times the largest row shown, which it would leave too small to read. Tick
  or clear **Include Other** in the chart's settings to change that
  (the Excel file's chart leaves it out too). An Excel file has the Other line,
  named as it is here. When the rule leaves nothing out, no Other row is drawn. Sums and counts are worked out to the cent,
  as the total less the rows shown, and so are shares of the grand total. An
  average, a distinct count, a median or a ratio cannot be worked out that
  way, so it is blank for Other. When the rule keeps the top rows inside
  another field (the Top 10 restaurants in each region), each region has an
  Other row of its own, after its restaurants, and its subtotal is the region's
  whole total. Such an Other row also shows its share of its row and its change
  from the previous column; ranks, running totals and changes from the row
  above are blank for it, and no rows open from it. As one list, the Other rows
  come last. A line chart with a line for each group leaves them out. This
  needs a Top or Bottom number of rows ranked by a value of this table shown as
  it is: with a value filter, a value shown as a share, change or rank, or
  another table's values, the box is unavailable and the reason is beside it. When the pivot was cut short at its
  cell limit, Other is not drawn, since it would count the unread rows; a Top
  N reads the cells of the rows it keeps, so a Top 10 of thousands of rows is
  not cut short.
- When rows tie with the last one a Top N keeps, the tie is broken by label
  order, and the banner says how many were left out: *3 more rows tie with
  the 10th, left out by label order*.
- An Excel file has the rows in the order they are on screen. With the Top 2
  regions, the regions are in order of their value and the months under each
  follow the calendar.
- Rank or filter by a value as it is shown, such as a Var % (% difference from
  a compared target) under -2%, to list only the exceptions. The threshold of
  a value shown as a percentage is typed in percent (the box reads
  **This amount (%)**). The rows are kept by their totals as shown, and a
  scheduled Excel file keeps the same rows; a value the file writes as plain
  values (a share of the grand total) cannot be ranked there, and the
  Scheduled exports form says the file has every row. The grand total still
  covers every row, as with any Top N or value filter, and so do **Other** and
  the total of a table the pivot is compared with. So it is headed
  **Total of all rows** in the grid and in an Excel file, and an emailed
  file's message heads it "Total of all rows, including those the Top 10
  leaves out" (or "the value filter leaves out"). A rule that leaves nothing out
  leaves the total named **Grand total**. When rows are left out inside each group (the Top 10 restaurants
  in each region), the group's subtotal adds up only the rows kept and is
  headed **total of rows shown**, in the grid and in an Excel file; an average,
  distinct count and the like cannot be added up, so the grid shows the group's
  own figure over every one of its rows, marked **all rows**, and a file leaves
  it blank. *Show the rest as Other* gives each group its whole total again.
- The footer and Query history give a pivot's size in the same words: the cells
  shown, and how many of them have rows when that differs (subtotals, empty
  cells and each further value are cells too). The cell limit counts those with
  rows, and a pivot it cuts short says how many were read, as the banner does.
- **Bands of a number.** A number in Rows or Columns can be grouped into bands:
  choose **Group into bands…** in its **⋯** menu and type the step in **By**
  (one is suggested from the column's lowest and highest numbers) and, if you
  like, a **Start** and an **End**. Net sales by 5,000 reads *$15,000 to under
  $20,000*; a number on an edge is in the band that starts there, and with a start
  and an end there is one band under the first and one from the last on. Rows
  with no number are in *Blank*. Bands are in the order of their numbers, open
  their own rows, and work in charts, shares of a total, files and schedules.
  **Change bands…** and **Ungroup** are in the same menu, and a number's **⋯** in
  the field list offers **Add to Rows in bands…**. At most 1,000 bands:
  past that it names a step that fits. Bands of a restricted column count as
  that column. A calculated column of your own bands keeps its number format
  in the pivot's labels.
- Date fields can be grouped by day, week, month, quarter or year, and read as
  periods: *Week of Oct 27, 2025*, *Oct 2025*, *Q4 2025*, *2025*. Sorting by
  label still runs in date order. **Day of week** (Monday first) and **Month of
  year** group the same day or month of every week or year together, in calendar
  order; they are not periods, so none is marked partial and time calculations
  do not run along them. With Month of year in Rows, the date's menu in the field
  list offers **Add to Columns by year**: a column for each year. A date you
  add without choosing its grouping goes in by month when its dates are known to
  cover more than two months (by year past twenty years), and by exact date
  otherwise; the list shows which before you tick it. **Use exact dates** in the
  message, or *Exact date* in its grouping, lists every day. The span is taken
  from the date filters, what earlier pivots and statistics read, and the rows
  on screen: nothing is read to find it. Pivots already saved keep their
  grouping. A value you rename is headed by its new name
  alone, such as *Oct 2025 · MoM %*. The grouping beside a date in the field
  list and the one on its Rows or Columns chip are the same setting: change
  either and both show it. A date placed twice (by year in Rows and by month in
  Columns) has its grouping on each chip, and the field list's choice applies
  to where it is added next.
- A first or last week, month, quarter or year that the data covers only in
  part (the data starts on a Wednesday, or this month is not over) is tagged
  **partial**, and its values are set in italics. Point at it to see which
  days it covers: *the data covers Oct 26 – Oct 27, 2026 only (2 of 7 days)*.
  Its totals and comparisons are not like for like with whole periods; filter
  it out, or group by day, to compare evenly. The dates are those left by the
  pivot's search and filters. Weeks start on Monday. A value worked out from a
  partial period is flagged too, even in a whole period's row: the change from
  a partial week before, a moving average or running total that takes one in,
  or last year's value for a week that was partial then. It is set in italics
  with a dotted underline, and pointing at it names the period: *Worked out
  from a partial week (Oct 21 – Oct 25, 2026: 5 of 7 days)*. A change over a
  partial period, or from one, is also set in grey and never marked
  better or worse, so October's drop to the 27th is not read as
  news. Each such change ends in an asterisk (*+650.9%\**), and the banner
  explains it and offers **Leave out partial periods** with one click.
  On a chart of the pivot, a partial period's name gets an asterisk, its bar
  or point is drawn pale with a dashed outline, and the note under the chart
  says which days it covers.
- **This period against the one before.** **+ Compare with the previous
  month** on a date placed in Rows or Columns (or week, quarter or year, as it is
  grouped) shows the latest two whole months and the % change between them.
  Across the columns it leaves out the Total column, which would add the two
  months up, on screen and in files and emails; tick **Grand total column**
  under Layout to have it back.
  The button stays lit while it is on; choose it again, or press Ctrl+Z, to go
  back. The right-click menu of a month's heading has it too.
- **A % change for every period.** Open **⋯** on a value in the Pivot
  panel and choose **Add % change from the previous month** (or week, quarter
  or year, as the pivot is grouped); it sits beside the value. It runs across a
  date in Columns, or down a date that is the last field in Rows; with the month
  above Region the command is off and says which field to move. When a date
  filter keeps only one period, or fewer than it asked for because the data
  ends early, the info bar offers ones that have data: *Use Aug and Sep 2026,
  the latest two whole months*. A comparison with nothing before it to compare
  with says why it is blank there too. Taking the last date out of Rows and
  Columns removes the change from the period before, rather than comparing one
  group with the next.
- **One value against another.** The same **⋯** menu offers **Add % difference
  from** and **Add difference from** each other value, such as *Add % difference
  from Sum of Target sales*. It adds a value named *Var %* (or *Var*), the
  percentage shown as a percent. Rename it in the panel, or open its settings to
  change the format or whether higher is better.
- **Very large amounts.** When every amount of a money value is a million or
  more and its format is Automatic, the pivot leaves the cents off, and from a
  billion up shortens them as a spreadsheet's number formats do (*$520.5B* when
  every amount is ten billion or more, otherwise *$1,240.3M*). The formula
  bar and exported files keep the exact amounts; a format or decimals you
  choose are kept as chosen.
- **Latest 2 whole months**, in the ⋯ menu of a date in Rows or Columns, keeps
  only the latest two months (or weeks, quarters, years) the data covers in
  full; **Show every month again** undoes it. The date's chip in the panel says
  so, *latest 2 whole months*.
- **Same period last year on exact dates.** Year to date and comparisons with
  last year need a date grouped by day, week, month, quarter or year. On exact
  dates they show only dashes: the panel says so under the value, with a button
  to group the date by month.
- **The bar above a pivot** says what the pivot is of and anything that changes
  how its numbers read: where the data ends, the whole months or quarters in its
  range that have no rows, and the latest whole month when the last one is
  partial. **Details** shows the rest: the
  dates the data covers and what the totals cover.
- **Leave out partial periods** (in Layout) keeps only the weeks, months,
  quarters or years the data covers in full. The pivot first reads which dates
  the data has under its date filters, then, if a period at either end is
  partial, runs again with a date filter to the whole periods. Other filters
  and a search do not make a period partial: a restaurant that sells now and
  then still has whole months. The banner also names a latest period left out
  because the data ends part way through it. The banner names the
  range kept, such as *whole months only, Nov 1, 2025 – Sep 30, 2026*.
  Totals cover only those dates too. A date grouped two ways (weeks and months)
  keeps the days whole in both. When no period is whole (a year of data that
  starts in October), the partial ones are shown and the banner says so. The
  first build costs two queries; the range is remembered for the session, so
  changing values or the layout asks once. Fiscal periods are not covered yet.
  **Keep only the latest** below it keeps a number of the latest whole periods,
  and turns this on when it is off.
- A pivot by week, month or quarter whose data stops a whole period or more
  before today says so in its banner, such as *Data ends Oct 27, 2026: there is
  no data for Nov or Dec 2026*, so the latest months are read against the data.
  The date is the table's own, read under the pivot's date filters alone, so a
  pivot with other filters says it too. A pivot by month or quarter also names
  the whole periods inside its range that have no rows (*No rows in Mar, Apr or
  Sep 2026*), on screen, in the email and in the file's record.
- Double-click any value or total to open the rows behind it in a new worksheet.

### Hiding small groups

A pivot of pay by department and grade can show one person's exact pay: a group
of one has a median, a sum and a largest value that are all theirs. In the Pivot
panel's **Layout**, tick **Hide groups of fewer than 5 rows** (the number can be
2 to 1,000). It is off until you tick it, it is saved with the workbook, and
Ctrl+Z undoes it.

A table often has several rows per person, such as one a month, and then a
count of rows lets one person's pay through. Choose **different Employee ID**
(any column) instead of **rows** beside the number: groups of fewer than 5
different values of it are hidden, on screen, in files and in emails, with the
server counting them at every subtotal and total. Rows with no value there count
as nobody, so their group is hidden. It does not work with a value that has a
condition or is combined across time by date; count rows for those.

- Any cell, subtotal or total worked out from fewer rows than that shows
  **hidden** for every value, counts included. The line above the pivot says
  what the limit is and what is counted.
- Where a total less the figures beside it would give such a cell away, other
  figures show **hidden** too, only as many as are needed. A pivot of up to 160
  cells is solved for the most it can show, totals first; a larger one hides the
  smallest figures that protect each small one.
- A chart draws nothing for a hidden figure and says so: it is not a zero. Its
  data table shows **hidden**.
- Shares, differences, ranks, running totals, trends, *Other* rows and compared
  tables worked out from a hidden figure are hidden. A Top N or value filter
  ranks only the rows that are shown. A formula that reads the pivot, such as
  `GETPIVOTDATA`, gets the mark, not the figure.
- Another sheet's formulas read such a table only as a whole. `SUM`,
  `AVERAGE`, `MIN`, `MAX`, `COUNT`, `COUNTA`, `MEDIAN` and the 25th and 75th
  percentile of a whole column answer, as the pivot's grand total does, and
  `UNIQUE` lists its text and dates, each different row once and in the order
  of those labels (four columns at most; `SORT` and `TAKE` may wrap it). A list
  that repeats rows reads **hidden**. Everything that is of a row, or
  of only some rows, reads **hidden**, whatever the size of the group, along
  with anything worked out from it: a cell or range of the table, `XLOOKUP`,
  `VLOOKUP`, `MATCH`, `INDEX`, `LARGE`, `SMALL`, a conditional count, sum,
  average or extreme (`SUMPRODUCT` too), `SUBTOTAL` under a filter, and lists
  that filter, take the first rows or show a figure. A large group reads
  hidden too: a total of all but a few rows would give the few away.
  One exception, **on screen only**: a cell that is nothing but `COUNTIFS`,
  `SUMIFS`, `AVERAGEIFS`, `MINIFS` or `MAXIFS`, naming groups by plain text
  (`"West"`, or a cell holding it), may show the figure the hiding pivot is
  showing for them now. Its tooltip says so. The cell still *is* **hidden**:
  another formula that reads it, a copy, a chart, a printout, a file, an email
  and a scheduled sheet all get **hidden**. All of these must be so:
  - the conditions name the pivot's row fields from the first, its column
    fields (all of them), or both, each naming exactly one group of text;
  - the pivot shows that figure: the same sum, average, smallest or largest of
    the same column as a plain value (a count only if it shows a count of
    rows), with its subtotal or total turned on and its group not collapsed;
  - the pivot reads the same rows as the formula (no search, filter, Top N,
    value filter or left-out partial period), is up to date, is not cut off at
    its limit, and compares with no other table;
  - every pivot of the table that hides small groups is defined alike.

  The pivot and the table it reads have to have been shown since the page was
  opened: until then, as
  after a reload, the cell reads **hidden**.
- The server does the hiding: a hidden figure is not sent to the browser, a
  chart, a highlight, a file or an email. The banner, the file's record and the
  email say the rule and how many values it hid. A schedule made from the pivot
  keeps it on every run.
- A pivot that hides small groups is read whole to check it, so a very large one
  is refused until it has fewer fields or a filter. It is not compared with the
  same days last year, or with its own table.
- Beside a compared table by month, under a date filter that cuts months, the
  other table hides its own small groups and a month's shown figure is still
  shared by days. A total that would take part of a month from a whole one is
  blank, and the line above the pivot says so: the two side by side could give
  a small group away.

Gridline also offers it, without turning it on, where a pivot uses a restricted
column, or an average, median, percentile, smallest or largest value of fewer
than five rows is about to be emailed.

**What it does not protect against.** It hides figures of one pivot and what
other sheets read of its table, not rows:

- The table's own sheet shows its rows, with its formulas, calculated columns,
  selection figures, column statistics, copies and exports. A calculated column
  `LOOKUP` into it from another table is not hidden either.
- Double-clicking a cell shows the rows you are allowed to read, and says so
  when the cell was hidden. Anyone with access to the table can read them.
- Two different pivots, filters, searches or files of the same rows can be set
  against each other: a total with one person filtered out, less the total with
  them in, is theirs. Decide which views you share.
- A schedule's earlier and later files can be compared the same way, when one
  person joins or leaves between runs.
- When every value in a group is the same, a shown average or median says what
  each row holds, however many rows there are.
- A figure can be estimated from the others even when it cannot be worked out.

To keep people from reading a column at all, use your warehouse's access
controls, or **Restrict column** for what leaves a sheet.

## Charts

**Chart** makes a bar, horizontal bar, stacked bar, line, area, pie, donut, scatter, KPI or waterfall chart from
the pivot on the current worksheet. Rows become categories, columns become
series, and you choose the value. The chart is added as soon as you choose
**Chart**: its settings beside the grid apply as you change them, and closing
them keeps it. Ctrl+Z takes the chart back, or what you changed the last time
its settings were open. **Delete** on its card, or **Delete chart** in the
settings, removes it, with **Undo** in the message. A line chart of two row fields and no column
fields, such as Region then Business date by week, draws a line per region
across the weeks; with several values (sales and its moving average), a line
for each value of each region, such as *Central · Sum of Net sales*. A chart you give no title is named for what it draws, with its periods (*Sum of Net sales by Region, Aug 2026 and Sep 2026*). Titles, legends, labels and widths are saved;
the numbers are not, so a chart always shows the current pivot. A chart keeps
the values it plots when the pivot's values are reordered, others are added,
or fields are added (Sum of Net sales and the same sum as a moving average stay
two values);
if one it plots is removed, an Also plot value is dropped and the main value
falls back to the pivot's first. A value shown as
a share of a total, a difference, a running total, a moving average or the
change from last year (its **Show values as**) is drawn that way, in percent
where the grid shows percent, and is named that way in the chart's value lists
and title, as on its Values chip: *Sum of Net sales (Running total)*. A value
on Automatic format takes its column's currency, so the axis reads $3.1T.
Line and area charts draw up to 400 categories (a year of days), bar and
stacked bar charts 100 (a year of weeks), horizontal bars, pies and donuts 30,
and 8 series; a chart says so when it leaves some out. Periods (months,
quarters, weeks) past the limit keep the latest, the ones a report discusses
("Showing the latest 8 periods"), as does an Excel file's chart, when they
run in date order; periods a pivot sorts by a value, and other categories
and series, keep the first, in the pivot's order. Where a line's points
sit too close for markers, it is drawn as the line alone, and hovering a point
still shows its value. Axis labels take the decimals they need to differ
(3.41M, 3.415M). Left empty, the title is the value and the row fields, such as
*Sum of Net sales by Business date (week)*, with every value it also plots
(*Sum of Net sales and Sum of Transactions by …*), and the title box shows it.
Click a bar, slice, point or KPI to see its rows. Clicked while the pivot is
still being built, **Chart** opens its settings as soon as the pivot is ready.

Select cells on a **table's worksheet** and **Chart** draws them as they are,
when every row of the table, or every row your search and filters keep, is
loaded: the column headings name the series, columns of text or dates are the
categories, and each column of numbers is a series. A whole row selected is
one category. It draws up to 1,000 rows, and follows the sheet's sort. If the
sheet later shows more rows than are loaded, the chart says so instead of
drawing some of them.

When only some rows are loaded, a chart of them would pass for one of the whole
table, so **Chart** makes a pivot beside the sheet from the columns selected:
text and dates in Rows (dates by month on a long table), numbers added up in
Values, or a count of rows when there are none. The message says why and what
went where. The pivot is built at once, over the rows the sheet shows, and the
chart is added; before a very large read Gridline asks, and if you say no it
waits for **Update**. A pivot already made from the sheet is left as it is, and
the message offers to go there. More than 1,000 rows, areas over
different rows, and cells with no numbers are charted this way too.

With one cell selected, or a whole row of a table not all loaded, there is
nothing to say which columns to chart: **Chart** says so, and adds no pivot
sheet until you choose **Build a pivot** in its message. That opens the Pivot
panel and the chart is added by itself once the pivot has figures; the panel says so until
then, with **No chart** to give it up. Closing the panel with nothing chosen,
cancelling the pivot or going to another sheet gives it up too. If a pivot made
from that worksheet already has a chart, **Chart** starts another the same way
rather than taking you to that one, and the message offers to go there. With
columns selected, **Chart** goes to that pivot only when it is of the same
columns and rows.

On a **blank sheet**, **Chart** draws the cells selected, or the filled block
around the selected cell. A first row of text names the series, leading columns
of text or dates are the categories, and each column of numbers is a series.
Formulas are drawn as the value they show, those that read other sheets and
pivots included, and the chart is drawn again when a cell changes. **Cells** in
its settings (A1:C10, A:C to take in rows typed later, or A1:A10, C1:C10 for
columns apart) points it at others.
It has the same settings as a pivot's chart, except what only a pivot has, and
clicking a bar goes to its cell. Cells with an error or text among the numbers
are left out, and the chart says how many. A sheet's charts are kept with the
workbook; they are not in a CSV file or a printout (⤓ on the card copies or saves
the chart as a picture).

**Enlarge** (⤢ on a chart's card) shows the chart as large as the window, to
read its labels or show it in a meeting. Clicking a value there opens its rows
as from the card; Escape or **Close** returns to the workbook.
**Axis titles** name a bar, stacked bar, line, area or waterfall chart's
axes: type a horizontal title (under the categories) or a vertical one (beside
the values) in the chart's settings, up to 60 characters each. They are saved
with the chart and drawn in an Excel file's chart and a copied picture.

**Colors** picks the palette of a chart's series: Standard, Cool, Warm or
Blues, each with colors that color-blind readers can tell from their
neighbors, in the light and the dark theme. Beside each series (or slice of a
pie) one color of its own can be chosen instead, from the palette or, with
**Custom…**, as a hex code such as #0B6E4F; a note says when it is hard to see
against the chart's background. A color belongs to the series' name: a filter,
a new series or another order does not hand it to a different one. The colors
are saved with the chart, and the picture in a scheduled email and an Excel
file's chart use them.

**Show trendline**, on bar and line charts, draws a dotted straight line
through each series' values (least squares, each category one step along).
The legend names it. Partial periods, such as a month still running, are left
out of the line, and the note under the chart says so. Point at it for the
values it runs between. It is drawn the same way in the emailed picture and an
Excel file's chart.

An **area** chart is a line chart with the space under each line filled, so
its axis starts at zero. It takes the same values, target line and axis
bounds as a line chart. In an Excel file it is drawn as an area chart.

A **waterfall** shows how each row's total moves a running total: a rise
starts where the last bar ended and goes up (green), a fall goes down (red),
and thin connectors join them. A **Total** bar at the end stands on zero at the
sum. Data labels show each change with its sign (*+$1.2M*, *−$400K*), and
pointing at a bar gives the change and the running total. Tick **First value is
the starting balance** for a bridge, for example rows Budget, then Price,
Volume and Mix variances: the first row is a bar of its own from zero, in the
Total colour. A waterfall keeps the pivot's row order and plots each row's
total. Clicking a bar opens its rows; the Total opens them all.

Bar, horizontal bar, stacked bar and line charts can draw more than one value: tick up to three
more under **Also plot**, such as Sum of Net sales beside the same sum as a
moving average. Each value is a series of its own, named for it, or for its
column and the value when the pivot has column fields. On a bar chart, **Draw
them as** Lines makes a combo chart: the first value as bars, the others as
lines over them. All values share one axis, in the first value's format,
unless **Plot them on a secondary axis** is ticked (bar and line charts): the
extra values then get a scale of their own at the right, in their own format,
and the legend marks them "(right axis)"; an Excel file's chart draws those
lines on a second axis at the right too. When the values are percentages on
one side and amounts on the other (Sum of Net sales beside its % of grand
total), a new chart ticks the secondary axis for you, and with it unticked a
note under the box says the percentages look flat on one scale. The legend keeps to two lines
across the top of the card; entries that do not fit are counted in a last
"+N more" entry, which names them when you point at it. A name such as
*Sum of Net sales (Moving average)* is shown whole; a longer one is cut short
and shown whole when you point at it. Use it for a percentage or a count
beside dollars, such as attainment over net sales. Value labels are always in
each value's own format, as its pivot cells show it (118.0%, $9,850.50); a
value shown in thousands, millions or billions is labelled in those units
and decimals ($4,439.3M); values under 100,000 that $29.5K would not tell
apart are written in full ($29,501.50); otherwise a series with values of 10,000 or more is labelled compactly with the same
decimals throughout ($1.2M, $950.0K), with more decimals, up to four, when
values are too close for one to tell apart ($6.1383T, $6.1382T). A new bar
chart starts with **Show data labels** ticked when it has up to 12 bars, or
bars within 5% of each other, which on an axis from zero look the same
height; a note under the tick box says so, and that a **Minimum** under
Vertical axis shows the differences larger. A bar chart that sets two periods
side by side (Aug beside Sep, as **Compare with the previous month** draws)
writes the change above each pair (*−2.9%*) and keeps its axis at zero. Bars widen to hold their labels, and where those still meet, every
second one sits a line higher; when fewer than half fit, none is drawn, and a
note under **Show data labels** says so. Axes
tick at round values; bars always stand on zero, and a line whose values sit
far from zero does not start at zero. A bar chart names every bar whose bar is
at least 30 pixels wide, wrapping a two-word name onto a second line; a chart
of more bars names every few. On a short card the plot keeps clear of the
legend, and the chart area is never dragged shorter than one card.

- **Switch rows/columns**, on bar, horizontal bar, stacked bar and line
  charts, puts the pivot's column fields along the axis and draws a series
  for each row: a pivot of Region by month charts the months along the axis,
  a line or bar for each region, without rebuilding the pivot. Its default
  title names the columns. An Excel file's chart is switched too, with up to
  8 rows as its series; a bar chart with values also drawn as lines keeps
  the pivot's rows along its axis in the file, and the Scheduled exports
  form says so.
- **Horizontal bar** lays the bars across, with the row names down the left,
  for long names or a ranking: with **Largest first** the largest is at the
  top. Long names are cut to fit; point at a bar for its full name and value.
- **Target line**, on bar, horizontal bar, stacked bar and line charts, draws
  a dashed line at an amount such as a quota, labelled *Target $25K*. Type it
  as in a cell (`25,000`, `$25,000`, `30%`; for a percent value `30` is 30%);
  the axis reaches it, unless it is so far from the values that they would be
  squashed against one edge (a target for all regions on a chart split by
  region): then it is not drawn and a note under the chart says so. With a
  Minimum or Maximum set, a target inside that range is drawn. Leave the box
  empty for no line.
- **Color bars by target**, on bar and horizontal bar charts with a target,
  draws the bars at or above the target in green and those below it in red,
  with a legend naming both. Pointing at a bar says how far it is from the
  target: *West · Sum of Net sales: $5.2M · $300K below target*. With more than
  one series of bars the colours keep telling the series apart, so the option
  has no effect; lines drawn with the bars keep their own colour.
- **Vertical axis** Minimum and Maximum, on bar, stacked bar and line charts,
  fix where the value axis starts and ends; empty is Auto. Automatically the
  axis starts at zero unless every value is above five sixths of the largest,
  so a line with a low week or a lower prior year starts at zero; type a
  minimum such as `600,000,000,000` to spread it out. Values beyond a bound
  stop at the edge of the plot, and a note under the chart counts them, so a
  range set for all regions does not quietly flatten a chart split by region.
  A minimum must be below the maximum.
- **Right axis** Minimum, Maximum and Title, while extra values are plotted on
  a secondary axis, do the same for the axis at the right.
- **Stacked bar** puts each row's series on top of one another.
- **Pie** and **donut** draw one slice per row from its row total; values that
  are zero or negative cannot be slices and are left out. A donut shows the
  total in the middle.
- **Scatter** needs two values in the pivot: pick one for each axis. Each pivot
  cell with both values is one point, colored by its column.

## Workbooks and files

Your workbook (every worksheet, layout, filter, pivot, chart, formula and typed
value) is saved as you work. In a browser it is kept in that browser; in the
desktop app, after **File › Save**, it autosaves to that file.

- **File** has New workbook, Open, Save, Save as, a Recent list and Show in
  folder (desktop app), and the exports. Ctrl/Cmd+O, Ctrl/Cmd+S and
  Ctrl/Cmd+Shift+S work anywhere.
- **Move between worksheets** with Ctrl+Page Down (next) and Ctrl+Page Up
  (previous), as in a spreadsheet; where the browser keeps those keys for its
  own tabs, add Shift. On the tabs themselves, the arrow keys, Home and End
  move along them and Enter or Space opens one. The browser's title names the
  open worksheet (and the saved workbook).
- **+** beside the worksheet tabs adds a worksheet and asks which table to
  show on it. **Cancel**, or Escape, takes the new worksheet away again and
  goes back to the one you were on. With more tabs than fit, the open sheet's
  is scrolled into view.
- **Blank sheet**, at the top of that page, makes the new worksheet a sheet of
  empty cells, columns A to Z (each headed by its letter) and 1,000 rows, for
  quotas, a budget or a summary laid out by hand. A paste makes it longer and
  wider as needed (up to 200,000 rows and columns A to ZZ, 100,000 cells a
  paste), as one step to undo; Ctrl+End goes to its last cell in use. If a paste
  makes the workbook too large to save as a file (20 MB) or on the server (8 MB),
  the message says so. A1 is selected and ready for typing. The heading above the
  grid is the sheet's name, as its tab reads; renaming either renames both. Type text, numbers (1,250, $1,250, (40) and 30% are read as
  numbers) and formulas such as `=SUM(B2:B10)`. What you type is kept with the
  workbook and its files, not in Snowflake, so filters, pivots, search
  and refresh are unavailable there. **Chart** draws its cells (see Charts).
- On a blank sheet, $1,200 or 10% typed or pasted into a cell stays shown as an
  amount or a percentage, unless the cell or its column has a number format.
- A formula on any worksheet can read a blank sheet's cells by the sheet's
  name: `=Quotas!B4`, `=SUM(Quotas!B2:B20)` or
  `=XLOOKUP(A2, Quotas!A2:A20, Quotas!B2:B20)`. Whole columns work too,
  `=XLOOKUP(A2, Quotas!A:A, Quotas!B:B)`, reading down to the last row used in
  any of them, so the two columns stay the same size even when one has a total
  below the others. Put the name in single quotes
  when it has spaces or brackets: `='Q4 targets'!A1`, `='Pivot (2)'!B2`. A
  name that no longer exists shows #REF!, and selecting the cell says which
  worksheet, or which column, is missing.
- A report sheet can total a **table worksheet** by condition:
  `=SUMIFS('Worksheet 1'!E:E, 'Worksheet 1'!C:C, A2)` adds the Net sales of
  every row of that worksheet's table whose Region is in A2, and COUNTIFS,
  AVERAGEIFS, MAXIFS and MINIFS work the same way, as do SUM, AVERAGE, MIN,
  MAX, COUNT, COUNTA, COUNTUNIQUE, LARGE, SMALL and the standard deviations of one whole
  column (`=SUM(Targets!C:C)`), and XLOOKUP, VLOOKUP and INDEX with MATCH over its whole columns
  (`=XLOOKUP(A2, Targets!A:A, Targets!C:C)`). Snowflake works it out over
  every row of that worksheet's table, without opening it; its columns are read
  by their letters as that worksheet shows them. The result takes the format of
  the column it is of (currency, percentage), also after a reload and before
  that worksheet is opened. The cell shows *Loading…* while it is worked out,
  and, as on the table itself, a very large table is read only once you agree
  to it (until then the cell shows *Loading…*, and #BLOCKED! if you decline;
  typing a formula in again asks once more).
- A formula can also read **single cells and short ranges of a table
  worksheet**: `='Worksheet 1'!B2`, `=SUM(Targets!C2:C20)` or
  `=XLOOKUP(A2, Targets!A:A, Targets!C:C)`. The value is the one at that
  address in that worksheet's sort and shown columns, with anything typed over
  the cell there, whether or not the worksheet is open. Only the pages needed
  are read, and the cell shows *Loading…* meanwhile.
- **Filtering or searching a worksheet changes nothing that another sheet reads
  from it**: as in any spreadsheet, a filter only hides rows. An address such as
  `'Worksheet 1'!E5`, `INDEX('Worksheet 1'!E:E, 100)`, a lookup and a whole
  column are read as if the sheet had no search, filter or unique rows. Its sort
  is kept: after you sort that worksheet, an address means the row now at that
  position in the new order, and a lookup returns the first match in that order.
  With no sort, on a table without a row key, the row at an address can change,
  and the cell's tooltip says so. To total only the rows you want, say which in
  the formula (SUMIFS, COUNTIFS), or work it out on the filtered sheet itself. A
  formula typed on the filtered worksheet still covers the rows it shows, and is
  read from other sheets as it shows there.
- **An address written while the other sheet is filtered is the row you see.**
  A filtered view numbers its rows 1, 2, 3, so when you click or type
  `'Worksheet 1'!C14` while Worksheet 1 is filtered, searched or showing unique
  rows, the formula gives what row 14 shows then. It keeps that filter with it:
  filtering differently, or clearing the filter, does not change its answer.
  A small funnel marks the cell, its note says which filter it keeps, and **Use
  every row** reads the address in the unfiltered sheet instead. This covers
  cells, ranges (`B2:B9`) and a row number given to INDEX over whole columns;
  whole columns, totals of them and lookups still cover every row. Copying or
  filling the formula keeps the filter; typing other addresses in it takes the
  filter the sheet has then.
- **SUBTOTAL totals only what the sheets show**: `=SUBTOTAL(9,
  'Worksheet 1'!E:E)` adds the rows that worksheet's search and filters keep,
  where `SUM` of the same column adds every row. 9 sums, 1 averages, 2 counts
  numbers, 3 counts what is filled, 4 is the largest, 5 the smallest, and 7, 8,
  10 and 11 measure spread (101 to 111 are the same). It leaves out other
  SUBTOTALs among the cells it reads. `ROW()` is the row a formula is in.
- **SUMPRODUCT with conditions**, such as
  `=SUMPRODUCT(('Worksheet 1'!C:C="West")*'Worksheet 1'!E:E)` or
  `=SUMPRODUCT(--('Worksheet 1'!C:C="West"), 'Worksheet 1'!E:E)`, is worked out
  as SUMIFS (or COUNTIFS with conditions only). Columns multiplied together,
  as in `…*E:E*F:F`, are multiplied row by row before they are added up.
- **XLOOKUP returning several columns** (`…, 'Worksheet 1'!B:E)`), typed as the
  whole formula on a blank sheet, fills the cells to the right with one XLOOKUP
  each, so those cells must be empty. Change the value looked up in each, or
  type the first again.
- **Lists** fill the cells below and to the right of one formula on a blank
  sheet, read from a table worksheet's whole columns:
  `=UNIQUE('Worksheet 1'!C:C)` (each value once, A to Z),
  `=SORT('Worksheet 1'!A:E, 5, -1)` (by the list's 5th column, largest first),
  `=SORTBY('Worksheet 1'!A:A, 'Worksheet 1'!E:E, -1)`,
  `=FILTER('Worksheet 1'!A:E, 'Worksheet 1'!E:E>10000, "none")`,
  `=TAKE(SORT('Worksheet 1'!A:E, 5, -1), 10)` (the top 10) and
  `=CHOOSECOLS('Worksheet 1'!A:E, 1, 5)`. They combine, as in
  `=SORT(UNIQUE(FILTER(…)))`. A condition compares a column with a value or a
  cell; join conditions with `*` for all of them and `+` for any.
  - A list shows **at most 1,000 rows and 20 columns**. A longer one is cut: a
    **…** marks the formula's cell, and its tooltip and the line beside the
    formula bar say so, with how many rows there are in all (not for a list of
    unique values). Narrow it with FILTER or TAKE. A figure worked out from a cut
    list would look complete, so any formula that reads it to its last row
    (`=SUM(I:I)`, `=COUNTA(A1:A1000)`, COUNTIF, XLOOKUP, and formulas built on
    those) shows **#CALC!** and says why, on this sheet or another; the status
    bar gives no sum of it and a chart of it says so. Total the table's own
    columns instead: SUMIFS, COUNTIFS or `=COUNTA(UNIQUE('Worksheet 1'!A:A))`.
    A range that stops above the list's last row is just the cells it names.
    Copying a cut list to its foot says it is cut, and so does pasting those
    cells: values pasted from it total only the rows that were copied. Those cells
    keep that mark in the workbook, have an amber edge, and a formula that reads
    them is marked **…** and edged too; the status bar says when a selection
    includes them. This shows on screen, under the rows of **Export view as CSV** and in a scheduled
    sheet's file record and email. Typing over a cell takes its mark off.
    A list copied together with the cells it fills, such as a whole column of
    it, is pasted as values, the formula's own cell too.
    Figures of a partial period keep their mark the same way: copy a pivot
    value of a month labelled **partial**, or paste a marked total as values,
    and the cells keep the amber edge and say which days they cover.
  - **Totals over a whole list.** SUM, AVERAGE, MIN, MAX, COUNT, COUNTA and
    ROWS take a list written inside them, as in
    `=SUM(FILTER('Worksheet 1'!E:E, 'Worksheet 1'!C:C="West"))`,
    `=AVERAGE(TAKE(SORT('Worksheet 1'!E:E, 1, -1), 100))` or
    `=ROWS(UNIQUE('Worksheet 1'!C:C))`, and the list a formula spills, by its
    first cell: `=SUM(A1#)`. They cover every row of the list, past the 1,000 it
    shows; a filtered list is totalled by Snowflake. Where the whole list can't
    be covered (unique values, or the first rows of an unsorted table, past
    1,000 rows) the formula shows **#CALC!** and says so.
  - Query history lists each list's read, as **List formula**.
  - Snowflake works the list out over every row of that worksheet's table,
    whatever its search and filters show, in that worksheet's sort unless the
    formula sorts. Values typed over cells of the table are not in it. It is
    read again when the formula, a cell it reads, or the table is refreshed.
  - The cells it fills must be empty, or the formula shows **#SPILL!** and
    names the cell in the way. A list with nothing in it shows **#CALC!**
    unless FILTER says what to show instead. A restricted column can't be
    listed.
  - Other formulas read the list's cells, by address or as whole columns
    (`=SUMIFS('Worksheet 1'!E:E, 'Worksheet 1'!C:C, A2)` beside each value of a
    UNIQUE). A list only goes as a whole formula on a blank sheet, or inside
    one of the totals above; `A2#` is read by those only, and TAKE takes first
    rows only.
- **Grouped summaries** fill the cells from one formula too:
  `=GROUPBY('Worksheet 1'!C:C, 'Worksheet 1'!E:E, SUM)` lists each region with
  its total net sales and a **Total** row, and
  `=PIVOTBY('Worksheet 1'!C:C, 'Worksheet 1'!H:H, 'Worksheet 1'!E:E, SUM)` also
  gives a column for each status. The function is SUM, AVERAGE, COUNT, COUNTA,
  MIN, MAX or MEDIAN. Adjacent row fields or value columns are written as one
  range (`C:D`), others with `HSTACK`.
  - GROUPBY's further arguments are `field_headers` (3 adds a heading row),
    `total_depth` (1 total at the end, -1 at the start, 0 none),
    `sort_order` (which column of the answer, negative for largest first: `-2`
    with one row field sorts by the first value) and `filter_array`, a
    condition as FILTER takes. `=TAKE(GROUPBY('Worksheet 1'!D:D,
    'Worksheet 1'!E:E, SUM, 0, 0, -2), 10)` is the ten largest restaurants.
    PIVOTBY's are `field_headers`, the row total depth and sort order, the
    column total depth and sort order, and `filter_array`. It takes one column
    field and one value column.
  - They read every row, whatever the table's sheet filters or searches, and
    follow a column's custom sort order. Totals are Snowflake's own.
  - A summary shows at most **1,000 groups**. A cut one says so and has **no
    total row**, and a formula over its cells shows #CALC!. PIVOTBY with more
    columns than fit in 20 is refused rather than cut. Past 25,000 groups a
    summary cannot be re-ordered.
  - There are no subtotals: use a pivot for those. A table whose pivot hides
    small groups reads **hidden**, and so does a scheduled sheet's summary of it.
- A whole column of a worksheet whose rows all fit in what is loaded is read
  cell by cell, typed values included; Snowflake's total of a longer one leaves
  them out, and the cell's tooltip and the line beside the formula bar say so,
  with how many typed values were read.
- On a filtered or searched sheet, a formula of **that sheet's own** whole
  columns covers the rows left, and the line beside the formula bar says which
  (*42 of 78 rows: filtered on this sheet*). Choose **Use every row** there to
  total the whole table instead: the formula goes into **ALLROWS**, as in
  `=ALLROWS(SUM(E:E))`, which you can also type, and **Follow the filter** takes
  it out again. Inside ALLROWS every whole column is every row of its table, by
  Snowflake's own values; a range or a single cell of this sheet is still what
  it shows. As it is part of the formula, it goes with a copy of the cell or the
  workbook.
- Sorting the other worksheet reads again only what depends on the order:
  lookups, single cells and ranges of rows, not totals of whole columns. SUM,
  AVERAGE, MIN, MAX and COUNT of a longer range are worked out in Snowflake, and
  so are MEDIAN, QUARTILE and PERCENTILE of one column; other functions read up
  to 5,000 rows. A row very far down a very large table asks before it is read.
  A cell past the last row is empty. A cell formula names columns by letter:
  `Targets![Sales]` is refused, with the letter to write instead. Rename a
  worksheet and the formulas that read it change with it.
- A cell formula can also read a **pivot**'s cells, for a summary sheet built
  from it: `=Pivot!B2`, `=SUM(Pivot!B2:B7)`, `=COUNT(Pivot!B:B)`. The address
  is the one the name box shows on the pivot sheet: the pivot laid out from A1
  with its heading rows first, so under one heading row the first value is B2.
  The formula reads the pivot as last drawn, and follows it when it changes.
  The values are not saved with the workbook, so after the workbook opens a
  reference shows #N/A until its pivot sheet has been opened once. A cell
  beside the pivot is empty. Calculated columns do not read pivots. A formula
  that reads a pivot cell, or GETPIVOTDATA, is shown in the format the pivot
  shows that value with (currency, Millions, a percentage), unless the cell has
  a number format of its own. A formula that starts from such a cell, as
  `=B2-C2` does from B2, shows B2's format too, a few cells deep, Millions
  included; so does a total of cells (`=SUM(A1:A9)` from A1). Money divided by
  money (`=B2/C2`, `=A2/GETPIVOTDATA(…)`) is a ratio, shown as a percentage;
  divided by a number or a count it stays money. A formula entered with
  parentheses still open is closed, as `=SUM(A1:A9` becomes `=SUM(A1:A9)`, and
  no function is suggested for the letters of a reference (`Targets!C:C`).
- **GETPIVOTDATA** reads a pivot value by what it is rather than where it
  sits, so a summary keeps the right number when the pivot is rearranged,
  sorted or gains rows:
  `=GETPIVOTDATA("Sum of Net sales", Pivot!A1, "Region", "West", "Business date", "Jan 2026")`.
  The first argument is the value's heading or name. The second is any cell of
  the pivot's sheet. Then come field and item pairs, the item written as the
  pivot shows it (Jan 2026) or as stored (2026-01-01), ignoring case and in any
  order. A field left out is totalled, as in the pivot's subtotals and totals:
  with only Region it is the region's total, and with no fields the grand
  total. It returns the value the pivot shows, so a value shown as a %
  difference returns that percentage. A combination the pivot does not show
  (a collapsed row, a Top 10 rule, past the cell limit) is #REF!. As with
  `=Pivot!B2`, it is #N/A until the pivot's sheet has been opened since the
  workbook opened.
- A calculated column can look up in a blank sheet, so every row of the table
  gets, say, its rep's quota: `=XLOOKUP([Rep], Quotas!A2:A20, Quotas!B2:B20, 0)`
  or, with whole columns, `=XLOOKUP([Rep], Quotas!A:A, Quotas!B:B, 0)`.
  The match ignores case, the first match wins, and the last argument is what
  a row not on the sheet gets (blank if left out). Each range can have up to
  1,000 cells. The sheet's values are sent with the query, so after changing
  the sheet the table is read again when you go back to it. Pivots and charts
  can use the column like any other. It takes the format of the cells it
  returns, so a lookup of a money column is money.
- To match on two columns, such as Region and Month, join them with `&` on
  both sides: `=XLOOKUP([Region] & "|" & TEXT([Business date], "yyyy-mm"),
  Targets!A:A & "|" & Targets!B:B, Targets!C:C, 0)`, where column B holds
  months written as `2026-10`. The joined ranges must be the same size.
- Workbook files end in `.gridline`. They hold definitions only, never query
  results or credentials. Drop one on the window to open it; on Windows,
  double-click it.
- Opening a file or starting a new workbook replaces the one in the window. If
  it has changes that are in no file, Gridline asks first: **Save…** saves them,
  **Don't save** drops them, and **Cancel** keeps everything as it is.
- **On a hosted server that keeps workbooks** (your administrator turns this
  on), the File menu also has **Open from server…** and **Save to server…**.
  Once saved there, the workbook is kept under your name, changes save as you
  work, and **File › Save** also records a version. Reloading the page reopens
  it. If someone else saved it after you opened it, nothing is overwritten: a bar
  offers **Save as a copy…** or **Discard my changes and reload**.
- **Sharing:** the owner of a server workbook can use **File › Share…** to add
  people by Snowflake user name. They find it under **Shared with you** and open
  it view only: they can sort, filter and pivot, but nothing they change is saved;
  **Save as a copy…** gives them a copy of their own. Their queries run as them,
  so they see only the data they are allowed to see. Values you typed or pasted
  into cells are shown to them as you saved them. A restricted column opens
  hidden for them, but anyone who opens the workbook can lift the restriction in
  their own view and then see what their Snowflake access allows; the dialog says
  so and names the columns restricted. A name the server has no record of may be
  misspelt, so the dialog asks before sharing with it (**Share anyway**). Where
  there is an audit log, it records who opened a workbook shared with them.
- **Version history:** **File › Version history…** lists the saved versions of a
  server workbook, newest first, with who saved each. Pick one and choose
  **Restore this version** (owner only) to make it the current workbook; what
  you had is kept in the list first, so a restore can be undone. **Save as a
  copy** turns the picked version into a new workbook of your own.
- **Delete and the trash:** in **Open from server…**, **Delete** moves one of
  your workbooks to the trash, and the people it is shared with lose it too.
  **Trash** in the same dialog lists deleted workbooks, and **Restore** brings one
  back, with its history and sharing. Workbooks are removed for good 30 days
  after they were deleted.
- **Protect a sheet.** Right-click a worksheet tab and choose **Protect
  sheet…** to stop changes to its cells, notes and data validation: typing,
  pasting, filling, clearing and undoing are refused with a note saying how to
  unprotect. Tick *Allow formatting* or *Allow adding and changing calculated
  columns* to leave those open. Selecting, copying, sorting, filtering,
  searching, column widths, pivots, charts and exports still work. The tab
  shows a lock. **Unprotect sheet** in the same menu (or the command palette)
  lifts it, and a duplicated worksheet stays protected. Protection has no password: it guards against accidents, and
  anyone with the workbook can lift it. Snowflake data is never changed either
  way.
- **Print and PDF.** **File › Print…** (Ctrl+P) sets up the page: paper,
  orientation (Automatic turns a table wider than a portrait page to
  landscape), *Fit all columns on one page*, *Fit to one page* (the title,
  table and any charts shrink together onto a single page, down to 10%) or
  *Actual size*, column headings
  repeated on every page, gridlines, row numbers, and a title with the rows,
  search and filters printed. Print then opens the browser's print dialog,
  where you pick a printer or **Save as PDF**. It prints the rows loaded on the
  current page (up to the 500 a page holds), or the selected block when more
  than one cell is selected, or the whole pivot; to print other rows, go to
  their page or filter first. A pivot prints with its charts below it, each at
  its own size and never split across pages; untick **Charts below the
  pivot** to leave them off, and charts hidden in a collapsed chart area are
  not printed. Values print as the grid shows them, conditional
  formats included, always in the light theme. Each worksheet remembers its
  page setup, and printing from the browser's own menu uses it too. Ctrl+P waits
  while another dialog is open or a cell is being edited.
- **Export view as CSV** saves what is on screen. A pivot of months of the
  year by years has a last column, **Partial period**, that names the months
  covered only in part on each line. **Export all rows** streams
  the whole filtered result from Snowflake as CSV, TSV, JSON Lines, Parquet or
  Excel, up to 1,000,000 rows by default. CSV, TSV and Excel columns are headed as in
  the grid (*Target sales*); columns shown under the same name keep the table's
  own names. JSON Lines and Parquet, which programs read, use the table's column
  names (*target_sales*).
- **Where an export came from.** An Excel file ends with a **Provenance** sheet
  and a Parquet file carries the same items as file metadata: who exported it,
  when, the warehouse user and role the data was read as (as Snowflake reports
  them), the table, search, filters, sort, columns, calculated columns, the time the
  table was read as of, the rows written, whether every matching row is in the
  file, the warehouse query ID, the warehouse and its size (*DEMO_WH
  (X-Small)*), an estimate of its credits (*at most 0.0008 for 2.9 s,
  including writing the file*: the size's published rate times the export's
  time, not a bill) and the Gridline version. It counts and names the restricted
  columns left out (*Restricted columns left out: 2: Pay, Bonus*; names only,
  never their values). One that the file has in any form is named under *Uses
  restricted columns* instead, with how: *Transactions (shown as Sum of
  Transactions)*, or that the rows are filtered or sorted by it, or that it
  matches the two tables of a comparison. *Changed by a restriction* says what
  else went: *Shows Count of Rows instead of Sum of Pay*. A filter on a
  restricted column, or on one built from it, is named without its value (*Pay
  filter (value not kept)*). Calculated columns that the file does not have or
  read are not listed. Columns you hid on the sheet are listed as *Hidden
  columns not in the file*, and a scheduled email says the same. **Rows kept** gives a pivot's Top N or value filter in
  words, how many it kept of how many, where the rest went and any tie at the
  edge (*Top 10 Restaurant by Sum of Transactions; 10 kept of 9,300; the others
  are not in the file; 1 other ties with the 10th, left out by label order*). *All
  matching rows included* is then not a yes: it says that every matching row was
  read but the rule left some of the pivot's rows out. When a compared table has
  values for months or groups the pivot has no rows for, that line says so and
  **Left out of the comparison** names them. A scheduled file's email
  and its line in the list of runs say it too. A pivot's
  *Source columns* include the ones its filters read. Fields are named as the
  grid names them ("Business date (month)", "Labor %"), not by their column keys;
  a **Source columns** line maps each field read from the table to its column
  there and the type the warehouse declares (*Net sales: NET_SALES,
  NUMBER(18,2)*), which the Columns panel also shows under each field. A pivot compared with another table
  names that table and the warehouse query that read it. A pivot's **Pivot
  values** line numbers every value it reads, the compared table's too
  (*2. sum of Target sales from SALES_TARGETS*), and the **Value columns**
  line names each written value by them (*Attainment: sum of Net sales as % of
  sum of Target sales from SALES_TARGETS*, or *WoW: sum of Net sales as %
  difference from the row before* for a week over week). **Sorted by** says the rows' order
  (*Attainment under Dec 2025, largest first, within each group*, or *Region,
  A to Z*), and an Excel file's **Flags** line says what its better/worse columns mean:
  the direction, the on-plan band, and where they are left blank. A pack times
  each sheet from its first query.
  CSV, TSV and JSON Lines
  stay plain data so other tools can read them; after one of those exports,
  **File › Save export record…**, or **Save its record** in the message, saves
  the same items as a text note. A scheduled CSV, TSV or JSON Lines file gets
  that note beside it in the folder, named after it (`Orders 2026-12-28
  0700-record.txt`), and an email attaches both. A very large
  export prepared in Snowflake has a **Record** button beside it in **File ›
  Exports** that saves the note, with the rows written, whether the result is
  complete, the warehouse query ID and the file names. The note names fields as
  the grid does and lists the hidden columns the file is without.
- With a pivot showing, the same items read **Export full pivot**: they save
  every cell of the pivot, not only the cells on screen. A CSV, TSV, JSON Lines
  or Parquet file is a flat table with one line per row and column combination
  and a column for each value, without totals, for other programs. An Excel
  file (and a pivot's sheet in a scheduled pack) is laid out as the pivot is
  shown: a column for each row field, the column fields across ("West · Sales"
  when there are several values), a **Total** row for each outer group (over
  the group, or under it when the pivot shows subtotals at the bottom), a
  **Grand total** row and a **Total** column, the totals in bold. The pivot's
  Subtotals and Grand totals switches apply. The rows are in the order the
  pivot shows them: sorted by a value (in total, or under the column you sorted
  from, such as Dec 2025), each group's rows within it and blanks last, or by
  their labels A to Z or Z to A. A scheduled file ranks them again on each
  run, so this week's leader comes first. Each total is worked out by the
  warehouse for its group, so an average, a distinct count or a % of a target
  is right for the group, not a sum of the lines. Months, years, weeks and days
  are dates shown as the pivot shows them (May 2026, Week of Oct 19, 2026, 2026), so a spreadsheet
  still sorts and filters them as dates. A pivot with more than 25,000 cells is
  written one line per cell instead, and the Provenance sheet says so. A CSV
  file is one line per cell, unless a value is shown as a share of its group's
  total (% of parent row or column total), which says nothing without the
  totals: then it is laid out as the pivot is shown, with its subtotals and
  grand total. A value shown as a share of another total (% of
  grand total, of its row or of its column) is divided by that total there
  too, so each line has its share. It has no Other row; only an Excel file does. The pivot's filters and ranking apply. The file matches the
  pivot as shown: with **Leave out partial periods** on, the same partial weeks
  or months are left out (worked out again each time the file is written, so a
  scheduled file follows new data). With it off, the partial periods kept are
  marked as the pivot marks them: an Excel file shows "Oct 2025 (partial)"
  (the labels stay dates), "Q4 2025 (partial)" and "Oct 2026 (partial)" in
  a heading, and its Provenance sheet says which periods are partial. A month
  covered only in part in a pivot of months of the year by years (October of
  2025) has no heading of its own: its cells are in italics, and Provenance gives
  the days covered. A CSV or TSV keeps its labels and numbers as they are and
  adds a last column, **Partial period**, reading "yes" on the rows of a partial
  period; a partial column is headed "… (partial)". Its chart draws partial periods dashed or paler, with a note
  under it. A value
  shown against another (attainment, a variance to target) is followed in an
  Excel file by its better/worse column, marked as the pivot marks it: by the value's
  direction and on-plan band, with no mark on target, in a partial period or
  on a total that includes one. With more than one value under each column
  heading, an Excel file has two heading rows, as the pivot does: the month
  (or other column label) across its values, then each value's name; a CSV
  or other file keeps one row ("Oct 2025 · Sum of Net sales"). Each value has
  its own column with the pivot's heading, even one summary shown twice; and a value shown as a
  difference, a % difference or a % of another value is written that way, a
  percentage as a fraction (0.925 for 92.5%). A value shown as a % of the
  grand total, of its row or of its column is written as that share in an
  Excel file, worked out from the file's own totals; any other file leaves
  the column blank, headed "left out", and never sends the amounts in its
  place, so a pivot set up to show pay only as shares never sends the pay.
  The Scheduled exports form says so. In an Excel file, a difference
  or % difference from the previous column (this month against last) is
  worked out across the columns as on screen, with no column of its own under
  the first period and the Total, with its better or worse (none beside a partial period), and the
  email's summary reads it too. A difference or % difference from the
  previous row (this week against last) is worked out down the rows, each
  period against the period before whatever the rows' order (other rows in the
  order shown), within each group, blank in a group's first row and in
  subtotals and the grand total, as on screen. Other ways of showing a value,
  such as a running total or a share of the row, are written as plain values
  and their headings say so (the Scheduled exports form says so too). A pivot
  compared with another table (targets, a budget) has that table's values in
  the file, matched by the same fields as on screen and covering the same whole
  periods, so a value shown as a % of the target (attainment) is written too;
  a target with no sales of its own has a line of its own. Computed numbers are written
  to 15 significant digits, as a spreadsheet keeps them, and money to at most
  four decimals, so a large sum or difference reads -399297614.6 rather than
  -399297614.599976. A difference of money is written as money. An Excel file's
  Provenance sheet lists the filters, the value columns and the whole periods
  kept.
- **Number formats and dates in Excel.** An Excel file shows numbers as the
  grid does: money as dollars and cents (without cents in a pivot whose
  amounts are all a million or more, as on screen), percentages as percentages (to one
  decimal), and a pivot's values in the format chosen for them (Currency,
  Percentage, Number, Accounting, Thousands, Millions, with their decimals); a
  % of another value, such as attainment, is a percentage. Dates are real dates
  (a date and time where there is one), so they sort, group and filter as dates
  in a spreadsheet. The numbers stay exact: only how they are shown changes.
  The headings stay in view when you scroll, and a pivot's row labels too.
- **Conditional formatting in Excel.** An Excel file has the sheet's
  conditional formatting as rules of its own, so the colors follow edits made
  there: comparisons, text contains, blank or not, top and bottom N, color
  scales, data bars and icon sets. In a pivot they color the cells they do on
  screen, not the totals. Top N, scales, bars and icons rank the cells in the
  file. Rules that a file cannot carry (a formula, or a rule on a column that is
  hidden, restricted or written as plain values) are left out and named under
  *Conditional formatting left out* on the Provenance sheet, without what a
  hidden or restricted column is compared with. Other file types hold values
  only; their record says so.
- **Large exports** (only where the administrator turned them on). When more rows
  match than a direct download holds, **Export all rows** asks what to do:
  download the first rows now, or **Prepare in Snowflake**. Snowflake then writes
  the file in the background, so you can keep working or close the tab. **File ›
  Exports…** lists your files with their state (Preparing, Ready, Failed) and
  size, and a message appears when one is ready. **Download** saves it, **Cancel**
  stops one that is still preparing, and **Delete** removes a finished one. Files
  are kept for 24 hours, are written as one CSV, TSV, JSON Lines or Parquet file
  of up to 5 GB (use Parquet or fewer columns for more), and only you can
  download them. The question appears only when the number of matching rows is
  known: with a search or filters, count them first. Excel files and pivots are
  always downloaded directly.
- **Scheduled exports.** Described here as on your own computer; on a server,
  see *Schedules on a server* below. **File ›
  Scheduled exports and emails…** schedules the view or pivot that is showing.
  **Email…** in the bar above a pivot, *Email this pivot…* in its right-click
  menu and *Email this chart and its pivot…* under ⤓ on a chart open the same
  form. Give it a
  name (it starts as the sheet's name and how often it runs, such as
  *Worksheet 1 - Weekly*, or for a pivot whose sheet was not renamed as what it
  shows, *Net sales by region, monthly - Weekly*; it follows the **Every** choice until you type
  your own), a file type (Excel to start with for a pivot, laid out with its
  chart), and when it runs: once a week to start with, every day, every weekday
  (Monday to Friday), or once a month on a day you choose (1st to 31st, or
  the last day), at a time of day. A monthly schedule on a day a month lacks,
  such as the 31st, runs on that month's last day. Each run reads the table as it is
  then, with the view's filters, search and columns or the pivot's layout, and
  writes a new file named after the schedule and the date and time it ran, such
  as *Region-pack 2026-12-28 0630.csv*, to the *Scheduled exports* folder
  beside your saved connections. **Open folder** shows it. Once saved, the
  schedule is marked in the list and the dialog says *Scheduled: Worksheet 1 -
  Weekly, next run …*. That is all; **Schedule another view…** (or **pivot…**)
  opens the form again for one more. The form lists what
  is sent, starting with whether the file has a chart, and **More about this
  file** has the rest. **Schedule** stays in view however many schedules are
  listed; when the form is out of sight below them, it first goes to the form.
  Each schedule in the list says whether its file has a chart, when it runs
  next and how its last run went (*File saved, 6 rows*). Its **Runs** list
  each run with the ID of the query it read, to find it in Snowflake's query
  history; the last run's is also in the line's tooltip. **Run now** writes one
  at once, **Pause** stops it until **Resume** (a time that passes meanwhile is
  not made up for), and **Delete** asks in the row first (**Delete schedule** or
  **Keep**), then removes the schedule but keeps the files it wrote. Runs
  happen only while Gridline is running (it can start when you sign in to the
  computer, see below), and only on the connection the
  schedule was made on (the list names it): a run missed while Gridline was
  closed happens once when it next starts, and one due while you are signed in
  elsewhere, or not yet, waits and says so, then runs once you are. Schedule
  from the workbook's main connection; tables on its other connections cannot be
  scheduled yet. The same row limit as **Export all rows** applies. When a date filter names fixed dates (*Between
  Sep 1 and Sep 30*), the form warns that every run covers the same dates; change it
  to one such as Last calendar month or Last N days for dates that move on.
- **Start Gridline when I sign in to this computer.** Schedules on your own
  computer run only while Gridline does. This switch, beside that sentence in
  **File › Scheduled exports and emails…**, has the computer start it for you
  each time you sign in; **What a run needs** under it has the rest. It is off until you tick it, needs no administrator,
  and is offered in words once, with your first schedule. Untick it to stop.
  - It is still needed that the computer is on and awake at that time, and that
    you are signed in to it. A run missed otherwise happens once when Gridline
    next starts.
  - No browser window opens. Start Gridline as usual to see it: the one that
    runs already opens in your browser. The desktop app opens minimized; closing
    its window quits it, and its schedules then wait. **Quit Gridline**, under
    the switch, stops one that started by itself and has no window.
  - It goes back to the saved connection used last (**Remember this
    connection**). With a key pair, or an access token or password kept in this
    computer's password store, it signs in to Snowflake by itself. It cannot
    when you sign in on a page in your browser, when your account asks for a
    code or an approval, or when you disconnected before closing Gridline. The
    line under the switch says which it is beforehand. A schedule that is due
    then waits, and its line says why, until you open Gridline and connect. It
    never opens a sign-in page by itself, and a sign-in that is refused is not
    tried again; when Snowflake cannot be reached yet, it tries again a few
    times over about two hours.
  - The computer starts the program from where it is now. If you move Gridline,
    the switch says so and is off: tick it again. In a temporary folder, such as
    inside an opened zip file, it cannot be turned on. If you turn Gridline off
    in the computer's own list of startup apps, turn it on again there.
  - It is not offered where Gridline is hosted, nor on Linux without a desktop.
- **One Gridline at a time.** Starting Gridline while it already runs shows the
  one that runs, rather than a second that would run every schedule twice.
- **Schedules on a server.** Where Gridline is hosted and its operator turned
  schedules on, the server runs them with your computer off, as you and with the
  access you have at that time. Files are emailed, not kept, so each needs
  someone in **Email to**, at a domain the operator allows; there are no email
  settings to fill in. Only you see your schedules. Someone who reviews the
  audit log can pause one: its line says who did, with the reason if they gave one, and **Resume** shows
  both and asks first. The log records that you ended a reviewer's pause.
  Sending the same table to an address that a paused one emailed (with a new
  schedule, an address added to another, or a sheet added to one) shows who
  paused it and why, and asks first; if you go on, the log names the paused
  schedule beside the new one. After the server restarts,
  or when you have not come for 35 days, they say *Waiting for* you *to open
  Gridline*: open it once and they go on. So that this does not happen
  unnoticed, you are emailed a week before the 35 days are up, and when a run
  waits, at the address in **Email me here if it has to wait** (your sign-in
  name if that is an address). These messages hold no data. Each schedule says
  until when it reads as you, and what you were last sent.
- **Emailed schedules.** A schedule can email each file it writes: type the
  addresses in **Email to** (separated by commas or semicolons, at most 20;
  a space does not separate them, so `dm south@example.com` is named as one
  mistyped address),
  or change them later with **Email…** on the schedule (empty stops it). On
  leaving the field, any that are not addresses are named in red under it,
  all at once, until they are fixed. Set up
  email once with **Email settings…**. Type your address under **Send from**,
  or choose your **Email provider**: for Gmail, Outlook.com, Yahoo and iCloud
  the server, port, security and user name are filled in. Gmail, Yahoo and
  iCloud do not take your usual password from an app like this; each needs an
  **app password**, which the dialog links to where you make it (Gmail asks
  for 2-Step Verification first, and work or school accounts may not offer
  one). Outlook.com accounts take only a sign-in Gridline does not have, so
  send from one of the others or a company server. For a company mail server,
  ask IT for its name, port (STARTTLS on 587, or TLS on 465) and sign-in; a
  mail relay inside a company often needs none, and both stay empty. A refused
  password or a blocked port says what to do about it.
  **Send test email**, or Enter in the address
  beside it, checks them as typed, before
  **Save** keeps them. A kept password is used only for the server and user
  name it was saved with: for any other, type it again. The password is
  kept in this computer's password store, never in a file, and **Remove**
  forgets it, after asking and naming the schedules that email through it.
  Choosing **Schedule** with addresses typed before email is set up opens
  Email settings, and saving or closing them comes back to the form as you left
  it. Each message names the schedule, its rows and when it ran; for
  a pivot laid out in Excel it also gives the grand total of each value
  (*Sum of Net sales: $36,827,864,511,351.40*), so the headline reads without
  opening the file. A pivot with months (or other periods) across, or as its
  outer row field, first gives the latest complete one (*Sep 2026, the latest
  complete period*), and where the data ends when the run's own read of the
  dates tells: *(the data ends Oct 27, 2026)*, or for monthly figures *(the
  data ends with Oct 2026)*. When the data stops so long
  before the run that a whole period is missing, the email opens by saying so:
  *NOTE: the data ends Oct 27, 2026, 61 days before this run*. A file of rows
  says the same in its email and record. When a later
  period the pivot covers has no rows under its filters, the title says that
  too (*Aug 2026, the latest complete period with rows here; Sep 2026 has
  none*). When no period is whole, the email warns that the data may be late,
  unless the pivot's own date filter cuts the period: then it says which days
  the filter keeps. With months nested in another row field (Region then
  Month), its grand total alone. The grand total names the run it covers and
  any period it holds only part of (*Grand total, Nov 2025 – Oct 2026 (only
  part of Oct 2026)*; by weeks or days, its first and last day: *Nov 3, 2025 – Oct
  25, 2026*), and a rise in a difference reads with its "+". With one
  row field, the latest period also names its highest and lowest rows by
  their variance or attainment, when the pivot has one, else by the value the
  rows are ranked by: *Highest Region by Attainment: West, Attainment 103.2%* and *Lowest Region by Attainment: Southwest, Attainment 96.1%*. A list
  of one row field without periods (restaurants, regions) names its highest and
  lowest rows by the first value, with their other values beside it: *Highest
  Restaurant by Sum of Net sales: R1186, Sum of Net sales $3.1M; its Share of
  revenue 2.4%*. It is the highest by that value only. Rows that
  tie are named together (*Lowest Region by Sum of Net sales: East and North (tied)*), and when every
  row is the same one line says so: *Highest and lowest Region by Sum of Net sales: all 6 are equal*.
  When a Top N, a value filter or the row limit leaves rows out, both say so:
  *Lowest Region of the 7 shown by Sum of Net sales: East*.
  A pivot without column fields cut by a Top N or value filter (the regions
  under target, or the stores under target in each region) lists the rows it
  shows with their values, up to 25, each named by all its row fields (*West ·
  R1186*), under *The 2 rows the pivot shows*. A pivot with weeks, months or
  any other field across the top lists its rows too, with the latest columns
  that fit and the total: *The 6 rows the pivot shows, for the latest 2 of 4
  weeks and the total*, and a line says that the other weeks are in the file. A pivot with an **Other**
  line lists it last. The table has the sheet's conditional formatting (data
  bars are in the file only), and a month covered only in part has a star, with
  the days it covers under the table. When the file leaves out
  restricted columns, the message says which on a line of its own: *Left out: Pay, Bonus
  (restricted).* Those the file uses are on a line before it: *Uses restricted
  columns: Pay (shown as Sum of Pay).* A line after them says what else a
  restriction changed: *Because of a restriction, it shows Count of Rows
  instead of Sum of Pay.* A pack says it sheet by sheet where its
  sheets differ, and names a sheet that was held back (*The sheet Pay bands was
  left out because of a restricted column.*), as the file's Provenance sheet
  does; a filter on a restricted column is named without its
  value. The schedule form warns before you schedule a view or pivot that is
  filtered or sorted by one. Tick **Skip the email when there are no rows** (or
  set it under **Email…**) and a run with no data rows, only its
  totals, is not sent: the run log says *Not emailed: no rows this time, as
  asked*, and the file is still written. Late data is not a clean run: when the
  table has no rows at all for the export's dates (*Last calendar week*, but the data
  ends in October), the email is sent with a warning in its subject and first
  line, and the run log says which dates had no data. To tell the two apart, a
  run without rows counts the rows its date filters keep, and nothing else; an
  export without a date filter is not checked. A **Message** of your own, up to 300
  characters (set when scheduling or under **Email…**), opens each email above
  the summary: *Weekly sales by region: please send questions by Wednesday*.
  The numbers are laid out as small tables; a reader whose mail shows only plain
  text gets the same numbers as lines. The message also says what the file was filtered by (*Filtered: Region equals
  West*), and that an Excel file has a chart sheet when it has one. When the
  Excel file draws a bar, horizontal bar, stacked bar or line chart beside a
  pivot, the email shows that chart as a picture under its opening lines (up to
  four in a pack), drawn from the same rows, with the chart's data labels when
  it shows them and *(right axis)* beside a value on the second axis; a reader whose mail shows only
  plain text gets the text alone, and a pie or donut stays in the file. A pack
  gives each pivot sheet's, named for its sheet. Addresses typed with a name
  (*Jo Smith <jo@example.com>*) keep the name on the message's To line. The file is attached (a file over 20 MB is named instead, as it stays in the
  folder). The list and Query history say whom the last run went to; a file
  not emailed is named in red with the server and port it tried, what went
  wrong and what to check: the name was not found, the connection was refused
  or timed out, the security type does not match, the certificate is not
  trusted, or the server refused the sign-in, the sender or a recipient. A
  failed test email says the same. The file is written either way. A server without encryption is allowed only
  on your own computer.
- **When a run fails.** A run that wrote no file, or whose email did not go out,
  is said in a line above the sheet that names the schedule (*The scheduled
  export "Region by week" was written but not emailed on Dec 27, 11:44 AM*),
  within about a minute while Gridline is open. **Open Scheduled exports** shows the
  reason. The line stays, also after a reload, until you open that list or
  dismiss it, or until a later run succeeds.
- **Edit…** on a schedule changes its name, day and time in the same form. What
  it exports, its runs and whom it emails stay. With a new time it next runs at
  that time, never at one already past.
- **Made from a saved view.** A schedule made while a saved view is showing,
  unchanged, remembers it: its card says *Made from the view Leaders*. It is
  compared with that view, not with the screen, so looking at another view of
  the sheet is no change; the card says so only when the view itself was edited
  and saved, or deleted. Renaming the view is no change either. A calculated
  column made since is not in the view, so runs do not send it: the card says so,
  and **Add it to the view and send it** puts it in both, after asking.
- **Only what is listed is sent.** A file has exactly the columns the form
  lists. Hidden and restricted columns are never in it, also after a
  restriction has been lifted. A calculated column worked out from a hidden
  column is in the file, and the form says which. When a schedule made earlier
  still sends a column the sheet now hides, its card warns (*Runs of Region
  daily still send Target sales, hidden on this sheet*), and **Use this view**
  takes it out. A column restricted for everyone is left out of every run, and
  the card says so.
- **Changed since scheduled.** A schedule sends the view or pivot as it was
  when it was scheduled. When the sheet it came from now shows it changed (a
  value added, a filter, other fields), Scheduled exports… says so on the
  schedule: *The pivot on this sheet has changed since Region daily was
  scheduled (its chart was removed); runs still send it as it was then.* **Use this pivot** (or
  **Use this view**) sends it as it is now from the next run, keeping the
  times, the recipients and a name you typed. A name Gridline suggested follows
  what is sent, and the question says the new one. When that changes its rows, columns or sort it asks
  first and says what changes (*Leaders - Monthly would send only rows where
  Region is West*); the change history keeps the same words. For a view it names what differs (*now shows
  Net sales*, *no longer shows Status*, *sort*, *filters*, *search*, *conditional formatting*); for a pivot, *its row
  fields*, *its values*, *its filters*, *its sort*, *its chart was changed*
  and the like. A change it has no name for is said without one. A pack's
  sheets say so each. Renaming the tab is no change, nor is anything that a
  restriction itself took out of the sheet or the schedule, and a pivot is never swapped for the rows (while a pivot is
  not built yet, nothing is said). Schedules made before this version say
  nothing until updated.
- **Scheduling a report sheet.** A blank sheet with your own titles, comments
  and formulas over table worksheets and pivots can be scheduled too: show it,
  then choose **File › Scheduled exports and emails…** (**Schedule this
  report**). Each run works the formulas out again on the server over every row,
  as the tables are then; no figure the browser shows is copied, and filters and
  searches on the table worksheets are not followed. The file (Excel or CSV) has
  each filled cell where it is on the sheet, and the email shows them as a
  table.
  - What it works out: typed text and numbers; arithmetic, comparisons and `&`;
    the sheet's own cells and ranges; `SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`,
    `COUNTA` and `ROWS`; `MEDIAN`, `PERCENTILE`, `QUARTILE`, `LARGE` and
    `SMALL`; `COUNTIF`, `SUMIF`, `AVERAGEIF`, `COUNTIFS`, `SUMIFS`,
    `AVERAGEIFS`, `MAXIFS`, `MINIFS` over whole columns of one table;
    `XLOOKUP`, `VLOOKUP`, `MATCH`, `XMATCH` and `INDEX` with `MATCH` over a
    table's whole columns; `MEDIAN` or `PERCENTILE` of `FILTER` or `IF`; `IF`,
    `IFERROR`, `AND`, `OR`, `NOT`, `ROUND`, `ROUNDUP`, `ROUNDDOWN`, `ABS`,
    `INT` and `CONCAT`.
  - Grouped summaries: `GROUPBY` and `PIVOTBY`, and `TAKE` of one, over every
    row at each run, in the columns' custom sort orders, with the totals
    Snowflake works out. A cut summary has no total row, and one that can no
    longer be ordered or laid out reads `#CALC!`.
  - A total for each value: `SUMIFS`, `COUNTIFS` and the like with a range of
    the sheet's cells or `C1#` as one condition spill at each run as on the
    sheet, for up to 500 values, and `SUM` of one takes them together.
  - `MATCH` and `XMATCH` also find a value in the sheet's own cells or a list
    (`=MATCH("West",A1:A6,0)`), exact matches only.
  - Lookups find the first exact match in the table sheet's order, custom sort
    orders included, over every row. Approximate or binary matches, searching
    from the last row, stretches of rows and `INDEX` with a typed row number are
    refused when you schedule. A position (`MATCH`) on a very large table can be
    unavailable, and the run then says why.
  - Lists: `UNIQUE`, `SORT`, `SORTBY`, `FILTER`, `TAKE` and `CHOOSECOLS` over a
    table's whole columns spill at each run as they do on the sheet, up to 1,000
    rows and 20 columns, and a formula can read one by its cells or as `C1#`,
    totals included. A total over a list that is cut short reads `#CALC!` rather
    than add up part of it, and the email says which lists were cut.
  - Pivots: a cell of a pivot (`=Pivot!B2`) and `GETPIVOTDATA`. The pivot sheet
    has to have been shown once. Each run builds the pivot again and finds the
    figure by its row and column items, not by its place, so a region that moves
    keeps its cell; one that is gone reads `#REF!`. Values only: type the
    labels, or list them with `UNIQUE`.
  - Refused, naming the cells, as soon as the form opens: a pivot's headings,
    labels, ranges, **Other** lines and values shown as a percentage, rank or
    compared table; other blank sheets; single cells of a table; other
    functions; a table worksheet or pivot with typed values or on another
    connection; or a formula that keeps filters it was typed with. At least one
    formula has to read a table or a pivot.
  - A figure that would use a restricted column is refused when scheduling, and
    reads *restricted* in later runs if the column is restricted afterwards
    (`IFERROR` does not hide that); the email and file name the column. A sheet
    cannot apply a pivot's **Hide groups under**, so conditional counts, sums
    and averages of a table whose pivot hides small groups read *hidden*, on the
    sheet and in the file and email, along with lookups and anything worked out
    from them (see *Hiding small groups* for everything a sheet may not read of
    it). A figure read from such a pivot is hidden where the pivot hides it; if
    another pivot of the table has since been set to a stricter limit, all of
    that pivot's figures read *hidden* until you choose **Use this sheet**.
    This applies as soon as hiding is turned on, to schedules made before it too. It also says when a
    calculated column the sheet reads has changed; runs use it as it was until
    **Use this sheet**.
  - The sheet is sent as it was when scheduled. **Use this sheet** on the
    schedule puts your changes in. It takes no other sheets, and it holds up to
    500 rows, columns A to AZ, 1,000 filled cells, 5 table worksheets, 10 lists
    and 5 pivots (500 of their cells).
- **Scheduled packs.** An Excel schedule can write several views and pivots
  into one file, a sheet each, such as a Monday pack of the region pivot and
  the targets behind it. Schedule the first as Excel (.xlsx), then show each
  other view or pivot and choose **Add this view** (or **Add this pivot**) on
  the schedule. When that would send more than the schedule does now (every row
  where its sheets are filtered, other columns, another table), it first says
  what would be added and to whom it goes, and asks. A pivot shown with a chart is drawn with it: the file has a
  real chart beside the pivot's cells (bar, horizontal bar, stacked bar, line,
  pie or donut; a scatter, KPI or waterfall stays on screen), so each run's
  chart shows that run's numbers. The chart plots a pivot with one row field:
  its rows (not the Grand total) against each column label of the value, or
  the row totals for a pie. A line chart of two row fields and no column
  fields, such as Region then Month, is drawn as on screen: a line for each
  region (up to 8 lines, as on screen) across its months, leaving out the
  subtotals; a value it also plots is a line of its own for each region. It keeps the chart's title (its own, or the one
  shown, such as *Sum of Net sales by Region*), values drawn as lines over the
  bars (a combo chart) or beside a line chart's own, and its target as a dashed line (bar, stacked bar and
  line charts). It sits beside a pivot up to 12 columns wide, and below a wider
  one, so it is seen on opening. A chart shown largest first is largest first
  in the file too, and a ranked Region then Month line chart keeps its months
  in date order; such a chart holds a copy of its values, so it does not
  follow edits to the sheet, and Provenance says so. Provenance names the chart,
  its lines and target, or says what was left out. Each sheet is named as its worksheet tab is (*Monday sales*,
  *Worksheet 2*, *Pivot*), as is the sheet of any Excel export. A name the
  pack already has gets a number (*Region (2)*), and the status says so in case
  it was added twice. The list names the sheets in order, and **Remove**
  takes an added one out. Each run reads every sheet in turn and writes them
  into one file with a last *Provenance* sheet describing each; if any sheet
  fails, the run fails and no file is written. A pack holds up to 10 sheets.

Each Snowflake connection keeps its own workbooks, so switching accounts or to
the demo data never opens worksheets against the wrong tables.

## Settings beside the grid

The Pivot panel and the settings for charts, calculated columns, pivot values
and row comparison open to the right of the grid, which stays visible and
usable. A chart is kept as it is drawn, so Escape, **Done** or switching
worksheets closes its settings and leaves it as it stands. Switching worksheets
closes open settings.

## Pivot layout and chart tables

- **Layout.** In the Pivot panel, *Row labels* is Compact (every row field in
  one indented column) or Tabular (a column per field, labels repeated on every
  row, for copying). *Subtotals at* puts each subtotal on the group's own row
  or on a row after it. *Sort as one list* (with two or more row fields; ticking it
  sets Tabular and turns Subtotals off, and says so) ranks every innermost row together when the pivot
  is sorted by a value, as a flat table sorts: the worst region-month first,
  whatever its region, each row naming its groups. A scheduled file keeps the
  same order. *Trend* adds a column with a small line or column chart
  in each row of every value across the pivot's columns, from the first column
  to the last (put a date grouped by month in Columns for a trend over time).
  It charts what the value cells show, so a value shown as a percent of the row
  total charts the percents; running totals and comparisons show a dash. The
  highest point is a solid green dot and the lowest a hollow red ring (in
  columns, the green and red columns); hover a trend to read it in numbers.
  Trend needs exactly one column field, and the trend column comes after the
  Total column, so with many columns scroll right to it. None of these asks
  Snowflake anything again.
- **Moving fields without dragging.** The ⋯ button on a field, or a right-click,
  lists every move: to Rows, Columns, Values or Filters, up or down, or off the
  pivot. In the field list, a date offers **Add to Columns by month** and **Add
  to Rows by month**, in one step, or names the grouping it has there. A command
  that needs something first says what under its name. Arrow keys and Enter choose;
  Escape closes the menu.
- **Keyboard.** A chart is one Tab stop. The arrow keys, Home and End move
  between its bars, points or slices, each read with its value, and Enter or
  Space shows a mark's rows, as a click does.
- **View as table.** The ▦ button on a chart switches between the chart and its
  numbers. A new chart starts as a line for dates along its axis (a line per
  region for months by region, or for Region then Month down the rows), or
  bars in the pivot's order, which follow a sort of the pivot. Two or three dates with several series start as
  bars side by side, with the pivot's rows along the axis; *Order* in the chart's settings changes that.
- **Chart height.** The charts under a pivot keep a readable height however
  long the pivot is (at least 240 px, or half the space in a short window), and
  take the space a short pivot leaves blank below its table.
  Drag the line above them, or Tab to it and press the Up and Down arrows
  (Home and End for the smallest and largest), to resize them;
  double-click it for the default height.
- **A chart as a picture.** The ⤓ button on a chart has **Copy as picture**,
  for pasting into a slide, document or email, and **Download PNG** and
  **Download SVG**. The picture has the chart's title, legend, plot and
  footnote (what the * after a part month means) on a
  white background, drawn at twice screen size so it stays sharp. A message
  says when it is copying and when it has copied; if the browser has not
  finished after a few seconds, it says so, and Download PNG still works. A KPI
  card, or a chart shown as a table, has no picture.
- **Axis labels.** When every category starts with the same phrase, such as
  "Week of", the axis leaves it out so the dates show ("Oct 26, 2026"); the
  hover text and the table view keep the whole label.

## Knowing what you are looking at

- **Formula references in colour.** While you type a formula in the formula
  bar, each reference (B2, E2:E5) is tinted in its own colour, and the column
  headings and loaded cells it points at carry the same colour.
- **Formats follow the figures.** A formula with no format of its own takes the
  currency or percent format of the first column it refers to, so `=SUM(E:E)`
  over Net sales reads `$36,827,864,511,351.40` even in a text column. So does
  a formula over another worksheet's table, such as
  `=SUMIFS('Worksheet 1'!E:E, 'Worksheet 1'!C:C, A1)`, once that worksheet
  has been shown this session. A count
  or a length (`=COUNT(E:E)`, `=LEN(A2)`) stays a plain number; set a format
  on the cell to show it another way.
- **Errors explained.** A cell showing an error (#DIV/0!, #REF! and so on) has
  a small red corner. Select it and the formula bar says what went wrong; hover
  it for the full explanation. A formula that cannot be used is refused with
  the place it goes wrong and, for a mistyped name, the nearest one ("Did you
  mean SUM?"); what you typed stays in the formula bar so you can fix it.
- **Commands.** Press Ctrl+Shift+P (⌘⇧P on a Mac), or the ⌕ button at the top,
  and type what you want to do: "pivot", "freeze", "export", "dark mode". Arrow
  keys choose, Enter runs, Escape closes and puts you back where you were.
  Recent commands come first, and each shows its shortcut. A command that is
  unavailable is greyed out with the reason. Some browsers keep Ctrl+Shift+P
  for a private window; the ⌕ button always works. Words that Help explains
  (last month, credits) find its answer here too.
- **Row density.** The ⇕ button beside the format controls steps the grid
  through Standard (the default), Comfortable and Compact rows. The header and
  the text size step with the rows, and your choice is kept in this browser.
- **Zoom.** The − and + at the foot of the window, beside the worksheet
  tabs, step the grid through 50% to 200%, or pick a level from the list
  between them; Ctrl with the mouse wheel over the grid does the same, and the
  command palette has Zoom in, Zoom out and Zoom to 100%. Only the grid
  changes size (the toolbars and panels stay as they are), so at 75% or 50%
  more rows and columns fit on screen, and the row at the top stays there.
  Each worksheet keeps its own zoom, saved with the workbook; new worksheets,
  detail worksheets and pivots open at 100%. Ctrl with + and − still zooms
  the whole page in the browser; at 200%, or in a narrow window, the page
  does not scroll sideways: the top bar's buttons and the footer wrap onto a
  second line, and the sheet tabs scroll on their own.
- **Greyed-out controls** say why they are unavailable: hover it, or click it and the
  reason appears at the foot of the window (for example "This is the first
  page"). It stays in the Tab order, so the keyboard reaches it too.
- **NULL and empty cells.** A cell that has no value in Snowflake (NULL) reads
  *null* in muted italics; a text that is empty stays blank. Typed values,
  formulas and calculated columns show their own results. Copying a NULL copies
  an empty cell.
- **While Snowflake works** the rows you were looking at stay on screen, dimmed,
  and cannot be changed. After a second a status at the foot of the grid counts
  the elapsed time, and after ten seconds says the query is still running.
  **Cancel**, or Escape, stops it and keeps the rows you had; with the keyboard
  in a panel such as Query history, Escape closes the panel first. Formulas
  being worked out show the same status without holding up the grid: **Cancel**,
  or Escape in the grid, stops them. Cells without an answer show `#STOPPED!`
  and ask nothing more until you choose **Go on**, in the message or beside the
  formula bar, or **Refresh**. A formula you type meanwhile is worked out as
  usual, and F2 then Enter goes on with one stopped cell. No percentage or
  time remaining is shown, because a query's progress cannot be predicted
  reliably. With nothing loaded yet, the status covers the grid instead.
- **No rows match.** When a search or filters leave no rows, the grid says so
  and lists each of them with a button to remove it, and **Clear all** removes
  them all at once. Under a date filter it also says where the data ends and
  offers the latest periods that have data; on a very large table no pivot has
  read yet, **Find where the data ends** asks before it reads the table.
- **Data freshness** shows when the rows on screen were read and when the table
  last changed. It also says where the data ends when that is more than a month
  ago (*Latest data Oct 27, 2026*; monthly figures end with their month,
  *Latest data Oct 2026*, and count as old from its last day, as emails and
  files say too): for a table this is read with its first rows,
  from its first date column; a very large view says it once a pivot by a date
  has read the dates. A blank sheet whose formulas read a table names the
  table in its heading (after the same note when known) and says when the latest
  read was; Query history has each query ID.
- **As of** (above the grid) reads a table as Snowflake held it at an earlier
  time, up to 90 days back and only as far as the table's history reaches. The
  time is saved with the workbook, and exports from the table say it in their
  record.
- **Frozen packs.** **File › Snapshot all tables at this moment** pins every table in the
  workbook to the same moment (a couple of seconds ago, since Snowflake reads
  only a time that has passed), so a month-end pack gives the same numbers when
  it is opened later. A bar then says the workbook is a frozen pack and the time
  it reads; **Read current data** removes the pins. A workbook counts as frozen
  only while every table is pinned to that same time, so changing one table's
  As of, or adding a table that reads live data, ends it. Snowflake keeps history
  only for a limited time set by your account (up to 90 days), so a pack can be
  reproduced only until then; after that the table cannot be read as of that
  time and Gridline says so. Pinning replaces any pins you had set table by
  table, and the demo data cannot be pinned.
- **Compute** shows the warehouse and an estimated credit cost for the last
  query and this session. It is an estimate, not a bill.
- **Refresh automatically** (the list at the right of the toolbar, *Manual
  refresh* by default) reads the table again every 5, 15, 30 or 60 minutes
  while the page is open and showing. Choosing an interval says how many
  queries an hour it runs and, from the last run, about what they cost; the
  same note stays on the list's tooltip. A table pinned with As of never
  refreshes.
- **SQL** shows the statement Snowflake ran for the current view, its query ID
  and timing, with Copy. On a blank sheet of formulas it lists what the formulas
  read, each with its query ID, to look up in Snowflake's query history. The app builds that SQL itself; the browser never sends
  SQL.
- **Query history** opens from **History**, beside SQL, and lists this
  session's views of the table, newest first: what ran (sort, filters, search
  or pivot), when, how long it took, how many rows it
  covered and its query ID, with Copy and, when you are signed in, a link to the
  query in Snowflake. It also lists the other questions asked of Snowflake
  about the table: counts, column statistics, lists of values, whole-column
  totals such as `=SUM(E:E)`, lookups and finds, each with the search (and the
  columns it was limited to) and filters it was asked under. A total with conditions states them (*Total of Net
  sales where Region is West*), and a copy that read its rows is one entry with
  all its reads and their time (*Copied 10,000 rows · 37 reads*). A sheet whose
  formulas read another worksheet's table lists those reads as *from* that
  worksheet; a blank sheet has its own Query history for them, opened from the
  **History** button. A pivot compared with another table lists that
  table's read too (*Compare with SALES_TARGETS*), and a read or question that
  failed is listed with the message it failed with. Every entry shows its estimated credits (query
  time × the warehouse size's rate, not a bill), and a pivot's time covers all
  of its queries. Unique rows read as such: *Unique rows · sorted by Rows ↓*.
  A count of all rows says where it came from: the query that counted (its
  time and query ID), *counted earlier this session* (with the earlier
  query's ID), *from table metadata, no query* (the demo), or *background
  count, finished 11:02 AM* where counts run in the background. A background
  count still running is not listed until it finishes.
  **All worksheets** lists the whole workbook's runs together, newest first,
  each under its worksheet's name, with **Go to worksheet** for those on other
  sheets; **This worksheet** goes back to the sheet's own, which for earlier
  visits means those run on a worksheet of the same name.
  **Return to this** asks Snowflake for that view again;
  Ctrl+Z puts back the sort, filters and search you had, and on a pivot the
  pivot too, in one step. A jump to a row far down is listed too (*Jump to row
  1,000,000,000 · sorted by Net sales ↓*). **Changes only** shows what was
  changed instead of asked: a column restricted, its restriction lifted, or a
  column built from it saved with **Save anyway**; values typed over cells, and
  notes; scheduled exports created, changed (**Use this view** and **Add this
  view** too) or deleted; and the history being cleared. Each has the cell,
  column or schedule, when, and the Snowflake user, never what was typed. A
  cell comes with the sort and the filtered columns at the time (*Typed a value
  in C3 (Target sales) · sorted by Month ↓*), as C3 is another row under another
  sort. Typing on a blank sheet is not listed.
  Run on your own computer, the history is kept after the page closes, for the
  account and user signed in: the latest 500 queries, 500 typed values and
  notes, and 500 other changes, for up to 90 days, in `query-history.json` in
  Gridline's settings folder. It is each person's own list, not an audit log
  across people, and it keeps no rows, typed values, note or search text, nor
  the value of a filter on a hidden or restricted column. Entries from before
  the page was opened cannot be returned to. A hosted deployment keeps none.
  **Clear history…** asks first, then deletes your queries on every table, from
  this session and from the file, for good. The changes stay,
  as the record of what was changed, with an entry saying the history was cleared.
  Scheduled exports of the table are listed too, from their
  own run log (each schedule keeps its latest 10 runs, also listed under
  **Runs** on its row in **Scheduled exports**, which says who made it:
  *Made by ANA on Dec 1, 2026*, and the columns each run sent:
  *Columns: Region, Net sales*): *Scheduled export
  "Daily sales"* with the date and time it ran, how long it took, how it went,
  its rows and its query ID. Under **All worksheets** they are listed as
  *Scheduled*. Their credit estimate reads *at most*, since their time
  includes writing the file. A deleted schedule's runs stay listed, as
  *Scheduled export "Daily sales (deleted)"* (the latest 20 deleted schedules
  are kept). *Count of all rows* is the whole table's count, so it is not
  named with the worksheet's filters or search.
