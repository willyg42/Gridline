# Manual testing guide

How to test Gridline by hand (or by an agent driving a browser), what to look
for, and how we decide whether something is a feature, a bug or a usability
problem. The automated tests in `scripts/test.ps1` prove the code does what it
was written to do. A manual pass checks that what it does is what a person
working in a spreadsheet would expect.

Use this guide for:

- a **feature check** after a change to the UI or the API (the smaller sections below);
- a **usability pass**, a wider walk through the product acting as a business user;
- a **release check**, the usability pass plus the real-account checks in section 7.

For sessions with real people, use [pivot-usability-test.md](pivot-usability-test.md).

## 1. What we are testing against

### The product, in one paragraph

A spreadsheet-first interface over very large Snowflake tables. The grid feels
familiar, Snowflake does the work, and the browser only ever holds a bounded
window of rows. See [current-state.md](current-state.md) for what works now and
[backlog.md](backlog.md) for known gaps. Anything in the backlog is already
known; do not report it again, but do say if it hurt more than the entry says.

### How we define a feature

A feature is done when all of these hold. A pass should check each one for
whatever it touches.

1. **It works on the happy path** with the demo data, from a cold start.
2. **It is discoverable.** A spreadsheet user can find it without being told: a
   visible control, a right-click entry, or a shortcut listed in the `?` sheet.
3. **It gives feedback.** Every action either visibly changes something or says
   why not. Loading shows a state, long work can be cancelled, errors say what
   to do next.
4. **It is reversible or confirmed.** Edits can be undone; destructive actions
   ask first (and only when work would really be lost).
5. **It respects the architecture.** The browser stays bounded (no unbounded
   download), queries are pushed to Snowflake, and the source table is never
   written. Typed edits are worksheet overlays, not data changes.
6. **It survives the workbook round trip.** Save, reload and reopen bring it
   back; runtime-only things (query sessions, page caches) do not leak into the
   saved file.
7. **It is honest about scale.** Counts, totals and ranges say whether they
   cover the whole table or only the loaded rows. Nothing presents a page or a
   filtered subset as the full table.
8. **It is documented**: a changelog entry in `changes/`, `current-state.md` if what works
   changed, and an item added to or removed from `backlog.md`.

### How we define usable

Judge a workflow by these questions. A "no" is a finding.

- **Familiar:** does it behave the way people expect from a desktop spreadsheet
  (keys, selection, undo, right-click, formulas)? If it deliberately differs
  (for example Ctrl+End stops at the last loaded row), is that explained?
- **Visible:** can you tell what state you are in (selection, filters, sort,
  search scope, which worksheet, which connection, how many rows are loaded)?
- **Consistent:** do the name box, the formula bar, the status bar, the footer
  and the grid agree with each other? Contradictory feedback is always a bug.
- **Forgiving:** can you recover from a wrong click, a wrong key or a failed
  query without losing work?
- **Fast enough to trust:** is there a loading indicator within a moment, and a
  way out of anything slow?
- **Readable:** is any text, number or date cut off, unrounded or ambiguous?
- **Explained:** when something cannot be done (read-only source, unsupported
  formula, row not loaded) does the message say why and what to do?

### Severity

- **Blocker:** loses or corrupts work, writes to a source, leaks a secret, or
  makes a core workflow impossible.
- **Major:** a core workflow works but misleads, contradicts itself or needs a
  workaround.
- **Minor:** rough edge, missing convenience, unclear wording.
- **Idea:** a suggestion beyond the current design.

## 2. Setup

### Run the app

Use the demo data so nothing depends on an account.

```powershell
$env:GRIDLINE_DATA_MODE = "demo"
$env:GRIDLINE_WEB_DIR = "web"
$env:GRIDLINE_OPEN_BROWSER = "false"
$env:GRIDLINE_ACCESS_TOKEN = "<a-long-random-string>"
$env:GRIDLINE_LISTEN_ADDR = "127.0.0.1:8790"
$env:APPDATA = "<a scratch folder>"      # keeps saved settings away from the real profile
go build -buildvcs=false -o <scratch>\gridline-test.exe .
<scratch>\gridline-test.exe
```

Open `http://127.0.0.1:8790/?token=<the value of GRIDLINE_ACCESS_TOKEN>`. `.\scripts\dev.ps1`
also serves `web/` from disk if you are editing as you test.

Rules for the test process:

- Pick a port nobody else is using, and stop **only the process you started**
  (by name or process id). Delete the binary, log and scratch folder afterwards.
- Never commit anything from the scratch folder.
- Clear the browser pane's local storage, session storage and IndexedDB when
  you finish, so the next pass starts clean.

### Test data

The demo is the `RESTAURANT_PERFORMANCE` table (about 1.25 billion rows,
generated): Order ID, Business date, Region, Restaurant, Net sales,
Transactions, Labor %, Status. It is deterministic, so values can be compared
between runs. Use it for everything except the real-account checks.

### Real accounts

Only with the owner's say-so, and then:

- Never type a password or key the owner has not given you for that run.
- Ask before creating or changing anything in the account (tables, roles,
  warehouses).
- Keep "Remember" off for test connections.
- Do not print or commit secrets, `.env`, key files or passphrases.

#### Signing in to the owner's test account

You do not need the owner's password. The owner's machine keeps a standing
**test connection** outside the repository, in `~/.gridline-dev/`:

- `gridline-test.env` holds the settings for a managed-mode run (`APP_DATA_MODE=snowflake`,
  key-pair sign-in, the test database and schema). `gridline-test.p8` is the
  private key. Both are on the owner's computer only. Never copy them into the
  repository, print them, or paste them into a message.
- The user it signs in as is a **read-only test user** with its own role and a
  small warehouse that has a monthly credit cap. Queries run as that user, never
  as the owner. If a file is missing, the connection has been removed: ask the
  owner rather than looking for other credentials.
- The data is one 5,000,000-row table, `GRIDLINE_TEST.DATA.ORDERS_BIG`: Order ID,
  Business date, Region, Restaurant, Net sales, Transactions, Status. Order IDs
  count up from `ORD-0000000000`, so row *n* is `ORD-` plus *n* minus 1,
  zero-padded, which lets you check a jump landed on the right row.
- Row search is off for this table (an operator setting), so searching returns a
  clear refusal. Use filters instead.

Start it from Git Bash (the file uses forward-slash paths and shell syntax):

```sh
go build -buildvcs=false -o "$SCRATCH/gridline-real.exe" .
set -a; . ~/.gridline-dev/gridline-test.env; set +a
export GRIDLINE_WEB_DIR=web GRIDLINE_OPEN_BROWSER=false
export GRIDLINE_ACCESS_TOKEN=<a-long-random-string> GRIDLINE_LISTEN_ADDR=127.0.0.1:8791
"$SCRATCH/gridline-real.exe" &
```

Pick any token with letters and digits only; a `<` in the shell is a redirect.
The token is required: without it, or with another, the server answers 401.
Open `http://localhost:8791/?token=<the token>`. The header says "Connected ·
hosted" and the source picker lists the test database. If the first screen
shows a spinner that never ends, the browser has an old workbook saved for a
table this account does not have: open the app on `localhost` instead of
`127.0.0.1` (a different address has separate storage), or clear site data.

Costs and limits: a first page costs a fraction of a thousandth of a credit.
Sorted deep jumps, pivots over all rows and exports of a few thousand rows are
fine. Do not start an export of the whole 5,000,000 rows, and do not create,
alter or drop anything: building a larger table (for example 100,000,000 rows to
test very deep jumps) needs the owner's approval first and is run in Snowflake's web console after
the owner has signed in themselves.

## 3. Driving the app with a browser tool

These quirks cause false findings. Know them first.

- **Typing is not key presses.** A `type` action sends text input and skips the
  grid's keydown handlers, so "type to replace a cell" can look broken when it
  is not. Use the `key` action for keyboard tests (`End`, `ctrl+ArrowDown`,
  `ctrl+s`, `Return`).
- **Screenshot before the first click after a page change.** The browser tool
  may refuse a coordinate click until you have taken a fresh screenshot.
- **Emulated viewport sizes** are unreliable after navigation. Open a fresh tab,
  navigate, then resize.
- **Cross-origin frames** cannot be inspected.
- **The clipboard cannot be read** in the browser pane, so copy and paste
  contents cannot be verified there. Check them with the unit tests or on the
  desktop window.
- **Downloads:** do not let a test write files to the owner's disk. Capture
  them in the page instead:

  ```js
  window.__dl = [];
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download) { window.__dl.push(this.download); return; }
    return click.call(this);
  };
  window.showSaveFilePicker = undefined;
  ```

  Then read `window.__dl` for the names. Do not start "Export all rows" on the
  billion-row demo; it starts a very large job.
- **`type` appends; it does not replace.** A box that already holds text (the
  Go to box starts with the current cell) ends up with both. Select first with
  `key` `ctrl+a`, then `type`. To clear a box use real `BackSpace` presses:
  `Delete` after `ctrl+a` may not fire the input event, so the app never learns
  the box was emptied.
- **Scripted events are not user events.** Setting `.value` and dispatching
  `input` or `submit` from `javascript_tool` often does nothing. Use `click` on
  the element's `ref`, and `form_input` for selects.
- **Saved state is per address.** `127.0.0.1` and `localhost` keep separate saved
  workbooks. A worksheet restored from an earlier run can point at a table or a
  query that no longer works. Switch address or clear site data before blaming
  the app.
- **Prefer text over pictures.** `read_page`, `find` and `get_page_text` show
  structure and wording; use screenshots for layout and visual checks, and zoom
  for small details.
- **Look at the toast.** Many actions confirm only with a short toast; read it
  right after the action.

### Verify before you report

Two real examples of findings that turned out to be mistakes:

- Typing into a cell "prepended" text. It was the tool skipping key events.
- File › New workbook "discarded work without asking". It asks when there is
  unsaved work; the tester had just saved.

Before reporting, repeat the step once a different way, and read the code or
the CHANGELOG if the behaviour could be deliberate.

## 4. Feature checks

Run the checks for the area you changed. Each line is an action and what should
happen. Anything else is a finding.

### 4.1 Opening data

- Welcome screen: **Explore the demo data** opens the table chooser; the chosen
  table, schema and all columns are selected; **Open worksheet** shows rows.
- The header shows the table, the row count (labelled as exact or not), query
  time and freshness. The count says whether it is the whole table.
- A new worksheet offers recent and starred tables.
- The demo database lists RESTAURANT_PERFORMANCE and SALES_TARGETS. Open
  SALES_TARGETS: 78 rows (six regions by 13 months) with Region, Month, Target
  sales and Target transactions. Sorting Target sales largest first sorts every
  row, a Region filter leaves 13, and a pivot by Region sums each region's
  months. Column statistics on it says "not available on the Sales targets
  demo table".
- Pivot Region by Sum of Net sales, then **Compare with** SALES_TARGETS: Target
  sales and Target transactions are listed and the panel says "Matched: Region
  with Region." Tick Target sales and apply: each region shows its sales and
  target, and the banner says "compared with SALES_TARGETS". Add Business date
  by month to Columns and show Net sales as the % difference from Sum of Target
  sales: whole months land within a few percent, marked better or worse, and the partial
  first and last months fall short. Add Status to Rows: the panel says
  "SALES_TARGETS has no Status field" and the targets go blank. Choose **No
  other table**: the target values come off. Save and reopen the workbook: the
  comparison is kept.
- Changing the page size changes the footer text and the rows loaded.

### 4.2 Selection and keyboard

- Click selects a cell; Shift+click and Shift+arrows extend; the name box and
  the footer selection summary match the grid.
- Arrow keys, Tab, Shift+Tab, Enter and Shift+Enter move as in a spreadsheet.
- Home, End, Page Up, Page Down, Ctrl+arrows, Ctrl+Home and Ctrl+End move the
  **active cell** (not just the scroll position), and the cell stays in view.
  Ctrl+End goes to the last row once the rows are counted; under an uncounted
  search or filter it counts the matching rows, then goes to the last one
  (unless the cell was moved meanwhile). Ctrl+Home returns to row 1 even
  after paging.
- Clicking a column letter selects the column; clicking a row number selects
  the row; the corner selects all loaded cells.
- Status bar shows Count, Sum, Average, Min and Max for numeric selections.
  A few Net sales cells sum as currency ($…); cells formatted as millions sum
  in millions; Net sales with Transactions together shows plain numbers.
  A selected column heading shows "All N rows" with figures for the whole
  result (compare with Column statistics; add a filter and check they change).
  On the demo table it says "Loaded rows only" until the large-table question
  has been answered once.
- The shortcut sheet (`?`) lists every key above, and each listed key works.

### 4.3 Editing, formulas, fill and undo

- Typing replaces the cell; F2 edits in the formula bar; Enter commits and
  moves down; Escape cancels. On a blank sheet type in B2, Tab, type in C2,
  Enter: the selection is B3, not C3. Click elsewhere, Tab, then Up and Enter:
  Enter goes straight down.
- With an input method on (for example Japanese), select a cell holding text
  and type: the composed text replaces the cell rather than joining the old
  value.
- Edited cells carry a marker and a tooltip saying the source is unchanged.
- `=` starts a formula with a function list that explains each function.
  Cell formulas read loaded rows only and say so, except whole-column
  references: `=SUM(F:F)` and `=COUNT(F:F)` match Column statistics for the
  column, change with a filter, and show *Loading…* only briefly. On a table of
  over 100 million rows, before whole-column formulas are agreed to, the
  formula asks **Read the whole table?**, naming the warehouse and its
  credits an hour (with a search on, and before agreeing, Column statistics
  asks **Read the matching rows?**, and after **Count** names the matching
  rows, such as 208 million of 1.2 billion; a Pivot on the demo table says
  Update reads about 1.2 billion rows); Cancel shows `#BLOCKED!`, and typing it in again asks
  again. On a `#BLOCKED!` cell the note beside the formula bar has **Ask again**:
  Continue fills the cell and the note goes, with no *Loading…* left behind. In a fresh tab, Insert › Pivot, Region in Rows, Apply: it asks
  **Read the whole table?** ("Building a pivot reads about 1.2 billion rows",
  "Continue covers pivots, and changes to them, on this table"). Cancel builds
  nothing and the panel stays open; Apply again and Continue builds it, and
  adding Status to Columns then applies with no question. Agreeing to Column statistics first does not answer for a formula:
  `=SUM(F:F)` still asks. The question ends "Continue covers whole-column
  formulas on this table until this tab is closed". After Continue, reload:
  the formula reads without asking. Type `=COUNTIF(C:C, "West")` a few
  seconds later: the toast says it runs over the whole table, as agreed for
  this tab. With **Don't ask again for any read of this table until this tab
  is closed** ticked, nothing on that table asks again.
  `=COUNTIF(C:C, "West")` and `=SUMIF(C:C, "West", E:E)` match the row count
  and Net sales sum with a Region = West filter.
  `=COUNTIFS(C:C, "West", H:H, "Open")` and `=SUMIFS(E:E, C:C, "West", H:H, "Open")`
  match the row count and Net sales sum with both filters; conditions no row
  meets give 0.
  `=XLOOKUP("<an order ID far down the table>", A:A, E:E)` shows that row's Net
  sales, as a filter on that order ID does; `=VLOOKUP(…, A:G, 3, FALSE)` its
  region; an ID that does not exist shows `#N/A`, or XLOOKUP's fourth argument.
  `=MAXIFS(E:E, C:C, "West")` matches the largest Net sales with a Region = West
  filter, sorted descending; `=INDEX(E2:E10, 3)` is E4.
- Everyday functions: in a cell `=TEXTJOIN(", ", TRUE, PROPER("north west"),
  MID("ORD-123", 5, 3))` gives `North West, 123`; `=NETWORKDAYS("2026-12-21",
  "2027-01-01")` gives 10; `=MEDIAN(E2:E6)` and `=SUMPRODUCT(E2:E4, E2:E4)`
  read the loaded cells; `=ISNUMBER(E2)` is TRUE on a number column. In a
  calculated column `=CHOOSE(QUARTER([Business date]), "Q1", "Q2", "Q3", "Q4")`
  and `=NETWORKDAYS([Business date], TODAY())` are computed in Snowflake.
- Right-click a calculated column's header: **Filter this column…** opens the
  filter panel on it.
- A calculated column `=E2/F2` names Net sales (E) and Transactions (F) in its
  hint, shows each row's ticket, and reopens as `=[Net sales]/[Transactions]`.
  Its Type starts as Currency (from Net sales); `=[Transactions]*2` starts as
  Number.
- A formula pointing at a row that is not loaded shows `#REF!` whose tooltip
  explains row numbering and names the loaded rows.
- `=LET(t, F1, half, t/2, t + half)` is 1.5 times F1; a calculated column
  `=LET(net, [Net sales], txn, [Transactions], IF(txn > 0, net / txn, 0))`
  matches Net sales over Transactions, and sorts on a real account; a name
  never given a value (`net / txn` with only `net`) is refused.
- Zoom: pick 50% in the footer's zoom list: the grid draws about twice as
  many rows and columns, − is greyed out and says why, the row at the top
  stays at the top, and clicking, selecting and opening a cell's note all land
  on the cell under the pointer; dragging a column edge resizes that column
  (when the columns are stretched to fill a wide grid, the edge moves a
  little less than the pointer). Narrow Order ID until its values end in "…",
  then double-click the edge: the column fits them; Ctrl+Z narrows it again.
  On a blank sheet, type a long number in A1 and double-click column A's
  edge: it widens to show the whole number. A single click on the edge
  changes nothing.
  The whole-table scrollbar still covers the
  grid's own. Ctrl+wheel over the grid or that scrollbar steps one level per
  notch. Set 150% on one worksheet: another worksheet keeps its own zoom, and
  a reload keeps both.
- Column groups: select Restaurant to Transactions and press Alt+Shift+→; a
  bracket spans them with a − on Transactions. Group Net sales and
  Transactions inside it: a second level and corner buttons 1, 2, 3. The inner
  − hides two columns (the query drops them) and puts a + on the next
  heading; corner 1 collapses both, 3 expands both; Ctrl+Z undoes each step;
  a reload keeps the groups and their state. Grouping Region to Net sales
  (crossing the group) is refused with a message.
- Type `=SUM(F:F)` and `=F1*2`, then hide a column to the left of F: both
  move one cell left, read `=SUM(E:E)` and `=E1*2`, and keep their answers.
  Hide the column itself: `#REF!`. Undo both: the letters are back as typed.
  On a table without row keys the cells you typed stay put throughout.
- `=SUM(E:E)` typed in a Region cell reads in dollars; `=COUNT(E:E)` beside it
  is a plain number.
- Ctrl+D and Ctrl+R fill and adjust references; the fill handle drags in all
  four directions.
- Undo and redo (Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z) cover values, formulas, formats,
  sorts, filters, searches, the column layout and calculated columns, and the
  toast says what was undone.
- Edits follow their row through sort and filter. Sort, filter and pivot run in
  Snowflake and do not see typed edits; check the UI does not imply they do.

### 4.4 Calculated columns and formats

- **Add calculated column** validates as you type ("Valid full-dataset
  formula") and rejects unsupported formulas with a reason.
- After saving, the grid scrolls to the new column and selects it.
- Number format: Automatic keeps stored values exactly; Number shows two
  decimals; a calculated result shows at most two; the formula bar still shows
  the full value. Currency and percent round as labelled.
- Increase and decrease decimals, alignment and Clear formatting work on a
  selection and report how many cells changed.
- Select a whole column (Ctrl+Space) and choose Accounting: press Ctrl+Down and
  the last rows show Accounting too; reload, and it stays. Clear formatting on
  the column brings back the source format.
- Editing and deleting a calculated column works, and Delete says what will be removed with it.
- Right-click Order ID's heading, choose Text to columns…: the hyphen and two
  columns are suggested and previewed. Split adds Order ID 1 (`ORD`) and Order
  ID 2 (the number) at the right end; on a Snowflake table they sort and
  filter. Ctrl+Z removes both.
- Select Region and Restaurant and press Ctrl+E. Beside the first row type its
  region's first three letters in capitals, a hyphen and the restaurant's
  number (`CEN-1001` for Central / R1001): the formula `=UPPER(LEFT([Region],
  3)) & "-" & RIGHT([Restaurant], 4)` is shown and the other rows are greyed
  with their own codes. Type a value that no pattern fits beside another row:
  the hint says so and Add column does nothing. Clear it and Add column adds
  the calculated column, filled the same way for every row.
- Add `=IF([Net sales] > 30000, "High", "Low")` and leave Type as Number: the
  words sit on the left. The heading has fx and a funnel; the funnel opens Filter on that
  column. Type a formula in a new column's settings and press Escape from the
  name: the settings stay open and say a second Escape discards it; the second
  closes them. An untouched dialog closes on the first Escape.

### 4.5 Sort, filter, search, find, go to

- Filter › Business date › Last calendar month (and Yesterday, Last calendar week, This
  quarter, Year to date) keeps only those days, counted from today; the
  matching-row count changes, and on a real table the SQL view shows
  `DATE_TRUNC` with `CURRENT_DATE()`, never a typed date.
- Header click selects the column (Shift extends, dragging selects several)
  and does not sort. The filter panel's sort buttons are named for the type and
  show which is pressed; Shift+click adds a second sort, up to four.
  Right-click offers the same, plus Clear sort.
- Ctrl+arrows stop at blanks. Past the loaded rows, Ctrl+Down and Ctrl+Up ask
  Snowflake: a full column reaches the table's last or first row without
  waiting for the count, and a column with blanks stops at the same cell it
  would with every row loaded (sorted and filtered too). A run longer than
  100,000 rows stops with a note, and pressing again continues; Ctrl+Space and Shift+Space select the column and row.
- Ctrl+Shift+Down from a cell in a full number column selects to the last row:
  the name box shows the whole range, the summary leads with "Rows 2–…" and its
  sum matches the column's total minus the rows above. Shift+Up shortens it by
  a row from the same start.
- Names: select F2:F4, type `Txn` into the name box and press Enter; the name
  box shows `Txn`, and `=SUM(Txn)` adds the three cells. Name a Ctrl+Shift+Down
  selection and `=SUM` of it matches the summary. In the Name Manager
  (Ctrl+F3) rename `Txn` and the formula changes with it; delete it and the
  cell shows `#NAME?`. Reload and the names are still there.
- A Net sales heading's filter button opens on Greater than with a value box;
  a Region heading's opens on the values to tick.
- Filter panel opens on the **selected** column. Right-click "Filter by this
  value" adds a chip; chips can be edited and removed; "Count matches" returns
  an exact filtered count, clearly labelled as such. Reload the page: the same
  count is shown again without clicking, and Query history lists no new count.
  Add a calculated column the filter does not use: the count stays.
  A Net sales greater than 35000 condition reads *Net sales Greater than
  $35,000* on its chip.
- Search (Ctrl+K) shows a loading state, marks matching text in the cells of
  the searched columns, and the search-column picker explains its scope and
  cost.
- Conditional formatting: a top N or color scale rule on a table with more
  rows than are loaded colors against the whole table (sort the column to
  check the top N cutoff), and changes when a filter is added. Net sales
  greater than or equal to 30000 colors a row of exactly $30,000.00.
- On a pivot of Region by month, ◧ lists the pivot's values. A color scale on
  Sum of Net sales colors every month's cells from red to green and leaves the
  Grand total row and column plain; the data worksheet has no colors.
- Add Sum of Net sales twice more, shown as % difference from the previous row
  and as a moving average: the rule's column list has three distinct entries,
  and a rule Sum of Net sales less than 117.5B colours only the plain sum's
  cells, not the % or moving-average cells.
- Data bars on Net sales: bars grow with the value, start at zero, keep showing
  on the hovered row and the active cell, and are measured against the whole
  table (the largest loaded value need not fill the cell). With negative
  values (a calculated `=[Net sales] - 30000`) the axis is inside the cell and
  negative bars are red, with a thin line at zero. A validation circle on a
  barred cell still shows. Arrows on Transactions: up for the top third of the
  range, down for the bottom third; Reverse swaps them; pointing at an icon
  names its band.
- A calculated number column such as `=IF([Net Sales] > 2000, [Net Sales], "")`
  loads on Snowflake, shows blanks where the condition fails, and totals.
- Find (Ctrl+F) goes through the loaded rows first, then, with Enter or
  Shift+Enter, to a matching row anywhere in the result (try an order ID a
  few thousand rows down, sorted and unsorted). A text with no match says "No
  matches in the whole table"; a match more than 100,000 rows away needs more
  presses, each saying how far it looked.
- Data validation: Data validation… on Region, a list of the six regions,
  Refuse it. Typing North is refused with a message and stays in the formula
  bar; typing west becomes West. The ▾ on the active cell and Alt+Down open
  the list; arrows and Enter choose. Switch to Keep it and mark it: North is
  kept and circled, its tooltip says why. Circle invalid data counts the
  loaded values that break a rule. The rule is kept after a reload.
- Tracing: put `=SUM(G3:G5)+G7` in a cell; Ctrl+[ selects G3:G5 and G7 and
  says "reads 4 cells"; Trace precedents outlines them in blue until Escape.
  On G4, Ctrl+] selects the formula; Trace dependents outlines it in green.
  `=SUM(G:G)` outlines the whole column. Sorting keeps the outlines on their
  rows; switching worksheets or editing a cell removes them. `=G3/0+G9` still
  traces both cells.
- Paste Special: copy a 2×2 block, pick another cell and press Ctrl+Alt+V; the
  dialog says the cells were copied in Gridline. Transpose pastes the block on
  its side; one undo restores it. Values pastes what a formula shows rather
  than the formula; Formats changes only the formats; Skip blanks leaves the
  cell under a blank copied cell alone. Text copied from another app greys out
  Formats.
- Write a note on D5 with owner Dana, then search for `Central` and open All
  notes…: the note's row reads "Order ID ORD-0000000005 · Business date
  2026-10-23 · Region Southwest", its Cell says "Under another sort, filter or
  search", and Go to clears the search and selects D5 on that order. Ctrl+Z
  brings the search back.
- Notes: Shift+F2 on a cell, type two lines and press Ctrl+Enter; the cell gets
  an amber lower-left mark and pointing at it shows both lines, which hide when
  the pointer leaves or the cell is right-clicked. Undo removes the note and
  redo brings it back; a reload keeps it; on a table with a row key, sorting keeps it on its row. The
  right-click menu offers Edit note… and Delete note. Go To Special, Notes
  selects it.
- Quick repeats: press Ctrl+Enter on a note, then at once Down and Shift+F2,
  type and Ctrl+Enter again: both cells have notes. On the billion-row demo,
  Apply a pivot, Cancel the question, Apply again at once and Continue: the
  pivot is built.
- Note owners and status: write notes on three cells, one owned by Priya, one
  by Sam marked Done, one with no owner. The done corner is grey; pointing at
  Priya's shows "Priya · Open". The owner box offers Priya and Sam. **All
  notes…** lists the two open notes with their cells (C4 and so on) and says
  "2 open notes and 1 done"; All plus Sam shows only Sam's; Mark done on
  Priya's greys its corner and Ctrl+Z reopens it; Go to selects the cell. A
  reload keeps owners and status. Change the sort on a table without a row key:
  the list still shows the notes, with Go to unavailable and a tooltip saying
  why.
- Go To Special (Ctrl+G, Special…): with `=1/0` in two cells, Errors selects
  just those cells and the summary says "2 separate cells"; typing 0 and
  Ctrl+Enter fills both, one undo brings both back, Formulas then Delete
  clears both and leaves the cells between them alone. Copy says it needs one
  block. A kind with no cells says so and keeps the dialog open.
- Go to (Ctrl+G) accepts `A1`, `E400`, and ranges. A row past the end lands on
  the last row with a note and closes the dialog; it never both errors and
  moves. Deep jumps say they may take longer.
- Filter Region with Is one of, type `Southeast` and press Enter without
  ticking: the filter keeps Southeast. Make a pivot worksheet, then go back to
  Worksheet 1: the Pivot button is not lit. On a table wider than the window,
  + Add calculated column comes after the last column and covers none; the
  command palette's Add calculated column… opens the same dialog. A pivot
  worksheet made from a pivot worksheet is titled "… pivot", not "… pivot
  pivot". The pivot panel's Sort and filter rows heading is the size of
  Rows and Layout.
- At 1400 pixels wide, note where the Pivot button sits, then search for
  `Central`: Matching rows appears in the line above and the toolbar does not
  move. Choose a saved view with a long name: the Views button keeps its width
  and the name is cut short. Changing the chart type in the chart dialog keeps
  the Chart type box in place.
- Unique rows with every column shown, Order ID included, asks first, then
  shows each row once with Rows 1 (the count tile 1,248,395,172); a filter of
  Rows greater than 1 leaves none.
- Query history (click the refresh time beside SQL) lists each view that ran
  on this table (sort, filter, search, pivot) newest first, with its time, duration, row count once counted and query ID.
  The view on screen is marked; Return to this restores an earlier one and
  Ctrl+Z puts back the sort, filters and search. Refreshing the same view updates its entry rather than
  adding one. On a live sign-in, Open in Snowflake opens that query's page.
  Run Column statistics, type `=SUM(E:E)` in a cell, turn on Unique rows and
  build a pivot: each is listed with its time and "about … credits", the unique
  view reads "Unique rows · sorted by Rows ↓", and the newest view stays
  marked On screen with questions listed above it. In demo data the
  whole-column total has a Copy query ID too. Choose All worksheets: a Pivot
  sheet's runs and Worksheet 1's are listed together, each under its sheet's
  name, and Go to worksheet opens the other sheet.
- Unique: with only Region and Status shown, the demo gives 6 combinations of
  208,065,862 rows; ORDERS_BIG gives 12 that add up to 5,000,000, each equal to
  the row count of the matching Region and Status filters. A filter on Rows
  keeps the combinations it meets; a filter on a hidden column narrows the rows
  before grouping. Turning Unique off drops sorts and filters on Rows and shows
  every row with the same columns.
- Filter Labor % Less than `22` (no sign): the chip reads Less than 22% and
  the rows match `22%`. Filter Business date Last calendar quarter: the chip names the
  quarter's first and last day.

### 4.6 Pivots and charts

- Compare a Region pivot of Net sales with SALES_TARGETS: Query history lists
  *Compare with SALES_TARGETS* with its time above the pivot. A pivot or row
  read that fails (for example while the warehouse is suspended) is listed
  with "Failed:" and its message, and the next read that works is a new
  entry.
- Chart a pivot of two values, one renamed "Sum of Net sales (Moving
  average)": the legend shows both names whole, and pointing at an entry names
  it. The chart builder's note says a line draws up to 400 points, a bar 100
  categories, and other charts 30.
- Add a calculated column `=[Net sales]-20000` with Display format
  **Accounting**: negatives read (1,500), its heading is not cut off, Ctrl+Z
  removes it and Ctrl+Y brings it back still in Accounting; edit it to
  Currency and it shows -$1,500.00. On a pivot with two values, right-click the
  second › Conditional formatting… and the new rule starts on that value.
- Write notes with Due dates of a past day and a later one: pointing at the
  first says "Overdue since …", All notes… lists it first in red, the
  summary counts 1 overdue, and the Overdue filter shows only it. Mark it done
  and it is no longer overdue.
- Write a note on Worksheet 1, open SALES_TARGETS on Worksheet 2 and write one
  there. All notes… › Show: All worksheets lists both with their worksheet's
  name, and the heading counts the workbook's notes. Go to on Worksheet 1's note
  opens Worksheet 1 and selects its cell.
- On a blank sheet enter `=0.1+0.2`, `503214914823.7` and `=A2*1.1-A2`:
  the status bar reads Sum 0.3 and 50,321,491,482.3701, and copying the
  cells gives 0.3 and 50321491482.3701, not longer float digits.
- Pivot Region by Sum of Net sales, compare with SALES_TARGETS (Target sales)
  and add Sum of Net sales as % difference from Target sales, with partial
  periods left out. In Sort and filter rows choose that value, Less than,
  and type -7.9 (the box reads This amount (%)): only Southwest is left, with
  its sales, target and Var % (none blank). Bottom 2 leaves Southeast and
  Southwest. Filter Sum of Net sales Greater than 6138000000000 instead:
  Central, Midwest and Northeast, and no row with a target but no sales.
  Schedule the Var % filter as Excel and Run now: the file has Southwest and
  the grand total only.
- On the demo data add a calculated column `=LOOKUP([Region],
  "DEMO.PUBLIC.SALES_TARGETS", "REGION", "TARGET_SALES")` and save: the rows
  load as before, no column is added and nothing is on the undo stack, and
  the dialog opens again with the formula and "Snowflake could not work out
  this column, so it was not added: …". Change it to `=[Net sales] * 2` and
  save: the column is added.
- Add a calculated column `=[Business date] - WEEKDAY([Business date], 2) + 1`:
  its type is Date, and Oct 27 2026 (a Tuesday) reads Oct 26 2026; Oct 25 (a
  Sunday) reads Oct 19. `=[Business date] + 7` reads a week later.
- Pivot Region rows by Status columns with only Sum of Net sales shown as %
  of grand total. Schedule it as CSV: the form says nothing about the share;
  Run now: each line has its share (about 0.033), adding up to 1, and no dollar amount.
  With % of row total, each region's lines add up to 1; with % of column total, each status's.
  Schedule it as Excel and Run now: each cell is a share (about 0.167), the
  grand total row about 0.333 per status, and the total 1; no dollar amount.
- Pivot Region rows by Business date (Month) columns with Sum of Net sales
  and Sum of Net sales shown as % difference from the previous column.
  Schedule it as Excel: the form does not say the change is written as values.
  Run now: in the file Central's Dec 2025 change reads 3.7% better as on screen,
  Oct 2025 (the first column) and Total have no change column, and Nov 2025 has no mark
  (against the partial Oct). As CSV the form says it is written as values.
- Pivot Region by Sum of Net sales and schedule it (File › Scheduled
  exports…): the row has no note. Add Sum of Transactions and open Scheduled
  exports… again: the row says the pivot on this sheet has changed since it
  was scheduled (its values), with Use this pivot. Reload the page before the pivot is
  rebuilt: no note (rows are showing). Rebuild it: the note is back. Press
  Use this pivot with Enter: the note goes, the status says the schedule now
  sends this sheet as it is now, focus is on its Run now, and Run now writes
  both values.
- Pivot Region by Sum of Net sales, File › Scheduled exports…, schedule it as
  Excel (.xlsx). Change the pivot to Region and Status, open Scheduled
  exports… again and choose Add this pivot: the row says XLSX, 2 sheets and
  lists Region and Region, Status. Run now writes one file with sheets Region,
  Region, Status and Provenance, with money as numbers. A CSV schedule has no
  Add this view.
- Pivot Region by Sum of Net sales, right-click West's value › New note…,
  write "West RVP owns this" for Dana and save: the value gets the amber mark
  and pointing at it shows the note. Sort smallest to largest and reload the
  page: the mark is still on West. On Worksheet 1, All notes… › Show: All
  worksheets lists it as Pivot, and Go to opens the Pivot sheet on West.
- Export a pivot by month with a Millions value and an attainment value as
  Excel: months open as dates, the value as millions and attainment as a
  percentage.
- Pivot Region and Month with an attainment value (% of another value) and
  sort it smallest to largest: the regions come in order of their attainment,
  and the months within each.
- Pivot Sum of Net sales by Region in Millions: it reads "$…M". Tick Labor %:
  it is added as an Average. Open a new pivot after one compared with
  SALES_TARGETS: Compare with says No other table.
- Open the demo table, add a Blank sheet, type West in A1 and
  `=SUMIFS('Worksheet 1'!E:E, 'Worksheet 1'!C:C, A1)` in B1: the large-table
  question names the table's size; after Continue B1 is West's Net sales.
- Write a note on Worksheet 1, add Worksheet 2, open All notes › Show: All
  worksheets and click Mark done: the note on Worksheet 1 reads Done there too.
- Rename a sheet and press Enter, then press an arrow key: the selection moves.
  Remove a pivot from its banner and press Ctrl+Z: the pivot comes back.
- With a pivot by region and month (business_date › Month) across by a
  column field, File › Export full pivot as Excel (.xlsx): the sheet has the
  column field across with a Total column, a bold Total row over each region,
  a Grand total row at the end, and the months read "Jan 2026" as dates. With
  Subtotals at the bottom, the Total rows come under each region. CSV of the
  same pivot is one line per cell, without totals.
- Pivot Region by Business date (month) with Sum of Net sales: right-click a
  Dec 2025 value › Sort largest to smallest. The rows rank by December (West
  first) and the banner reads "sorted by Net sales in Dec 2025, largest first". Write a
  note on a Restaurant cell with a past due date: its corner is red, and All
  notes lists it as "Restaurant R1001 · …". Give a calculated column a long
  name and sort by it: the heading stays on one line with its arrow.
- Click **Pivot** on a new data worksheet: the formula bar and name box are
  empty while the pivot has no fields. Tick **Unique rows** with every column
  shown: a message says there are no duplicates, and the **Rows ↓** heading is
  not cut off. In a pivot with Sum of Net sales and Sum of Transactions, open
  the second value's settings, change its field to Net sales and Show values as
  to % of another value: Compared with does not offer Sum of Net sales.
- On a pivot of Net sales by Region and Business date by month, show a second
  Sum of Net sales as % difference from the previous column with **On plan
  within (±%)** 1: changes under 1% read like 0.2% with no better or worse, and the
  tooltip says On plan. Compare a value with a target: the partial first month
  shows its share with no U.
- Export a pivot compared with SALES_TARGETS as Excel: the Provenance sheet
  has Warehouse user and Warehouse role lines (DEMO_USER and DEMO_ANALYST on
  the demo), and its Compared table line ends with a warehouse query ID.
- On a pivot with Sum of Net sales twice, change the second value's **Show
  values as** to % difference from the previous column: the cells change at
  once, with no loading and no new pivot query.
- Schedule an export of the demo table and click **Run now**, then open Query
  history: *Scheduled export "<name>"* is listed with today's date and time,
  its outcome, rows and Copy query ID, among the session's own reads.
- Schedule a pivot as Parquet and click **Run now**: the run reads Written and
  its .parquet file is in the folder.
- Sort the data worksheet by Net sales, then click **Pivot**: the new Pivot
  worksheet shows no Sort chip. On a blank worksheet,
  `=SUMIFS('Worksheet 1'!E:E, 'Worksheet 1'!C:C, "Central")` reads as money.
- Open SALES_TARGETS in a second worksheet (+). On the first, type
  `=SUMIFS('Worksheet 2'!C:C, 'Worksheet 2'!A:A, "West")`, `=SUM('Worksheet 2'!C:C)`
  and `=COUNTIFS('Worksheet 2'!A:A, "West")`: each shows a total (13 for the
  count), not #VALUE! or #REF!.
- Sort a Region × month pivot from a Dec 2025 value (right-click › Sort
  largest to smallest): the ↓ sits on that Dec 2025 heading, and a scheduled
  Excel export of it lists the regions in the same order.
- With Attainment, Var vs target and Var % compared with Target sales, set On
  plan within 0.5 on Var %: the other two show 0.5 in their settings, and a
  region within the band loses its better or worse in all three.
- On a blank sheet, type two GETPIVOTDATA formulas in B2 and C2 and `=B2-C2`
  in D2: D2 shows currency. In a pivot value's settings, change Labor % to
  Net sales: Summarize with turns from Average to Sum.
- Filter Status = Watch, then pivot Region against Sum of Net sales compared
  with SALES_TARGETS: only Midwest and Southwest show, and the grand-total
  target is theirs alone (about 92% attained).
- Rename a worksheet tab *West review* and export it as Excel: the file's
  first sheet is *West review*, then Provenance.
- At 1100 px wide with the Pivot panel open, the strip under the title shows
  every note whole, Data freshness on a second line, and the toolbar reads
  "Refreshed" with its whole time.
- On a Region × month pivot, click an indented month label: the selection
  box sits on it. Press Shift+F2: a message says notes go on values, and stays
  while you read it.
- Open **Query history** after the table loads: "Count of all rows" reads
  "from table metadata, no query" in the demo, with no time or credits. On a
  Snowflake table it has the counting query's ID.
- With Order ID shown, tick **Unique rows**: a message says every row has its
  own Order ID, with no question about reading the table. Click **Hide Order
  ID**: after the usual question, the grid shows each combination with its
  Rows count.
- After a scheduled export runs, open **Query history**: its entry has "at
  most … credits". Open its Excel file: Provenance lists "Warehouse: DEMO_WH
  (X-Small)" and "Estimated credits: at most …".
- On a Region pivot of Net sales and Transactions, select both values of the
  first row and choose **Millions** in the toolbar: both read in millions, and
  the status says "Sum of Net sales, Sum of Transactions: Millions". Press
  Ctrl+Z: both formats come back, with no new query.
- Export a Region × Business date (month) pivot to Excel with **Leave out
  partial periods** off: Oct 2025 and Oct 2026 read "(partial)" and still sort
  as dates. The Provenance sheet's "Partial periods" line names them.
- Export a Region × month pivot compared with SALES_TARGETS, with an
  Attainment value and On plan within ±1%, to Excel: "Attainment better/worse" follows
  Attainment with U and F as on screen, blank for the partial months and for
  the region totals.
- Right-click a pivot value › Number format…, choose Millions, Done: the
  keyboard is on the grid and Ctrl+Z puts the old format back. On a blank
  sheet, `=A1-A2` and `=SUM(A1:A2` over two GETPIVOTDATA cells in Millions read
  in Millions, and `=A1/A2` reads as a percentage.
- On a pivot with Difference from a target and On plan within ±1%, a
  region just under target reads with its minus sign and no better or worse; at 1400
  pixels the toolbar is one line and shows Number format on the pivot.
- On a blank sheet type `=SUM('Worksheet 1'!E:E)` (Net sales), then hide Order
  ID on Worksheet 1 and come back: the formula reads `D:D` and the total is
  unchanged.
- Schedule a pivot compared with SALES_TARGETS as Excel, Run now, and read
  its Provenance sheet: Value columns names each value, Sorted by and Flags are
  there, and the time is not 0.0 s. Delete the schedule: Query history still
  lists its run, marked "(deleted)".
- On a blank sheet type a long number in A1, right-click A's heading › Fit
  column width: the column widens to show it; Ctrl+Z narrows it again.
- Right-click a value of a Region pivot › Sort smallest to largest: the rows
  reorder at once with no "Building" state and no new query in Query history.
- On a blank sheet type `=MAX('Worksheet 1'!F:F)`, then hide Transactions on
  Worksheet 1 and come back: the cell shows `#REF!` and the formula bar says it
  points at Transactions on Worksheet 1, which is hidden.
- Select a pivot value, focus the Number format menu and press ArrowDown three
  times, then click the value and press Ctrl+Z: the format before the menu
  comes back in one step.
- With Update automatically off, add a value in the Pivot panel and close it
  without Update: a message says the changes are kept, reopening shows them,
  and the message's Update applies them.
- On a blank sheet named Worksheet 2 type 100, 200 and 50 in A1:A3 and
  `=SUM('Worksheet 2'!A:A)` in A4: A4 shows `#CYCLE!`, and
  `=SUM('Worksheet 2'!A1:A3)` in A5 shows 350.
- Build a pivot of Region by Quarter with a bar chart, schedule it as Excel
  and use **Run now**: the file's pivot sheet has a column chart beside the
  cells, a series per quarter over the six regions (not the Grand total),
  its value axis in trillions ($1.8T), and Provenance says "Bar chart by
  Region, a series for each of …". Add the pivot again as a second sheet:
  each sheet's chart reads its own cells.
- Make a Region pivot of Net sales and Transactions with a bar chart, tick
  Also plot › Transactions as Lines, set a target and Largest first. Its Excel
  file has one chart: Net sales as columns, Transactions as a line, a dashed
  "Target $…" line and the shown title, beside the pivot. Provenance names
  the line, the target and that the bars follow the sheet's order. A pivot of
  Region by Month (wider than 12 columns) has its chart below the rows. A
  pivot with Region then Business date (month) as rows and a line chart, run
  the same way, has a line for each of the six regions over its 13 months
  (Excel lists six series, each over its own rows), and Provenance says "a
  line for each Region".
- Type a whole-table formula such as `=SUM('Worksheet 1'!E:E)` on a blank
  sheet in a new tab and press Enter: **Read the whole table?** opens with
  Cancel focused, and pressing Enter again cancels it (`#BLOCKED!`, with the
  formula kept). Values typed on the blank sheet have no "Snowflake source"
  tooltip.
- On a Pivot worksheet with Update automatically off, add a field and close
  the panel: the bar reads "Changes waiting: open Pivot and choose Update",
  and the panel's heading reads "Changes not applied yet". Opening the panel
  takes the bar's note away.
- Run a local test mail server. In **File › Scheduled exports… › Email
  settings…** give it with security None, a sender and a password, and click
  **Send test email**: the test arrives, the password field says "Saved", and
  neither `mail.json` nor the log holds the password. Schedule a pivot as Excel
  with two addresses in **Email to** and click **Run now**: both receive one
  message with the file attached, and the row says "Emailed to …". The
  message's text has "Grand total" with a line for each value, as the pivot's
  grand total row reads. A pivot of Region by Business date (month) gives
  "Sep 2026, the latest complete period (the data ends …)" first and "Grand total, Oct 2025 –
  Oct 2026 (only part of …)"; a pack names each sheet's blocks
  ("Attainment · Grand total …"). Business date (month) as rows with Region
  across gives the same two blocks; Region then Month as rows names the run
  alone; Region by month across adds "Highest Region by <value>: …" and then
  "Lowest Region by <value>: …" under the latest month; with a chart card, the line naming the
  attached Excel file adds "It has a chart beside the pivot." A bar chart card sorted largest first is largest first in the file,
  and Provenance says its values are copied. `Jo Smith <rvp@example.com>` arrives with "Jo Smith" on the To line.
  Typing `dm south@example.com` in **Email to** names it whole as not an
  address. In **Email…**, Tab to Save and press Escape: the edit ends and the
  dialog stays open. Change the
  people with **Email…** (Enter saves, Escape cancels). Stop the mail server
  message with the file attached, and the row says "Emailed to …". Change the
  people with **Email…** (Enter saves, Escape cancels). Type `ana@example.com,
  ben; cy@` in **Email to** and press Tab: the field turns red and "ben and cy@
  are not email addresses." shows under it; fixing both restores the hint. Stop the mail server
  and run again: the file is written and the row says "Not emailed: 127.0.0.1 on
  port … refused the connection", with what to check. **Remove** clears the settings and the stored
  password. A server on another computer with security None is refused.
- Click **Pivot** on the data worksheet: the new Pivot worksheet says "Choose
  fields in the Pivot panel…", not Order ID rows, and the banner reads "Pivot:
  no fields yet". Close the panel: the prompt stays, and **Choose fields** opens
  the panel on the same worksheet. In a window about 1000 pixels wide, with the
  panel open, the prompt wraps and its button is in view without scrolling.
  Remove pivot after a build: the rows return, and the message says Ctrl+Z
  puts it back. Ctrl+Z in the grid brings back the same pivot; Ctrl+Shift+Z
  removes it again.
  Type in Search fields, close the panel and open it again: the search is empty
  and every field is listed.

- Rows Business date by Week, Sum of Net sales shown as % difference from the
  previous row: the first and last weeks (row 1 and the week of Oct 26, 2026
  on the demo) are tagged partial, their values are in italics, and the tag's
  tooltip names the days covered. Middle weeks are not tagged. Copying the
  last week's label copies "Week of Oct 26, 2026" alone. Filter Business date
  on or after a Monday: the first week is no longer partial.
- Business date by Week in Rows, Count of Rows shown as Moving average (4
  periods): the first three weeks show "—" saying there are fewer than 4
  periods, and each later week is the mean of it and the three before.
- Rows Business date by Day with two values: a line chart with the second
  ticked under Also plot draws all 365 days with no "Showing first" note, as
  plain lines; hovering shows a day's value, the axis labels all differ, and the
  title names both values.
  periods, and each later week is the mean of it and the three before. Add
  Status to Columns with the Total column on: Total shows the same weekly
  averages instead of "—". Business date by Day with Status across at the
  default 500-cell limit: days past the limit show "—" (cell limit), not $0.00.
- Rows Region then Business date by Month, no columns: a line chart has a line
  per region across the months, and the legend names the regions.
- A pivot of Region with Sum of Net sales and Sum of Transactions: create a bar
  chart, tick Sum of Transactions under Also plot and Draw them as Lines. (With
  Sum of Net sales and the same sum as a moving average, a line chart of both
  keeps both after a row field such as Status is added.) The
  net sales are bars, the transactions a line over them, and the legend shows
  the line as a line, in at most two lines; point at "+N more" to see the
  entries that did not fit. Tick Plot them on a secondary axis: the transactions
  line rises and falls across the plot against plain-number labels at the
  right, the left labels stay in dollars, and the legend reads "… (right
  axis)".
- Turn on Show data labels for a percentage value: labels read 118.0% beside
  134.1%, as the cells do, not 118% beside 134.1%.
- Pivot Business date by Quarter in Rows and a value shown as Difference from
  the previous row: the first and last quarters are tagged partial, and the
  second quarter's values are in italics with a dotted underline, because they
  compare with the partial first quarter. Pointing at one says "Worked out from
  a partial quarter (…: N of 92 days)". The quarters after it are plain. With
  a 4-week moving average by week, the first weeks whose window takes in the
  partial first week are flagged the same way. Tick **Leave out partial
  periods** and update: the first and last quarters go, no row is tagged
  partial, and the banner says "whole quarters only, … 1, 2025 – … 30, 2026"
  (the Grand total drops with them). Untick it: the partial quarters return.
  Grouped by Year it says no year is covered in full and shows them as before.
- A bar chart of a pivot by Business date (week) over a year draws every week
  (no "Showing first 30 categories"); its labels thin out to fit.
- Pivot Region then Business date by month with Sum of Net sales and Sum of
  Transactions, then a line chart of both with a target of `9,000,000,000,000`:
  the months run along the axis with a line per region and value ("Central ·
  Sum of Net sales"), no target line, and a note that Target $9T is above
  every value. Set Minimum `600,000,000,000`: the note counts the values
  outside the axis range.
- Rows Region, Sum of Net sales, a bar chart with a target between the largest
  and smallest region and Color bars by target ticked: the regions at or above
  it are green, the rest red, the legend reads "At or above target" and "Below
  target", and pointing at a bar says how far above or below it is. With
  Status in Columns as well the bars keep a colour per status.
- Rows Region, Sum of Net sales, chart type Waterfall with data labels: six
  green rises joined by dotted connectors, each labelled +$6.1T, then a blue
  Total of $36.8T level with the top of the last rise; the legend reads
  Increase, Total. Pointing at a rise says its change and running total. Edit
  it and tick First value is the starting balance: Central becomes a blue bar
  from zero. The option is hidden for other chart types. With 13 or more rows
  in a narrow card, names thin out but Total is always named.
- Make it a Horizontal bar with Largest first: the regions run down the left,
  largest at the top, bars from zero to the right. Type `lots` as the Target
  line and save: it is refused. Type a figure above every bar: a dashed line
  labelled *Target …* sits inside the axis; clear the box and it goes.
- On a line chart, set Vertical axis Minimum 200 and Maximum 100: it is
  refused. Set 100 and 200: the left axis runs 100 to 200 and reopening the
  settings shows both; clear them and the axis is automatic again. A pie has
  no Vertical axis settings.
- On a bar chart, ⤓ › Copy as picture, then paste into a document: the
  title, legend, bars and axis labels appear in their colours on white. The
  toast reads "Copying the chart as a picture…", then "Copied the chart as a
  picture".
- A chart of Sum of Net sales by Business date (week) labels its axis
  "Oct 19, 2026", not "Week of Oct 19…"; hovering a point names the week.
  Download PNG and Download SVG save files named after the chart's title,
  and the SVG opens on its own in a browser. A KPI card's ⤓ is unavailable
  and says why.
- Refresh a pivot worksheet on a real account: the grid goes straight from
  the old pivot to *Building the pivot table in Snowflake…* to the new one,
  never the table's rows. Escape during the build leaves *The pivot table was
  not built* with **Build it**, which builds it.
- Pivot creates a worksheet and runs in Snowflake. Filter its data worksheet and
  go back: the pivot is as it was, not out of date, and a line above it offers
  **Use Worksheet 1's filters**. Update and a reload keep its figures. Choose
  the button: it is built over that sheet's filters; one Ctrl+Z goes back.
- A value of Count distinct of Restaurant by Region gives each region's number
  of different restaurants (the grand total is the whole table's, not the sum
  of the regions); Median of Transactions sits between its Minimum and Maximum.
- On the demo data, add `=IF([Net sales] / [Transactions] > 20, "Big", "Small")`
  as a text column: it is in the pivot's field list, grouping by it gives two
  rows that add up to every row, filtering the sheet by "Big" keeps only Big
  rows, and selecting its heading counts the whole table. Text to columns on
  Order ID still makes two columns.
- On Snowflake, add a calculated text column (`=IF([NET_SALES] > 2000, "High", "Low")`)
  and a number column (`=[NET_SALES] / [TRANSACTIONS]`): both are in the pivot's
  field list; grouping by the first with the Average of the second gives one row
  per band whose counts add up to the table, and drilling into a band filters
  the new sheet by it.
- Put Business date (month) in Rows and show a value as % difference from the
  previous row: the first month is "—" and each later month is its change from
  the month before, to one decimal (also for a whole-dollar value).
- Add Sum of Net sales twice and show the second as a Running total: the Values
  chips, the chart's value list and its title read "Sum of Net sales" and
  "Sum of Net sales (Running total)".
- Pivot Region by month with two values and scroll right: the Region heading
  stays above the pinned region names. In the grid, scroll right, add and
  clear a filter: the name box says A1 and column A is in view.
- Pivot rows Restaurant › Business date with Count of rows and Average of
  Labor %: the pivot says only some cells are shown, and every restaurant row
  still shows its count and average, not "—".
- Sort a Region pivot by clicking its Net sales total, then choose Default row
  order and Update: the regions return to their own order. Sort again and put
  Status in place of Region: the statuses are not sorted by value.
- Fields can be added as Row, Column and Value; value display (percent of
  total, decimals) and Top N work; drilling into a cell opens the rows behind it.
  **+ Add value** adds Sum of Net sales, then Sum of Transactions, and so on.
- Search Southeast and sort by Net sales, then **Views › Save current view…**
  as *Southeast DM*: the button reads Southeast DM. Clear the search: it reads
  Views. Save that as *Everything*; saving *southeast dm* again is refused.
  Choose Southeast DM: its rows return; Ctrl+Z goes back. Reload: both views
  are listed with what they show. Rename one, delete it and press Undo in the
  toast, then **Show all rows**. On a blank sheet the menu is not shown. At
  1440 px wide the toolbar stays on one row with a view name on the button.
- Hide Net sales and save the view as *No sales*: its menu entry says 1
  hidden column. Show Net sales again: the button reads Views. Choose No
  sales: Net sales is hidden again, read once from Snowflake. Show all rows
  keeps the columns as they are.
- Clicking a pivot value shows the formula bar with its full value (read-only)
  and the name box with its address, B2 for the first value.
  Clicking a pivot value and pressing Shift+Down selects two cells; the status
  On a new pivot the first value added (ticked, dragged to Values or + Add
  value) replaces the starting Count of rows; give the count a format first
  and it stays.
- Clicking a pivot value and pressing Shift+Down selects two cells; the status
  bar shows their Count and Sum, Ctrl+C pastes them into a text editor as two
  lines, Ctrl+A selects the whole pivot, and Enter on a value opens its rows.
  Right-click a value: Copy, Sort largest to smallest, Sort smallest to
  largest, Show the rows behind this, Number format…, Conditional formatting…,
  Value field settings…, Pivot settings…. Number format… opens the Pivot panel
  at the value's format list; Conditional formatting… opens the rules panel.
  Sort largest to smallest orders the rows and is then greyed out; right-click
  a label and Sort Z to A orders them by label. A real click on Copy copies
  the cell.
  The formula bar shows the active value as a plain number (no float noise) or
  a label's text, and can't be typed into; leaving the pivot makes it typeable
  again, showing the grid's cell.
  With Sum of Net sales by month, the status bar sum reads in dollars and the
  drilled sheet is named like "Central · Nov 2025".
- Escape closes the Pivot panel from its field search, and Query history while
  the grid has focus.
- With Region in Rows, Business date by month in Columns and Sum of Net sales,
  Trend › Line adds "Trend · Sum of Net sales" with a line in every row and the
  grand total, without a new query; hovering one reads "From … to …; high …,
  low …" in the cells' currency format. A rising row keeps its solid green high
  dot on the last point. Columns shows bars instead (highest green, lowest red),
  None removes the column, and the choice survives a reload. Showing the value
  as % of row total charts percents; a running total shows a dash with a reason.
  Trend is unavailable with no column field or two of them.
- Chart on a plain table opens the pivot panel with an explanation; with a
  pivot it creates the chart. Charts show titles, legends, labels and say when
  they are truncated.

### 4.7 Worksheets and workbooks

- Add, rename (double-click or the menu), duplicate, move and delete worksheets
  from the tab strip and its right-click menu. A duplicate is independent of its
  original. Delete asks first and the last worksheet cannot be deleted.
- Click **+**, then press Escape (or Cancel) before choosing a table: the new
  tab goes and the worksheet you were on comes back as it was.
- Click **+**, then **Blank sheet**: columns A to Z, each heading one letter
  (not "A A"), rows drawn to the bottom of the grid at once, no query status or paging,
- Click **+**, then **Blank sheet**: the heading reads as the tab does
  (*Worksheet 2*); rename it in the heading and the tab follows, and the other
  way round. Then: columns A to Z, no query status or paging,
- A pivot value shown as % difference from the previous row: a change that
  rounds to zero reads `0.0%` with no better or worse, and its tooltip says No change.
- Click **+**, then **Blank sheet**: columns A to Z, no query status or paging.
- On a blank sheet beside two table worksheets type `='Worksheet 2'!C3`,
  `=SUM('Worksheet 2'!C2:C20)` and `='Worksheet 1'!D50000`: *Loading…*, then what
  those worksheets show. Sort Worksheet 2 the other way: the values follow, also
  after a reload. `=SUM('Worksheet 2'!E:E)` on a four-column table names the
  last column, and `=SUM('Worksheet 2'![Target sales])` is refused with the
  letter to write.
- Click **+**, then **Blank sheet**: columns A to Z, no query status or paging,
  and typing at once (no click) starts an entry in A1.
  Type a heading, `$120,000`, `95000` and `=SUM(B2:B3)`: the numbers are
  right-aligned, the sum is 215,000, and selecting column B shows Count and Sum
  with nothing asked of Snowflake. Filter, Pivot, Chart and search say why they
  are unavailable. Reload: the cells return. Rename that sheet Quotas, go to
  another worksheet and type `=Quotas!B4*2` (430,000) and
  `=SUM(Quotas!B2:B3)+'Quotas'!B2` (335,000). Build a pivot of Net sales by
  Region, then on a blank sheet type `='Pivot'!B2` (the pivot's first value,
  as its name box names it), `=Pivot!A2` (Central) and `=COUNT(Pivot!B:B)`;
  reload and the first reads #N/A, with a hint to open the pivot's sheet; open
  it, come back, and the values return. On the same sheet
  `=GETPIVOTDATA("Sum of Net sales", Pivot!A1, "Region", "West")` is West's
  value, it stays right after the pivot is sorted largest first, and with no
  field pairs it is the grand total; "Atlantis" in place of West is #REF!.
  Fill the first `=Quotas!B4*2` down a row and it
  reads `Quotas!B5`. A sheet name that does not exist shows #REF!. On Quotas
  type Central 500 and West 700 in D1:E2; on the table add a calculated column
  `=XLOOKUP([Region], Quotas!D:D, Quotas!E:E, 0)` (whole columns, read down
  to the last used row; `Quotas!D1:D2` works the same): Central rows show 500,
  West 700, the rest 0. Change 500 to 900 on Quotas and go back: the table is
  read again and Central shows 900. `Data!A1:A2` (a table's sheet) and a range
  of more than 1,000 cells are refused in the dialog with a reason.
- Reload the page: worksheets, order, names, edits, filters, sorts and layout
  return. The "Saved in this browser" label is accurate.
- File › Save downloads a `.gridline` file named after the renamed first
  worksheet, or the table. Open restores it; with unsaved work, Open and New
  workbook ask "Save changes?" first and keep the replaced workbook recoverable.
- Dropping a `.gridline` file on the window opens it.
- The saved file contains no query-session ids, cursors, cached pages or
  secrets. Read it as text to check.

### 4.8 Export

- **Export view as CSV** exports the loaded page and says how many rows.
- Right-click a worksheet tab › **Protect sheet…** › Protect: the tab shows a
  lock and the formula bar is read-only. Typing, Delete, paste, fill, Ctrl+Z, a
  note, data validation, conditional formatting and a calculated column are
  each refused with "… is protected … Right-click its tab and choose Unprotect
  sheet". Sorting, filtering, copying, resizing columns and a pivot still work.
  With *Allow formatting* ticked, bold and number formats work. Protection
  survives a reload and a saved file; **Unprotect sheet** lifts it.
- **File › Print…** and Ctrl+P open Print. With one cell selected it prints the
  loaded rows; with a block selected it offers Selection. Print opens the
  browser's dialog: the preview shows only the table, with the title, "Rows 1–250
  of …", headings on every page, currency and conditional colours as in the
  grid, and a wide table landscape and shrunk to the page width. With Fit to
  one page, a pivot with its chart, or the loaded rows, prints on a single
  page under its title and "Printed" date. Save as PDF works. Cancelling leaves the page as it was, and the paper and options are
  remembered for the worksheet after a reload. On a pivot it prints the pivot
  without its ↗ and ▶/▼ buttons, and its charts below it, without their
  buttons; the dialog says so, and unticking Charts below the pivot leaves
  them off. With the chart area collapsed the option is not offered. In the dark theme the printout is still light,
  with readable status badges and red negative formats. The browser's own
  menu (or Ctrl+P while the page has no focus) prints the same copy, not a
  blank page. In the desktop window, Print opens the system print dialog
  (not yet tried).
- Exports of all rows ask for a format, show progress, can be cancelled, report
  the file name, and for very large results explain they will be split into parts.
- Do **not** start a full export of the demo table.
- Round-5 fixes:
  - On a blank Quotas sheet, list regions in A2:A7 with targets in B2:B7 and put
    `=SUM(B:B)` in A9. A calculated column `=XLOOKUP([Region], Quotas!A:A,
    Quotas!B:B, 0)` fills every row instead of failing on mismatched sizes.
  - Build a pivot of Sum of Net sales by Region. On a blank sheet,
    `=Pivot!B2` and `=GETPIVOTDATA("Sum of Net sales", Pivot!A1, "Region",
    "Central")` show as currency; change the value to Millions and they follow
    once the pivot is drawn.
  - Compare the pivot with SALES_TARGETS (Target sales). Show Net sales as
    **% of another value** of Target sales: about 99%, marked better or worse, with no
    + sign. With Region and month in Rows, sort that value largest to smallest:
    the months inside each region go in order of the percentage shown.
  - Open a blank sheet, then the pivot sheet: Rows available shows the table's
    count, not 1,000.
- Pivot files match the pivot: build Sum of Net sales by Business date
  (month) with **Leave out partial periods** on, add Count of Rows, and add Net
  sales again shown as **% of another value** of Count of Rows. Export full
  pivot as Excel (in your own browser): the months are the banner's whole
  months, the third value column is the share as a fraction, and the
  Provenance sheet lists the value columns and the whole months kept. Add a
  running total value: its heading says "values, not running total", and
  File › Scheduled exports says so under Schedule this pivot.
- In the Pivot panel click Row for Business date, then choose Month beside it
  in the field list: the Rows chip says Month too, and Update builds a monthly
  pivot. Changing the chip to Quarter changes the field list as well.
- Pivot Region by month of Sum of Net sales shown as Difference from the previous
  column. In its value settings choose Millions: the grid shows 18,653.1M F and
  (1,170.6M) U at once, with no Update and no query.
- Pivot Region → Business date (month) → Status and compare with
  SALES_TARGETS (Target sales): the Region and month rows show the target,
  the Status rows show —, and the banner says SALES_TARGETS has no Status
  field. File › Scheduled exports says the targets are not in the file.
- Compare a Region pivot of Sum of Net sales with SALES_TARGETS (Target sales)
  and add Net sales again as **% of another value** of Target sales. Schedule
  it and **Run now**: the file has Sales, Target and the attainment (about
  0.92) for each region, and **Runs** in the list has the run's query ID. **Delete** asks
  in the row with **Keep** focused; Escape or Keep puts the row back.
- Build a small pivot (Region in Rows), then **File › Scheduled exports…**: the
  form says it schedules this pivot. Name it, choose Every Week, Monday, 06:30,
  and **Schedule**: the list shows "Every Monday at 6:30 AM", the next Monday
  "no chart" and "not run yet". **Run now**: the status names the file saved, and
  **Open folder** shows it in the *Scheduled exports* folder, a CSV with one
  line per region. Close Gridline past a scheduled time and start it again: the
  missed run happens once within a minute. **Delete** removes the schedule and
  keeps the file. In a managed deployment the menu item is not shown.
  With several schedules listed, at 1366x768: only the part between the title
  and the buttons scrolls, and **Schedule** is always in view.

### 4.9 Connections and real data (needs a real account)

Section 7 lists the checks that need a person to sign in. The checks below use
the standing test connection (see "Signing in to the owner's test account") and
are safe to run any time. `node scripts/live-check.mjs` runs the data-correctness
ones (exact count, deep jump, order across sessions, pivot totals, filtered
export, the refused search) against the API in about three seconds and prints
which passed; do that first, then check by hand how each looks:

`node scripts/live-check.mjs --new` runs only the newer ones, in about 40
warehouse queries: custom sort order with paging, MATCH positions, a median and
percentile under a condition, several conditional totals at once, grouped
summaries, a pivot of restaurants by week, the data's first and last dates, a
scheduled report sheet run now, and a table rule that restricts Net sales. It
runs a second, local-mode copy of Gridline with a temporary folder of its own,
so its rule, schedule and file never touch yours. Each statement stops after two
minutes. `--demo` runs those checks on the demo data with no connection; it
tries the script itself and proves nothing about the SQL.

- **Exact count.** "Rows available" shows 5,000,000 and says it is exact. A
  filtered count is a separate, explicit "Count matches" that reports its own
  time and the share of the table.
- **Deep jump.** Ctrl+G, `B4000000`: a "Locating row…" message shows, the cell
  lands on `2026-09-10` in row 4,000,000 (`ORD-0003999999`), within a few seconds.
- **Order is stable.** Sort by Region (many ties), jump to row 2,500,000, note the
  rows, click Refresh (a new query session), jump again: the same rows, in the
  same order.
- **Pivot totals.** Region by Status, count of rows: the four regions add up to
  the exact count and the pivot says its totals cover the full source.
- **Filtered export.** Filter Restaurant equals `R1891` (4,965 rows), export all
  rows as CSV: the file has a header and 4,965 data rows, all `R1891`, no
  repeated Order IDs.
- **Refusals are visible.** Type a search: the grid says the rows could not be
  loaded, why, and how to recover; clearing the search brings the rows back.
- **Cost line.** The header shows the warehouse, its size and an estimate of
  credits used today; it only moves when you query.

### 4.10 Appearance and access

- Dark, light and system themes: no unreadable text, no invisible borders.
- Narrow windows (about 700 px and 1000 px wide): the title, toolbar and
  footer stay usable; nothing overlaps; buttons are not pushed off screen.
- Everything reachable by keyboard has a visible focus ring; dialogs trap focus
  and close on Escape; icons have accessible names.
- Text and controls meet contrast guidelines (check with the page's own colours,
  not by eye alone).
- With Narrator (Windows) or NVDA: the grid is announced as a grid with its
  table's name; arrow keys read each cell's value with its column heading and
  row number; the row count is the table's, not the page's; a jump with the
  name box announces where it landed; sorting, filtering, a formula result and
  a pivot are announced once, politely, without interrupting. The automated
  part of this (roles, names, sizes, the active cell, the announcements) runs
  in `node scripts/smoke.mjs accessibility`; the listening part does not.

## 5. The usability pass

Act as a business user who knows spreadsheets and has never seen the app. Do
not look at the code first. Work through these tasks in order, using the demo
data, and write down hesitations as you go.

1. Open the demo table.
2. Find the ten largest `Net sales` rows.
3. Keep only the Central and West regions with more than 1,000 transactions.
4. Add a column for sales per transaction, rounded to two decimals.
5. Type a note over one cell, then undo it.
6. Total sales by region and status, then chart it.
7. Search for a restaurant and find a specific order.
8. Jump to a far row, then get back to the top with the keyboard.
9. Add a second worksheet on the same table with different filters; rename it.
10. Save the workbook, reload, and confirm everything is back.
11. Export what you see.
12. Try to break it: type into a formula bar with a bad formula, paste nonsense,
    open two dialogs, resize the window, press keys during a load.

For each task record: did it finish, how long it took, what you tried first,
where you hesitated, what the app said, and what you expected instead.

Then apply the "usable" questions in section 1 to the whole session, and look
for these recurring problem types:

- **Silent state:** the view changed but nothing says why (a filter, a search
  scope, an as-of time, a connection).
- **Contradiction:** two parts of the screen disagree, or a message says one
  thing while the grid does another.
- **Truncation and rounding:** cut-off numbers, unrounded floats, ellipsized
  headers hiding the difference between two columns.
- **Dead ends:** a message that says no without saying what to do.
- **Scale lies:** a total, count or range that quietly covers only loaded rows.
- **Lost work:** anything unsaved that disappears without a prompt.
- **Slow without feedback:** work longer than a second with no indicator or no
  way to cancel.
- **Keyboard gaps:** a mouse-only path to something a spreadsheet does with keys.

## 6. Reporting

Write the result so someone who was not there can act on it.

- **Scope:** build or version, data, window size, what was and was not tested.
- **What worked,** briefly, so a regression later has a baseline.
- **Findings,** most severe first. For each: a title, severity, the steps,
  what happened, what you expected, and why it matters to a spreadsheet user.
  Attach the exact wording of any message.
- **Limits:** what you could not test and why. Never imply coverage you did not
  have.
- **Suggestions,** ranked, separate from findings.

Then:

- Fix agreed findings as small pull requests with tests, a CHANGELOG entry and
  backlog updates, and check each fix in the browser.
- Add findings that are not being fixed to [backlog.md](backlog.md), with the
  reason (for example "deliberate: the source is read-only").
- Add a line to the log below.

## 7. Release and real-account checks

Run these with the owner, before calling a release finished. Each needs the
owner to sign in as themselves, which the standing test connection cannot do
(it is one fixed read-only user in managed mode). The checks in 4.9 do not need
the owner and should be run on every release.

- Connect with the owner's account; confirm queries run as that user and the
  header shows the right account, role and warehouse.
- **Remember** saves to the computer's password store and not to the
  profile file; "Forget" removes it; a restart reconnects without typing.
- Add a second connection; each worksheet keeps its own; closing one shows a
  sign-in-again notice with the matching saved connection selected.
- Open a table the role can see and one it cannot: the second fails with a
  clear, short message.
- Time travel: a worksheet read as of an earlier time shows the pinned time and
  its exports use the same time. `scripts/live-check.mjs` already checks the
  data side on the test table (same count and rows as of two hours ago, a deep
  sorted jump as of that time, and a clear refusal for a time before the table
  existed), so by hand only look at how the pinned time and the refusal appear.
- Large export (over about 5 GB) splits into parts, can be cancelled, and
  leaves nothing behind in the account.
- Spending: the estimate and the daily cap behave as labelled; a cap stops new
  warehouse queries with an explanation.
- Row comparison against a table that changed since the last look.
- On Windows, the desktop window: native open and save dialogs, autosave to the
  bound file, a double-clicked `.gridline` file opens in the running window.

## 8. Log of passes

| Date | Scope | Result |
| --- | --- | --- |
| 2026-12-20 | Full usability pass on the demo data: selection, editing, formulas, calculated columns, sort, filter, search, pivot, chart, navigation | Keyboard navigation keys, number rounding, new-column reveal, row-number width, Go to past the end, `#REF!` hint, filter default, chart without a pivot, search highlighting and cell-menu freeze were fixed afterwards. Open: Ctrl+End stops at the last loaded row by design. |
| 2026-12-20 | Workbook pass: worksheets, save, reload, CSV export | Saved-file naming and a worksheet tab menu added afterwards. Not covered: opening a saved file, Excel, Parquet and full exports. |
| 2026-12-20 | Real-data pass on the 5,000,000-row test table through the standing test connection: exact count, deep jump, sort order across sessions, pivot totals, filter, filtered CSV export | Counts, jumps, order and totals were all correct. A refused search left a blank grid with no visible reason (fixed: the grid now explains and offers "Try again"), and adding an identical filter repeated it (fixed). Open, in the backlog: Refresh returns to row 1, a sorted jump to row 2,500,000 takes about 16 s, the Go to box starts with text in it, and exports are named after the worksheet. Not covered: Excel, Parquet and JSON Lines exports, time travel, and the sign-in checks in section 7. |

## Scheduled email: filters and partial periods

- Filter Region = West, pivot by Business date (Year) with Sum of Net sales,
  schedule it as Excel emailed to an example.com address, and Run now. The
  message says "Filtered: Region equals West" and has no "latest complete
  period" block (neither year is whole); its grand total says "(only part
  of 2025 and 2026)", and both years are marked (partial) in the file.

## Keyboard focus after a redraw

- Reset the demo and use only the keyboard: Tab to Explore the demo data and
  press Enter; focus is in the table picker (not on the page). Tab to Open
  worksheet and press Enter: focus is on the grid. Open the filter panel,
  set a filter and press Enter on Apply: focus is back on the grid, and an
  arrow key moves the selection.

## Tab through the formula bar

- Open the demo worksheet, focus the name box and press Tab twice: focus is
  on the grid, A1 is still the active cell, it has no green triangle, and
  Ctrl+Z has nothing to undo. Focus the formula bar and press Enter: A2 is
  active and nothing was edited. Type in the bar and press Tab: the value is
  entered and the next cell to the right is active.

## Donut centre

- Pivot Restaurant by Sum of Net sales, keep the top 10, and add a Donut
  chart: the centre shows the ten slices' total (about $43.9B on the demo,
  not $36.8T), and its tooltip reads "Total of the slices shown: … · Grand
  total of every row: …".

## Sales targets export (demo)

- Open DEMO.PUBLIC.SALES_TARGETS, hide Target transactions, filter Region =
  West, and schedule it as CSV; Run now. The run is Written with 13 rows,
  and the file has the region and target_sales columns only, every row West.

## Totals and typed values

- Type 99999 over the first Net sales cell, select the Net sales column and
  choose Total all rows (Continue): the status bar reads "All … rows ·
  Snowflake values: 1 typed value on this sheet not included · …", and the
  column statistics status ends with the same note. Clear the typed value:
  the note goes.

## Charts by keyboard

- Chart a Region pivot and Tab to it: one stop, on the first bar, read as
  "Central · Total: …". The arrow keys, Home and End move between bars with
  an outline; Tab leaves the chart. Enter on a bar opens its rows on a new
  sheet.

## Names and states for assistive technology

- With a screen reader (or the browser's accessibility tree): the toolbar
  reads Columns, Filter, Views, Pivot, Chart and SQL without symbols; the
  search fields read "Search rows", "Search fields", "Search columns",
  "Search tables and views"; Refresh and Add worksheet are named. Columns
  and Pivot report expanded or collapsed as their panel opens and closes,
  and the active worksheet tab is "current". Tab into the source picker's
  and the pivot panel's search fields: each shows a focus ring.

## Top N over many rows (demo)

- Pivot Restaurant by Sum of Net sales and keep the top 10 (largest): ten
  rows, led by R2912 (about $4.44B), and the summary reads "Pivot:
  Restaurant · Top 10 by Net sales · totals cover the whole
  table", with no "cell limit reached" note. With a filter on the data sheet
  it ends "totals cover every row the search and filters keep".

## F6 between parts of the page

- Open the demo worksheet with focus on the grid and press F6 repeatedly:
  sheet tabs (the current one), Zoom out, the first toolbar button, the
  formula bar, the grid. On a new worksheet it stops at the table picker's
  search instead of the grid. Shift+F6 goes the other way. With the Columns panel
  open, F6 from the grid goes into the panel.

## Help

- On the welcome screen choose **New here? Start here**: Help opens on Start
  here with eight questions; "How do I…" answers are numbered steps. The
  arrow keys move between the tabs (Start here, Words used here, Keyboard
  shortcuts) and wrap; Escape closes Help and focus returns to the link.
- Press ? outside the grid: Help opens on Keyboard shortcuts. The palette's
  "Help: words used here" opens the glossary.

## A pivot's Query time

1. Open a pivot sheet and note the header's **Query time**; its tooltip says how many queries ran.
2. Open the Pivot panel and choose **Update** without changes. Parts reused from the cache are not added: the time falls (in the demo, from 168 ms to 84 ms) and the tooltip says how many were reused. Query history shows the same time for that run.

## The rows a filtered pivot shows, in its email

1. Build a pivot of Region with a value filter (for example Sum of Net sales less than an amount that keeps two or three regions), and schedule it with an email to an address at example.com through a local test mail server.
2. Choose **Run now**. Below the total of all rows, the message lists *The N rows the pivot shows*, each region with its values as the pivot formats them.
3. With a Top N of more than 25 rows, the list stops at 25 and says how many more are in the file.

## Restricted columns

1. On a table sheet, right-click the Net sales heading and choose **Restrict column…**. The dialog names Net sales and says a restriction is not access control. Choose **Restrict column**.
2. Net sales is hidden, and no hidden-column marker offers it. In the Columns panel its row reads "restricted · currency", its box cannot be ticked, and it has a **Lift** button.
3. Net sales is not in the filter column list, the search scope list or the calculated-column suggestions. A calculated column that names `[Net sales]` still works, and the Columns panel says it is built from a restricted column.
4. Reload the page: Net sales is still restricted. Choose **Pivot** to make a pivot sheet: its field list has no Net sales.
5. Back on the table sheet, choose **Lift** beside Net sales and confirm. The toast says it stays hidden. Tick it to show it again.

## Pivot updates after the first

1. On a table of over 100 million rows in your own account, build a pivot and choose **Update**: Gridline asks before reading the whole table. Choose Continue.
2. Change a field and choose **Update** again. It is not asked again, but a note (read out by a screen reader) says it is updating the pivot over the whole table, as agreed for this tab.

## The cost of automatic refresh

1. On a table sheet, set the toolbar's refresh list to **Every 5 min**. A note says it runs 12 queries an hour while the page is open and showing and, once a query has run, about how many credits an hour that is at the last run's cost.
2. Hover the list: its tooltip says the same. Set it back to **Manual refresh**; the tooltip returns to the plain description and no note appears.

## Area charts

1. On a pivot with a chart, choose the chart's ✎ and set **Chart type** to **Area**. The chart below the pivot fills under its line, from $0, as you choose it.
2. The target line and the vertical axis bounds are offered, as for a line chart. Save, reload the page and open the dialog again: it still says Area.
3. Export the pivot as Excel (.xlsx). The file's chart is an area chart, and its Provenance sheet calls it an Area chart.

## Ranks across all groups

1. Build a pivot of Region then Restaurant with Sum of Net sales, and show it as **Rank largest to smallest**: restaurants are ranked 1, 2, 3… within each region.
2. Change it to **Rank largest to smallest, across all groups**: each restaurant's rank is now its place among every restaurant shown, and the regions are still ranked among themselves.

## Filter values without repeated queries

1. On a table, open **Filter** on Region (on a table of over 100 million rows in your own account it asks **Read the whole table?** once for the tab; Cancel says the values are not listed, and a click in the box asks again) and wait for its values; Query history shows one *List of values*.
2. Close and open it again, or sort the grid and open it: no new *List of values* runs.
3. Type part of a value: the list narrows with no new query while the first list was complete (it does not say *most common values*).
4. Choose **Refresh**, then open the filter: the values are read again, once.

## A lookup on several keys (Snowflake)

1. On a table with location and item columns, add a calculated column `=LOOKUP([Location], "DB.SCHEMA.FORECAST", "LOCATION", "UNITS", [Item], "ITEM")` against a reference table keyed by both. Each row shows the units of its location and item; a pair with no match is blank.
2. Point it at a table where one location and item pair repeats: the column is refused, naming both key columns and an example pair.
3. Give a value without its key column (five arguments): the usage message says what LOOKUP expects.

## Enlarging a chart

1. On a pivot with a chart, choose ⤢ on the chart's card. The chart fills the window over a dimmed workbook, with its title and **Close** focused.
2. Press Escape: the dialog closes and focus is back on ⤢.
3. Enlarge it again and click a bar: the value's rows open on a new sheet and the dialog closes. Delete that sheet.

## Axis titles

1. Open a bar chart's ✎ and type a horizontal and a vertical title under **Axis titles**. The chart shows the horizontal one under the category labels and the vertical one turned up beside the value labels, as you type.
2. Choose Pie: **Axis titles** is hidden. Choose Bar again and **Done**; reload, and the titles are still there.
3. Export the pivot as Excel (.xlsx): the file's chart has both axis titles.

## Notes stay with their row after a sort

1. In the demo, open SALES_TARGETS (its rows have numeric keys), right-click Target sales on row 5 and add a note.
2. Sort Target sales smallest to largest, then largest to smallest: the note's marker stays on the same region and month, wherever that row is, and no other row shows it.
3. Type a value into another row's cell, sort again: the typed value moves with its row too.

## LOOKUP with several keys, and the argument help

1. Add a calculated column and type `=LOOKUP(`: the help shows LOOKUP's arguments, not another function's. Type `MA`: it shows MAX, the first suggestion.
2. Type `=IF(LOOKUP([Region], "T", "K", "R") > 1, `: the help shows IF, the call still open.
3. In the demo, save `=LOOKUP([Region], "DEMO.PUBLIC.SALES_TARGETS", "REGION", "TARGET_SALES", [Business date], "MONTH")`: it is not refused as an invalid formula, and the message says LOOKUP runs once you connect to Snowflake.

## Partial periods on charts

1. On the demo table, pivot by Business date grouped by Month with Sum of Net sales, and add a bar or line chart.
2. The first and last months (Oct 2025 and Oct 2026) are named with an asterisk, drawn pale with a dashed outline, and the note under the chart says which days each covers.
3. Hover a pale bar: its tooltip ends with the same note. Whole months are drawn as before.

## Pivot rows as one sorted list

1. Pivot Region then Business date (Month) with Sum of Net sales, Row labels Tabular, Subtotals off. *Sort as one list* is available; with Compact, Subtotals on, or one row field it is not, and says why.
2. Sort largest first by the value (Sort and filter rows, or the value header): rows are grouped by region.
3. Tick *Sort as one list*: the largest region-month comes first whatever its region, and every row names its region.
4. Schedule the pivot as Excel and Run now: the file lists the rows in the same order.

## Focus after deleting and closing

1. Open **File › Scheduled exports…** with the keyboard and press Escape: focus is back on **File**.
2. Make two schedules, delete the first (Delete, then Delete schedule): focus is on the remaining schedule's first button. Delete it: focus is on the schedule Name field.
3. In Email settings, choose Remove…, which names the schedules that email through them, then Remove settings: focus is on the Mail server field.

## Search leaves out a restricted column

1. In the demo, search `29586.6`: rows whose Net sales is $29,586.60 come back.
2. Clear the search, restrict Net sales, and search `29586.6` again: no rows. Searching `Central` still finds rows.
3. Open the search scope list and choose Reset: the search still names its columns (not Net sales), and `29586.6` still finds nothing.

## Matching rows already known

1. Search for one order ID: the result is one row on one page, and Matching rows shows 1 at once; its tooltip says every matching row is loaded.
2. Filter Region equals West, select a number column by its letter and open Column statistics: once its Rows figure appears, Matching rows shows the same number, "from the column profile", with no Count matches run.
3. Change the filter: the tile goes back to Not counted until it is counted or known again.

## A restriction covers every sheet of the table

1. On a sheet of a table, right-click a number column's heading, choose Restrict column…, and confirm. The dialog says it is hidden on every sheet of this table.
2. Open another sheet of the same table (a pivot sheet included): the column is hidden and restricted there too.
3. Add a sheet and choose the same table: the column is not in the column list, has no sample values, and the opened sheet has it restricted.
4. Lift it on any one of those sheets: it is lifted on all, and stays hidden until shown.

## No value list for a comparison

1. Open Query history, then open a number column's filter (its operator starts at Greater than) and type a number: no "List of values" run is added.
2. Change the condition to Equals and click in the value box: one "List of values" run is added and suggestions appear. On the billion-row demo, before lists of values are agreed to, the panel says to press ↓ instead, and ↓ asks. With Is one of there, the menu opens with **List values…** and only that button (or ↓) asks.
3. A date column with Before or Between adds none either.

## A sorted file without subtotals keeps the groups' order

1. Pivot Region then Status, Sum of Net sales, Subtotals off, sorted largest first: the regions are ranked by their totals on screen.
2. Schedule it as Excel and Run now: the file lists the regions in the same order, not alphabetically, each region's statuses largest first.

## Highlight changes is not the better or worse mark

1. Show a value as % difference from another value, Higher is better, and set **Highlight changes of at least (%)** to 2.
2. A change of 5% is bold with a bar; its tooltip says it is at or over the 2% highlight. A change of -0.1% still reads U, and its tooltip says it is under the 2% highlight.
3. Set **On plan within (±%)** to 2: the -0.1% change loses its U.

## A pivot sheet does not sort the rows it hides

1. Sort a sheet by Net sales, largest first, and build a pivot on it. Reload the page and open that sheet: Query history lists the rows read without "Sorted by".
2. With Update automatically off, change a field: until Update, the footer reads "Pivot not built", not a page of rows.
3. Remove the pivot: the rows are read again, sorted by Net sales, largest first.

## A column's filter opens under its heading

1. Choose a column heading's filter button (the funnel), or right-click the heading and choose Filter: the filter panel opens just under that heading.
2. Do it for the rightmost visible column: the panel stays inside the grid area.
3. Choose Filter on the toolbar: the panel opens under the toolbar button.

## A cut-off pivot offers its largest rows

1. Pivot Restaurant with Sum of Net sales on the large demo table: it stops at the cell limit (R10000, R10001…) and the banner shows **Show the 100 largest**.
2. Choose it: the pivot keeps the 100 restaurants with the largest Net sales, largest first, with Total of all rows, and the button goes away. Sort and filter rows shows Top/Bottom 100.
3. With a column field, a ranking already set, or no value, the button is not shown.

## Skip the email when there are no rows

1. Set up Email settings, then schedule a pivot of Region then Restaurant, Sum of Net sales, with a value filter that keeps nothing, emailed to a test address with **Skip the email when there are no rows** ticked.
2. Run now: the file is written and the run log says *Not emailed: no rows this time, as asked*. The schedule's line reads *Emails …, but skips a run with no rows*.
3. Loosen the filter so it keeps a few restaurants and Run now: the message is sent and lists each kept row named by its region and restaurant (*West · R1186*).
4. Under **Email…**, untick **Skip the email when there are no rows** and Save: the line no longer says so.

## Late data is not a clean run

1. On the demo table, whose data ends Oct 27, pivot Region then Business date (week) with a value filter, and filter Business date to **Last calendar week**. The empty pivot says there is no data at all for those dates and where the data ends, not that the value filter kept nothing.
2. Schedule it to a test address with the *no rows* option ticked and Run now: the email comes with *Check the data* in its subject and a warning first, and the run log says *with a warning: no data at all for Business date last week …*.
3. Filter to dates with data, with a value filter nothing passes: Run now says *Not emailed: no rows this time, as asked*.

## Edit a schedule

1. Choose **Edit…** on a schedule: the form below shows its name, day and time, and the keyboard is on the name. Escape or **Cancel** leaves it as it was.
2. Change the day and time and **Save changes**: the list shows the new time and next run; its file type, runs and recipients are the same.

## Two schedules asked to delete at once

1. With two schedules, choose **Delete** on both, so each asks *Delete schedule / Keep*.
2. Confirm the first: it goes, and the second still asks. **Keep** puts it back with focus on its Delete.
3. On an emailed schedule, after Run now the line ends *emailed*, and *Emails …* names the people once.

## Screen reader names and announcements (round 21)

1. With a screen reader on, Ctrl+PageDown to another sheet: it says the sheet's name and place, then its rows.
2. Open Conditional formatting from the command palette: the keyboard is on its column choice. Close it: the keyboard goes back.
3. Add a calculated column with `[Net sales] * 2` (no `=`) and Save: the keyboard goes to the formula, which reads its error and is marked invalid.
4. After a toast fades, the status line holds nothing.
5. In Scheduled exports, each schedule's buttons read with its name; sort chips read *Net sales, descending*; with a chart on the sheet the Chart button says how many.

## A restricted column's formulas stay out of the file

1. Add a calculated column `=IF([Net sales] > 1000, "High", "Low")`, then restrict Net sales.
2. Export the view (or a pivot by the new column) as Excel: the Provenance sheet names the calculated column with *Formula left out: built from a restricted column*, and no formula mentions Net sales.
3. Lift the restriction and export again: the formula is back.

## Query history names Run now and the file written

1. Make a scheduled export of a small pivot and press Run now on it.
2. Open Query history › All worksheets: the run reads *Run now "<name>"*, followed by its file name (*<name> 2026-12-25 1550.csv*). Connected to Snowflake, it ends with *by <user>*; a run at its time reads *Scheduled export "<name>"*.

## Arithmetic on a text column is stopped at save

1. Add a calculated column `=[Net sales] / [Order ID]` and press Save: the dialog stays open with *Order ID is text, and / needs numbers (character 16)…*, and no column is added.
2. `=[Region] & " - " & [Net sales]`, `=LEN([Region]) * 2` and `=[Business date] + 7` are still accepted; `=[Business date] * 2` is stopped with a date message.

## Money charts keep $; mixed values are not summed

1. Pivot Restaurant by Sum of Net sales with a bar or line chart, then set the value's format to Millions: the axis reads *$6B … $0* and a tooltip *$4,439.3M*.
2. Add Average of Net sales and select a cell of each value: the status bar adds them up, as a sheet does (*Count 2 · Sum … · Average …*), in the active cell's format.

## Percentile values in a pivot

1. Pivot by Region with values 25th percentile, Median and 90th percentile of Net sales: each region reads lowest to highest across the three (Central $24,001.00 · $29,502.20 · $38,302.98 on the demo), and the grand total has its own values.
2. The headings read *25th percentile of Net sales* and so on; the value's ⚙ offers the three percentiles beside Median.

## Header letters, pivot field announcements, one drill-down filter

1. With a screen reader, move across the first row: each heading is read with its letter (*Net sales, column E*).
2. In the Pivot panel, tick Region or press Region's **Row** button (*Region in rows*, a toggle): *Region added to rows* is announced and the button reads as pressed; pressing it again announces *Region removed from rows*. The field list is read as *Available fields* with its arrow-key help.
3. Filter Region to West, pivot by Region and press Enter on West's value: the detail sheet has one *Region Equals West* chip.

## Cancelled pivots, auto-refresh cost, Ctrl+K hint

1. Build a pivot and press Esc while it builds: Query history lists it as *Cancelled before it finished*. Building it again adds a separate entry.
2. Pick Every 5 min in the refresh menu: the header reads *Refreshed <time> · 12 queries an hour*. Manual refresh drops the note.
3. Search for text no row has: the hint says Ctrl+K goes to the search box.

## Partial periods on charts, pivot cell count, ranking controls, Run now state

1. Pivot by Business date (month) and add a line chart: the steps into Oct 2025 and Oct 2026 are dashed and their points hollow; the footnote explains the asterisks.
2. With Sum and Average of Net sales by month (13 months), the status bar reads *26 values*, and its tooltip says 13 combinations have rows.
3. Open Sort and filter rows: *Show the rest as Other* is a small checkbox beside its words. A row field's chip reads *+ Top 10*; choosing it opens the ranking settings and announces what it kept.
4. In Scheduled exports, press Run now: it reads *Running…* and is disabled until the run's outcome shows.

## Go to a column by part of its name

1. Press Ctrl+G and type *transac*: the box suggests Transactions; Enter goes to the Transactions column in the current row.
2. Open the command palette and type *transac*: *Go to column Transactions · Column F* is listed; Enter goes there. *sales* offers Net sales; one letter offers no columns.

## First-run wording: connection form, schedule time and name, empty pivot sheet

1. Open Connect to Snowflake: Account, User, Warehouse and Role each have a line of help; Warehouse and Role read *Your default*.
2. Help › Words used here explains Account and Role.
3. In File › Scheduled exports, the time reads *At (CST)* (this computer's zone). Schedule the sheet, close and reopen: the suggested name is *Name (2)*.
4. Insert a pivot worksheet: before any field is chosen the status bar reads *No pivot fields yet*.

## Billions format

1. Pivot Region by Sum of Net sales and set the value's format to Billions: Central reads *$6,138.3B* and the grand total *$36,827.9B*.
2. Select table cells and pick Billions in the toolbar's format menu: they read in billions with one decimal.

## Latest data note and month-over-month help

1. On the demo (data to Oct 27, 2026), pivot Region by Business date (month): Data freshness reads *Latest data Oct 27, 2026 · <n> days ago*, marked as stale. Back on the table, it reads *Demo data* again.
2. Open Help: *How do I compare this month with last month?* names Show values as › % difference from the previous column.

## Range kept after a sort; 11 px text floor

1. Select E1:E5 and sort by a column from its menu: E1:E5 is still selected.
2. Look over the toolbar, pivot panel, chart dock and status bar at 1400 px: no text is under 11 px, and the toolbar is one row.

## Monthly figures, ratio formats, restricted wording

1. Open SALES_TARGETS and pivot by Month: Oct 2026 is not tagged partial (each row is dated the 1st).
2. Add `=[Target sales] / [Target sales]`-style ratios (pay ÷ midpoint): the type guess is Number; `=[Net sales] / [Transactions]` stays Currency.
3. Restrict Net sales, then add a calculated column: the Formula example does not name Net sales.
4. In File › Scheduled exports the view's note reads *Left out, as it is restricted: Net sales*.

## Formula rules in conditional formatting

1. Open Conditional formatting, choose *Formula is true*: the value box is named Formula, and *Format the whole row* appears.
2. Enter `=[Transactions] > 800`, tick *Format the whole row*, add it: every cell of each row with more than 800 transactions is filled, and the rule reads *=[Transactions] > 800 · whole row*.
3. Enter `=[Reorder point] > 3` on a table without that column: the hint says *Unknown column [Reorder point]* and the rule is not added. Enter it without `=`: the hint asks for a formula that starts with =.

## Restore Snowflake value, export history, steady File menu

1. Type 99999 over a number cell: its tooltip reads *Typed over Snowflake's value: 825*. Right-click › Restore Snowflake value: the cell shows 825 again; Ctrl+Z brings 99999 back.
2. Open File on a sheet with no typed values: *Export edits as CSV* is in its place, unavailable, saying why.
3. Export the view as CSV, then open Query history: the export is listed with its file name and *no query*.
4. Pivot by Region with a calculated column on the sheet the pivot does not use: the file's record does not list it.

## Pivot panel footer and the active row after a calculated-column undo

1. Open the pivot panel on a pivot worksheet at 1400×900: the Rows and Columns wells show in full above the pinned footer, which holds the hint, *Discard changes* and *Update*.
2. Go to C1000, add a calculated column, go to C1000 again, press Ctrl+Z: the active cell stays on row 1000. Ctrl+Y keeps it there too.

## First-run wording (round 21)

1. File › Scheduled exports… › Email settings…: Security reads *Encrypted after connecting: STARTTLS, port 587 (most servers)*, and a line below says what to pick when unsure.
2. On a pivot, ⚙ on a Sum value with a date field: the setting reads *Across dates*, first choice *Sum all dates (sales, counts)*.
3. The header's Query time shows *Query ID …* with the full ID in its tooltip.
4. Select two pivot values with different formats: the format box is empty and the status line says *Mixed formatting*.
5. Open Scheduled exports on the *Pivot* tab, change File type to CSV and close; open it again: the name is the pivot's fields and File type is back to its default.

## Whole-column functions in calculated columns

1. On the demo's West sheet add a calculated column `=WITHIN(RANK([Transactions]), [Region])` (on an account's own very large table Gridline first asks *Read the whole table?*, saying it reads every row whatever the search and filters): the column shows each row's rank within its region over all 1.2 billion rows (about 207,545,698 on the first rows).
2. Add `=[Net sales] / WITHIN(SUM([Net sales]), [Region])` and `=PERCENTRANK([Net sales])`: both default to Percent.
3. Type `=RANK([Net sales] * 2)`: saving says RANK reads a column of the table. Type `=RANK([Order ID])` on the demo: it says the demo can't rank the order ID.
4. With a Snowflake connection, sort and filter on a rank column: the rank stays the one among every row of the table.

## A short large-read question

1. On a table of over 100 million rows in your own account, open a column's statistics: *Read the whole table?* names the rows it reads, the warehouse and its credits an hour. On the demo it opens without asking.
2. *Details* is closed; open it: it says the read can take a while, that a filter narrows it, and what Continue covers.

## How many items Other holds

1. On the demo, pivot Region with Sum of Net sales, Top 3, *Show the rest as Other*: the last row reads *Other (3 items)*, and its tooltip *The 3 rows the Top or value filter leaves out*.
2. Pivot Region then Restaurant, sorted by Sum of Net sales, Within *Restaurant in each Region*, Top 5, *Show the rest as Other*: each region ends with *Other (1,545 items)*, its rows add up to its subtotal, and the last line is *Grand total*. In an Excel file the same lines are there.
3. Add *Greater than* 5: the box is unavailable, with the reason under it, and the subtotals say *total of rows shown*.

## A chart's spoken summary

1. On the demo's Worksheet 1, Tab to the chart with a screen reader: it reads the chart's title, then *Total: highest May 2026 …, lowest Feb 2026 …; from Nov 2025 to Sep 2026 it rises … Partial periods are left out*, then how to move between its marks.
2. A chart of regions (not dates) names the highest and lowest region and no change over time.

## Monthly targets spread over weeks

1. On the demo, pivot Region → Business date (Week) with Sum of Net sales, then Compare with SALES_TARGETS and tick Target sales: every week has a target, a week inside November shows 7/30 of November's, and the banner reads *its months are shared out over each week by days*.
2. A week across two months (Mon 27 Oct 2025) takes 5/31 of October's and 2/30 of November's.
3. Export the pivot as Excel: the file's weeks carry the same targets, and its record says *each month shared out over its days*.
4. Group the date by month again: the targets match month for month, as before.

## A marker where a restricted column was

1. On the demo's West sheet restrict Net sales: a grey marker sits between the headings where it was; its tooltip reads *1 restricted: Net sales, left out until lifted in the Columns panel*.
2. Click it: the Columns panel opens, and Net sales is not shown again.
3. Hide Transactions next to it: the marker turns blue, names both, and clicking shows Transactions only.

## Source columns behind each field

1. On the demo open Columns: under each field's label and type is its table column and declared type (*net_sales · NUMBER(18,2)*); a calculated column has none.
2. With a Snowflake connection, the types read as the table declares them (*NUMBER(38,0)*, *VARCHAR(16777216)*, *TIMESTAMP_NTZ*).
3. Export a view or a pivot to Excel: its Provenance sheet has *Source columns*, such as *Net sales: net_sales, NUMBER(18,2); Region: region, VARCHAR(32)*.

## Enter in the Columns search

1. On the demo's West sheet open Columns, type `labor` and press Enter: the active cell moves to Labor % on the same row, and the search keeps the focus.
2. Type `sales` and press Shift+Enter twice: it moves to each column with "sales" in its name in turn.
3. Type `zzz` and press Enter: the search says no column on the sheet matches.

## Weekly targets add up with partial periods left out

1. Pivot Region × Business date by week, add Sum of Target sales from SALES_TARGETS, and tick *Leave out partial periods*.
2. The first weeks (in November) have a target, not "—".
3. Each region's total and the grand total of Target sales equal the sum of its week rows; schedule it as Excel and the file's totals match too.

## First-run fixes (round 22)

1. Build a pivot of Net sales, choose **+ Add value** and pick Sum of Net sales from its list: the second is *Sum of Net sales (2)*.
2. Schedule a view, then click Schedule again with the same name: it says a schedule with that name already exists.
3. With no pivot values selected, hover the decimals buttons: each tooltip names the button, then the reason.
4. On a pivot by month of data that ends mid-month, tick *Leave out partial periods*: *Latest data* in the header keeps the last day of the data.
5. Make a whole-table read: the question's first lines say Continue covers such reads until the tab is closed.

## Week over week in an Excel file

1. Pivot Business date by week with Sum of Net sales, and a second Sum of Net sales shown as *% difference from the previous row* (name it WoW %).
2. Schedule it as Excel and Run now: WoW % in the file is each week against the one before (blank in the first week and the grand total), with better or worse, matching the screen.
3. Schedule it as CSV: the column is the values, headed *(values, not % difference from the previous row)*.

## Shares within a group add up in a pivot

1. On the demo add *Share* = `[Net sales] / WITHIN(SUM([Net sales]), [Region])` and *Band* = `IF([Net sales] < 25000, "Band 1", IF([Net sales] < 35000, "Band 2", "Band 3"))`.
2. Pivot Region by Band with Sum of Share: each band is a part of its region, and each region's bands add up to 100%.

## Restricted columns in the schedule form

1. Restrict Net sales, add calculated columns from it (Pay band, Share of dept), and open File › Scheduled exports: the form names them, *Pay band, Share of dept are built from a restricted column and are in the file*.
2. Pivot Region by Pay band with Sum of Share of dept and open the form again: it says *Pay band and Share of dept are restricted or built from a restricted column*.

## Filtering by a large amount, and typing before values load

1. In the demo, open SALES_TARGETS, right-click a Target sales cell and choose *Filter by this value*: the rows with that target show (not *No rows match*).
2. On the large demo table, open the Region filter and type *West* at once, before the values appear: within a moment the list shows Midwest, Southwest and West.

## Contrast of the row-count card and chart axes

1. In the dark theme, the labels above and below the row count on the first card read clearly against the dark card.
2. In either theme, chart axis labels are a darker grey than before (4.5:1 or more against the chart).
3. Copy one cell: the toast reads *1 cell copied*.

## Cancelling a pivot keeps the one you had

1. Build a pivot by Region, then change it to Business date by day and Restaurant and Update; press Esc while it builds.
2. The Region pivot is back, with its values, and the toast says the rows you had stay.
3. Change a filter on the data sheet and go back: the pivot is as it was. **Use Worksheet 1's filters** above it builds it over them; press Esc while it builds, and the pivot from before stays.

## A pivot out of date through a reload

1. Build a pivot by Region on the demo data, then search the data sheet for 18500 and reload: the pivot has every region still, and its bar says nothing about a search.
2. Search the pivot sheet for Central: it is out of date. Reload: the same figures are back, still out of date, and Query history lists no new query that ran.
3. Restart the server and reload: the sheet says the figures are no longer kept, and Update builds it. The bar names the search, with **Clear search**.

## A chart kept from the start

1. Choose Chart on a pivot, change its type, and go to another worksheet without choosing Done. Go back: the chart is there as you set it.
2. Ctrl+Z takes it away in one step, and Ctrl+Y brings it back with its type.

## Keyboard and screen reader slips (round 22)

1. On the table picker, Tab past *Open worksheet*: focus stays in the picker, not the toolbar behind it.
2. In Columns, focus a column's Show box and press Alt+↓ then Alt+↑: it moves down and back, focus stays on it, and its position is announced.
3. In the Pivot panel, remove a Rows field with its ×: focus goes to the next field's × (or the Rows zone), and "… removed from rows" is announced.
4. Add a formatting rule, save a chart, search the command palette for nonsense, and delete a worksheet: each is announced, the last naming the sheet you are now on.
5. On a pivot, choose *Freeze first column*: a message says its row labels already stay in view.

## Switch rows/columns, and the panel staying open

1. Pivot Region by Business date (month) and press **Update**: the panel stays open; *Business date* reads in full in its field list.
2. Click the Region heading to sort, then change a field and press **Update**: the rows stay sorted.
3. Add a Line chart and tick **Switch rows/columns**: months run along the axis with a line per region, and the default title reads *… by Business date (month)*.
4. Schedule it as Excel: the form says the file's chart puts the pivot's rows along the axis.

## Ratio default, a failed search's count, and an email's weeks

1. Add a value of Net sales, open its ⚙ and choose *Ratio (sum ÷ sum)*: it reads Net sales divided by Transactions.
2. Search, count the matches, then search again while the cap blocks queries: *Matching rows* reads *Not counted*, not the earlier count.
3. Schedule a pivot by week, ranked Top 25 with whole weeks only, and Run now: the email's *Total of all rows, …* names the first Monday to the last Sunday of every week, as the pivot does.

## Ranking by another column

1. Add a calculated column `=RANK([Net sales],[Region])`: the hint says at once that RANK ranks a column among its own values, and suggests `WITHIN(RANK([Net sales]), [Region])`, and Save is refused.
2. `=RANK([Net sales],[Net sales])` is still accepted.

## Steward wording: filters, Run now, other sheets' history

1. Filter Region to West with the value list, schedule the sheet as Excel with an email, and Run now: the email and the Provenance sheet say *Region is one of West*, and *Exported by* reads *Run now of scheduled export: …*.
2. Open a second sheet on SALES_TARGETS, sort it by Target sales, go back to the first sheet, and open Query history on *All worksheets*: the entry reads *Sorted by Target sales*.

## Sort closes the menu, empty results, and screen-reader details

1. Open a column's filter menu and choose *Largest to smallest*: the menu closes and the grid has focus. Shift+click keeps it open.
2. Search for text no row has: the name box and formula bar are empty.
3. At a short window, open Region's filter menu: its foot stays in view and the list scrolls.
4. With a screen reader, a cell coloured by a rule reads "Highlighted: …". Type `=FOO(1)` in the formula bar and press Enter: the bar is announced as invalid until you type again.
## Cell notes left out of files

1. Add a note to a cell, then export the sheet as Excel: the message ends "The cell note on this sheet is not in the file: notes stay in the workbook (Show all notes lists them)."
2. The file's Provenance sheet has *Cell notes not in the file: 1, kept in the workbook*.
3. Open Schedule for the sheet: the form says the same. Schedule it as Excel and Run now: its file's Provenance sheet also has the line.
4. Type over a cell, then export as CSV, or schedule it: the Provenance record has *Typed values not in the file: 1, kept in the workbook: the file has the values from Snowflake*.

## + Add value repeats the field

1. Pivot by Region with Sum of Net sales, then press **+ Add value**: a list opens with Sum of Net sales first; choosing it adds *Sum of Net sales (2)*.
2. On a new pivot showing Count of rows, **+ Add value** adds the Sum of the first amount.

## Refresh cost, pivot counts, heading menu, name box

1. Choose *Every 5 min* on the demo (auto-suspend 5 min): the note says it keeps the warehouse from suspending, about 1.00 credits an hour. Set it back to Manual.
2. Pivot Region by Status: the footer and Query history both say *18 values*.
3. Right-click the Region heading: *Sort A to Z*, *Sort Z to A* and *Pivot settings…*. Z to A puts West first.
4. Select column G: the name box reads G1:G250 in the interface font.
## NTILE, compa-ratio format, restricted in Views

1. Add a calculated column `=WITHIN(NTILE([Net sales], 4), [Region])`: it is accepted, runs after the cost check, and shows 1 to 4.
2. Add `=[Net sales]/IF([Region]="West",30000,25000)`: Format suggests Number, not Currency.
3. Restrict Net sales, save a view, and open Views: its entry says "1 restricted column".
## Latest whole month, connection and schedule wording

1. Pivot the demo by Business date (month): the info bar reads *… · Business date: Oct 28, 2025 – Oct 27, 2026 · latest whole month Sep 2026*. Tick *Leave out partial periods* and Update: it reads *whole months only, Nov 1, 2025 – Sep 30, 2026* once.
2. Open Connect to Snowflake: the sign-in hint, the private key wording, the line on credits, *Show how many rows a table has* under More options, and the line about passwords not remembered all show.
3. Open Schedule: *Schedules run only while Gridline is running.* shows once, with the switch that starts Gridline at sign-in.
4. In Email settings, send a test to a server that refuses it, then Save: the message says the last test failed and emails may not arrive.

## Chart footnote, note corner, date Top 10, Run now line

1. Pivot Business date by month with Transactions. The month row has no *+ Top 10*.
2. Insert a line chart with the horizontal axis title "Month". On the small card the title sits above the partial-month footnote.
3. Add a note to a cell: its amber mark is in the upper-right corner.
4. Run now on a small schedule: until it finishes, its line says "running now".
## Wheel past the loaded rows

1. On the demo, type E999999990 in the name box and press Enter.
2. Turn the wheel down: the next rows load (1,000,000,001 onward) without a key press first.

## SUMIF, COUNTIF and AVERAGEIF in calculated columns

1. On the demo, add the calculated column `=COUNTIF([Status], "strong")` and Continue. Every row reads about 416 million, a third of the table.
2. Add `=SUMIF([Status], "Strong", [Net sales]) / SUM([Net sales])`: it reads about 33%.
3. `=SUMIF([Region], [Region], [Net sales])` is refused, pointing to `WITHIN(SUM(…), [Region])`.
## A chart of months across the columns

1. Pivot Region in rows and Business date by month in columns, then Update.
2. Chart: the dialog starts on Line with *Switch rows/columns* ticked. The card draws every month along the axis, one line per region.
## A pivot sheet waits for Update after its data sheet changes

1. On the demo, click Pivot (a Pivot sheet is added), put Region in rows and Transactions in values, then Update and Continue.
2. On Worksheet 1, search R4444. Go back to Pivot: it says the search or filters changed and that it is out of date, in a dashed frame with full contrast, with an Update button (Alt+F5). Query history still lists one pivot run.
3. Update: the pivot is built over the search.

## A formula over a restricted column is pointed out

1. On the demo, restrict Net sales (Columns, Restrict).
2. Add a calculated column and type `=[Net sales]*1`: the line under the formula says it uses Net sales, a restricted column, with an amber edge. `=SUMIF([Region], "West", [Net sales])` says the same; `=[Transactions]*2` is just valid.
3. `=NTILE(4, [Transactions])` saves, and matches `=NTILE([Transactions], 4)`.
## A switched chart is switched in the Excel file too

1. On the demo, build a pivot of Region in rows, Business date (month) in columns and Sum of Net sales, and add a Line chart with **Switch rows/columns** ticked.
2. Schedule it as Excel: the form no longer says rows and columns are switched only on screen. Run now.
3. Open the file: the chart has a line for each region with the months along the axis, and Provenance says *rows and columns switched as on screen*.

## Restricting a column a schedule still sends

1. On the demo, schedule the view as CSV (File › Scheduled exports).
2. Restrict Transactions: the toast says the schedule still sends it, with **Take it out**.
3. Take it out: the toast says it was taken out (with the columns built from it), and Run now writes a file without it.

## A pivot, a filter and a pack with a restricted column

1. On the demo, pivot Region with Sum of Net sales and Sum of Transactions, schedule it as Excel, then restrict Transactions on the rows sheet with **Take it out** unticked. The pivot sheet says Transactions is restricted since it was built; Update builds it without Transactions and says so.
2. The schedule's card says *Uses restricted columns: Transactions (shown as Sum of Transactions)*. Run now: the email and Provenance say the same, and neither says it was left out.
3. Filter SALES_TARGETS by Target transactions, restrict it and schedule the view: the form warns, and the email and Provenance say *Target transactions filter (value not kept)*.
4. On another view of that table choose **Add this view**: the email and Provenance name that sheet's columns left out.

## Latest periods, empty cells and old data

1. On the demo, pivot Region by Business date (month) with Sum of Net sales, then ⋯ on the value › **Add % change from the previous month**. Add the filter Business date Last calendar month: the info bar offers *Use Aug and Sep 2026, the latest two whole months* first. With Last 2 months it says why the change is blank and makes the same offer.
2. On the demo table, click the ruled area right of the last column and type `=SUM(E:E)`, then Enter: no cell changes, and a message offers **Add calculated column** and **Blank sheet**. An arrow key, then typing, edits a cell as usual. Search for one order and do the same below the last row.
3. Email a scheduled Excel pivot by month of the demo: the message opens with *NOTE: the data ends Oct 27, 2026, … days before this run*.

## Restrictions, changes and history a steward can check

1. On SALES_TARGETS restrict Target transactions, then add a calculated column `=[Target transactions]*1`: the line under the formula says it gives back the column's own values. `=NTILE(4,[Target transactions])` says it shows only a result such as a rank or a band. `=TEXT([Target transactions],"0")` and `=FLOOR([Target transactions])` say it can show the own values in some rows.
2. Choose Save, then **Save and restrict**: the column is added hidden and restricted. Ctrl+Z takes it away and Ctrl+Y brings it back still restricted.
3. Type a number over a cell and add a note, then open **Query history** and tick **Changes only**: the restriction, the typed value and the note are listed by cell and column, with who and when, and without the number or the note's words.
4. Reload the page and open the table again: the earlier entries are still listed, with their dates. `query-history.json` in Gridline's settings folder holds neither the number, the note's words nor any search text.
5. Choose **Clear history…**: it asks first, naming what goes and what stays. Confirm: only the changes are left, here, after a reload, and in the file, under an entry saying the history was cleared.
6. Select the cells around the typed value: the status bar says *Includes 1 typed value*. A formula over that range says so in its tooltip. On a blank sheet, the tooltip of `=SUM('Worksheet 1'!C:C)` says the typed value is not included.
7. On RESTAURANT_PERFORMANCE sort by Net sales and go to row 1,000,000,000: Query history lists *Jump to row 1,000,000,000*.
8. Save two views with different filters, build a pivot on one, and switch the worksheet to the other: the pivot says which view it was built from and which Update will use.

## Reading the demo and an account's own tables

The demo costs nothing, so **Read the whole table?** is asked only on a real
connection. Wherever this guide says it is asked, use a table of over 100
million rows in your own account; on the demo the same step goes straight on.

1. On the demo, build and update a pivot, count matching rows and open a column's statistics: nothing is asked.
2. On a very large table of your own account each asks first, names the warehouse and says it uses credits. **Cancel** reads nothing.

## Comparing with the previous month

1. Pivot Region by Business date (Month) in Columns with Sum of Net sales. Choose **+ Compare with the previous month** on the date, then **Update**: Aug 2026 and Sep 2026 with one % change column, under Sep 2026 only, and no Total column. **Grand total column** under Layout shows it again.
2. Right-click the Sep 2026 heading and choose **Stop comparing with the previous month**: every month is back. Ctrl+Z puts the comparison back in one step.
3. Choose **Chart**: the title offered ends *Aug 2026 and Sep 2026*. Under Show data labels a note says why the bars look the same height.
4. Click the % change heading, then open **Sort and filter rows**: it says the rows are sorted by Sep 2026.
5. Open File › Scheduled exports and emails… with no mail server set up: the line under **Email to** says what to ask IT for.

## Totals and copies of long ranges

1. On RESTAURANT_PERFORMANCE sort by Net sales, largest first, and type `F500000:F503000` in the name box: the status bar gives the exact figures of 3,001 rows. Filter by a region, search for `ORD-00004`, or sort by Order ID, and the figures follow.
2. Type `D1:G5000` and press Ctrl+C: a status counts the rows as they are read, then *20,000 cells copied*. Paste into a text editor: 5,000 lines. Press Escape while a longer copy runs: *Copy cancelled*. `A1:H12000` copies the loaded rows only, and says the limit.
3. Query history names the range of each total, with its rows.
4. Click the letter F: the name box reads `F:F`. Open **Column statistics**: both ends of every band can be read, and the median stands between the 25th and 75th percentiles.
5. Add a second worksheet, go back to the first and select a column: nothing asks about warehouse credits.
6. Filter the table and add a calculated column `=[Net sales]/SUM([Net sales] WITHIN [Region])`: the panel shows the right form. Typed that way, it says that WITHIN covers the whole table.

## Bands of a number, and schedules of a saved view

1. On RESTAURANT_PERFORMANCE pivot Net sales in Rows with Count of Rows. In its **⋯** menu choose **Group into bands…**: a step is suggested with the column's range. Type 1: it is refused with a step that fits. Type 5000, Start 20000, End 38000: six rows, *Under $20,000* to *$38,000 or more*.
2. Open the rows of *$20,000 to under $25,000*: the new sheet is filtered from 20000 to less than 25000. Choose **Chart**: a bar for each band.
3. Restrict Net sales: the pivot loses the band and its bar says *Without Net sales (restricted)*.
4. Save two views, *Leaders* and *West HRBP* (Region is West), schedule Leaders, then show West HRBP: the card says *Made from the view Leaders* and no more. Edit and save Leaders: the card says it has changed, and **Use this view** asks first, naming what changes.

## Numbers that do not fit

1. Drag Net sales as narrow as it goes on numbers in the billions: the cells show `#####`, the tooltip and the formula bar give the whole value, and Ctrl+C copies it.
2. On a blank sheet type `505418666789.25` in a cell: the column widens. Drag a column narrow and type the same there: it keeps its width and shows `#####`.
3. Build a pivot with hundreds of columns and scroll it sideways: it stays smooth, and the column the right edge cuts shows no `#####`: its numbers move into view together, or run off the edge.

## Undo from another sheet

1. Build a pivot, sort the data sheet, go back to the pivot sheet and press Ctrl+Z until nothing is left there: the message names the sheet of the last change, and **Undo it** goes there and undoes it.

## Scheduling one export, then another

1. Schedule a pivot: the form folds away, and only the saved schedule and **Schedule another pivot…** are left. That button opens the form; **Delete** the only schedule and the form is back for a first one.

## Charts of a table's cells, and email beside a pivot

1. Open SALES_TARGETS (78 rows), select B1:C4 and choose **Chart**: a bar for each month, named *Target sales*. Select columns B and C: the chart takes every row. Select column A alone: a new pivot counts rows by Region, with a chart, and the message says the cells have no numbers.
2. On RESTAURANT_PERFORMANCE select Business date to Net sales on a few rows and choose **Chart**: a new pivot has Business date (month), Region and Restaurant in Rows and Net sales in Values, the message says only some rows are loaded, and the pivot is built with its chart, with no **Update** on demo data. Back on the table, filter it to one month, select Region and Net sales and choose **Chart**: a second pivot charts that month, titled with it, and the message offers the first one.
3. Open the filter on the Business date heading: years and months to tick. Tick Aug and Sep 2026: one chip, *Between 2026-08-01 and 2026-09-30*. Open it again: both are ticked. Tick May as well: two chips under *Any of*.
4. With a pivot built, choose **Email…** in the bar above it: the schedule form opens for that pivot. ⤓ on its chart lists *Email this chart and its pivot…*.
5. Open **Connect to Snowflake** in a window 450 px tall: Close and Connect stay in view while the fields scroll. Choose Connect with nothing typed: the message is at the foot of the form, and Account has the keyboard.

## Starting Gridline at sign-in

By hand, on a computer of your own and with a released build in a folder of its own (one with a space in its name), on each system. The automated tests only write to stand-in folders, so nothing below has been checked by a real sign-in.

1. Open **File › Scheduled exports and emails…** and make a first schedule: the message offers **Start Gridline when I sign in to this computer**, and the switch under the list is off. Make a second one: it is not offered again.
2. Tick it. On Windows, *Settings › Apps › Startup* lists Gridline, and `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` has a `Gridline` value with the path in quotes, then `-background`. On macOS `~/Library/LaunchAgents/com.github.willyg42.gridline.plist` is there and `plutil -lint` accepts it; on Linux `~/.config/autostart/gridline.desktop` is. No administrator is asked for.
3. Sign out and in again. No browser window opens; on Windows a console may show for a moment and goes. The process runs (Task Manager, Activity Monitor). With the desktop app the window is minimized (on macOS it starts hidden and goes to the Dock; whether it takes the keyboard for a moment is to be seen).
4. Start Gridline by its icon: the browser opens the one that runs (one process, not two), and **Quit Gridline** shows under the switch. With the desktop app, starting it again or its taskbar button brings the window forward; on macOS, so does its Dock icon.
5. Sign-ins, each saved with **Remember this connection**, with a schedule due a few minutes after signing in: a key pair, an access token and a password run it with nobody touching Gridline. On macOS and Linux, note whether the password store asks to be opened. Single sign-on: the line under the switch says beforehand that it cannot; no sign-in page opens; the schedule's line says why it waits; it runs within a minute of connecting.
6. Sign in to the computer with the network off, and turn it on after a minute: Gridline connects by itself within a few minutes. Open the page meanwhile: it says Snowflake cannot be reached yet, and **Explore the demo data** ends those tries, so the demo stays.
7. On Windows, turn Gridline off under *Settings › Apps › Startup*: the switch is off and says where to turn it on.
8. Move the program and start it from there: the switch says it has moved; ticking it again fixes it. Start it from inside a zip file: it is refused, with the reason.
9. Untick it: the entry is gone, and signing in again starts nothing.
10. Have the desktop app and the browser version both open at once: the second goes to the first.
