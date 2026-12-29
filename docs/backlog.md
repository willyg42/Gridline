# Backlog

The one list of known gaps, rough edges and ideas that are not yet steps in
[improvement-plan.md](improvement-plan.md). When an item becomes a step, move it
there; when one is fixed, delete it in the pull request that fixes it (the
change log records what shipped). Add anything new you notice while working.

## Spreadsheet editing

- A selected column covers its loaded rows for copying and formatting; the
  summary says so, and Column statistics covers the whole column. Ctrl+Up and
  Ctrl+Down past the loaded rows, and Find past them, read at most 100,000 rows
  per press (checked on the 5,000,000-row table on 2026-12-22: 1 to 3.6 s; a
  calculated column with blanks stopped at the right rows from row 1 and row
  2,000,000, and Find landed on the searched order IDs up and down). With
  Shift, Ctrl+arrows select past the loaded rows, and the summary and
  formulas total such a selection in Snowflake; copying and formatting it
  still cover the loaded rows. Formulas and names remember the columns their
  letters meant and are rewritten when columns are hidden, shown or moved;
  a formula or name whose column is hidden is `#REF!` until it is shown
  again, rather than being rewritten to `#REF!` for good. Names are per
  worksheet: a formula cannot use another worksheet's names. Insert
  and delete rows or
  columns are deliberately absent: a connected table is read-only, so only
  calculated columns and typed overlays change.
- Undo and redo cover values, formulas, formatting, sorts, filters, searches, the
  column layout and calculated columns, but not worksheet operations. Each
  worksheet keeps its own history, so adding, renaming or deleting a worksheet
  has no stack to belong to (a deleted worksheet takes its history with it). It
  would need a workbook-level history that Ctrl+Z consults first. Deleting
  already asks for confirmation, so this is left until it is asked for.
- Selections and sparse edits need a sweep of the remaining virtual-scrolling,
  source-refresh and page-cache-eviction edge cases.
- Move interaction state to TypeScript module by module as each subsystem is
  isolated and tested.
- Once on CI (Ubuntu, 2026-12-21), saving an edit to a calculated column made
  the column disappear from the grid; the formulas smoke step caught it. It did
  not happen in twelve local runs, slowed or not. If it comes back, keep the
  workbook state from the failing page to see whether the column left
  `calculatedColumns` or only the layout.

## Pivots and charts

- A pivot worksheet follows its data worksheet's filters only until its pivot is
  built or its own filters are edited, and never its search; "Use <worksheet>'s filters" (or "Follow <worksheet> again" before it is built), on a line above the grid, takes them. The sort is not followed.
- Pivot filter suggestions follow the worksheet's filters and search and the
  pivot's filters on other columns (checked on the 5,000,000-row table on
  2026-12-22: the counts agreed with the pivot's). The
  pivot API (pivot filters, a worksheet filter, a Top N row rule and a column
  field) was run against a real account on 2026-12-16 on a 5,000,000-row
  table: the numbers agreed (two regions' counts added up to the filtered grand
  total) in 0.2 to 0.8 s each, apart from the first, cold, pivot at 2.8 s. With
  a Top N rule the grand total still covers every row, not only the rows shown,
  and its row is labelled "All rows".
- The live-update guard uses table size rather than an estimated query time.

## Connecting and finding data

- The connect form suggests warehouses and roles only after a first connection; before that it takes typed text, and a role picker that switches roles without a new sign-in does not exist.
- Table search: a catalog
  refreshed in the background (column names are searched, from a list capped at
  50,000 columns per database; a larger catalog is searched only in part).
- The search column picker warns about cost only by row count and column count;
  it does not estimate bytes scanned or credits.

## Desktop

- A dropped workbook file is not bound for autosave, because the browser does
  not give its path.
- Drag a CSV onto the window to open it. This needs a decision first: a CSV is
  not a Snowflake source, so it would mean loading it into a temporary or
  scratch table, or a separate local-file mode.
- Multiple connections side by side: added from Connect to Snowflake and chosen per worksheet (see docs/multi-connection-design.md). Still to do: a second desktop window, which the current window toolkit cannot do (see the design note, step 5). An added connection can be remembered (saved like the main one, never reopened automatically); it was checked with an in-memory credential store and unit tests, not against the real operating-system store or account.

## Trust, cost and limits

- Show the SQL: the link to Snowflake's query history exists for local sign-ins
  (a hosted deployment does not tell the browser its account). Partitions
  scanned and the cache share are not in the information-schema history; they
  would need account-usage access.
- Truncated results: pivots, charts, filter values and exports say why and what
  to do, except a direct export cut at the row cap when the matching count is
  not known (below).
- Cost guardrails: the Compute tile shows the warehouse state and today's
  estimate with an optional daily alert, and a running estimate per workbook
  (the 50 most recent), kept on the local server so they follow the person
  across browsers and the desktop window on one computer. Not done: the same
  across computers or in a hosted deployment (the ledger is one local file; a
  shared store behind the same methods is needed), and a cap that is enforced from Snowflake's own usage views rather than the browser's estimate (the cap counts the estimate only). A
  confirmation already precedes column statistics
  on tables of 100 million rows or more; pivots wait for an explicit Update there,
  and exports and exact counts are explicit actions.
- Snapshots: a worksheet can be pinned to an earlier time (the As of button),
  can refresh itself on an interval, and says when the table changed since the
  last read (counting rows then and now on request, or comparing rows on the
  columns the person names as identifying a row). Not done: a row comparison
  that shows more than a 25-row sample of each kind or reads only part of the
  table, a schedule that runs while the page is closed, and an alert from
  another browser. The row comparison is checked against a scripted warehouse
  only; it has not been run on the real account, because that needs the test
  table changed. Not checked: that a pinned view
  shows different rows from the live one (that needs the test table changed
  after the pinned time), or a pinned pivot, direct export or large export against a real account.
- Local runs write a log file (the current run and the one before it, 5 MB
  each at most, in the Gridline folder of the user's config directory). File ›
  Open log folder opens it.

## Exports

- The text note saved after a direct CSV, TSV or JSON Lines export lacks the row
  count and query ID, which are known only when the file is finished (a large
  export's note has them). Saved workbooks hold definitions only, never results,
  so they carry no record of one; what a workbook reads and as of when is in its
  definitions, and the frozen pack in the finance plan is the way to certify it.
- Typed cells export as a separate CSV (File › Export edits as CSV) and, in an
  Excel export of rows, as a second sheet named Edits (up to 5,000 cells; CSV,
  TSV, JSON Lines, Parquet, pivots and large exports cannot carry them). Promote translatable formula
  columns to warehouse calculated columns so they export with the data. A row
  edited in a view without stable row ids is named by its row number in that
  view, which changes if the sort or filter does.
- Large exports are written as one file; one that does not fit 5 GB is
  retried as ordered parts (see docs/staged-exports-design.md). A sorted result of 5,000,000 rows or more is sampled first and goes
  straight to parts if it would not fit. Not done: a run against a result that
  really exceeds 5 GB.
- A direct export is cut at the row cap without the browser being told (the
  headers are sent first, so the cut is only logged). The browser says so when
  the matching count is known, and says the file may stop at the limit when it
  is not; it cannot say whether it did. Large exports report it (`truncated`).
- Parquet: typed integers, decimals and dates once the providers expose exact
  column types.

## Hosted identity

Status and the remaining order of work are in
[principal-and-caches-design.md](principal-and-caches-design.md); step 28 of the
improvement plan turns it on.


## Testing

- Coverage baseline (2026-12-20, statements): Go `internal/server` 82%,
  `desktop` 87%, `snowflake` 74%, `fakesql` 62%, `model` 91% (raised from 48% on 2026-12-20 with tests for filter, as-of, distinct-value and row-diff validation and the pivot row rules), `demo` 88% (raised from 29% on 2026-12-20 with tests that check its statistics, distinct values, groups, exports and catalogue against an independent count), the
  root startup package 49% (raised from 27% on 2026-12-20 with tests for the settings read from the environment, the access token and the local runtime; what is left is `main()`, which listens on a port and opens a browser, and the desktop build, both covered by the browser smoke test). Frontend (about 1,000 tests): 77% of lines, 88% of
  branches. Raise these where it matters rather than for the number; the
  weakest frontend modules are the ones that mostly draw or open dialogs and
  are covered by the browser smoke test instead: `chart-render.js` (13%),
  `source-setup.js` (16%), `sheet-tab-menu.js` (22%), `charts.js` (26%),
  `filter-values.js` (30%), `connection.js` (31%), `workbook-files.js` (31%),
  `server-workbooks.js` (33%), `daily-alert.js` (34%), `columns-panel.js` (37%),
  `calculated-columns.js` (38%) and `file-menu.js` (38%). The race detector
  found nothing on its first CI run.
- The Go race detector runs on the Ubuntu CI job only (it needs cgo, which the
  Windows development machine lacks), and passed on its first run. If it ever
  reports a race, fix the code rather than dropping the step.
- The smoke tests cover every export file type, dark mode (contrast and
  persistence), a keyboard-only path (move, jump, cancel an edit, search,
  shortcuts) and real key presses through the File menu, side panels, connection
  dialog and cell menu. Not yet covered by any automated test: other dialogs and
  menus by keyboard, screen readers, and the desktop window's native dialogs. `scripts/live-check.mjs` covers the real-table data checks,
  including time travel, but not caller's-rights sign-in or large staged
  exports.

## Development account

- The standing test connection (`~/.gridline-dev/` on the owner's machine,
  described in [manual-testing.md](manual-testing.md)) reads one 5,000,000-row
  table. A 100,000,000-row table for very deep jumps was dropped and needs the
  owner's approval to rebuild.
- Run `devtest/` against a trial account: warehouse tests first
  (`scripts\devtest.ps1 init`, run the rendered SQL, `scripts\devtest.ps1
  test`), then decide on the optional hosted-identity probe. The five live tests
  pass on a Standard trial (secure view stand-in for policies). Still open: real
  policies need an Enterprise trial, and the hosted-identity probe has not run.
- Enable GitHub secret scanning and push protection on the public repository (a
  setting only the owner changes).
- Extend the live tests to a second person in the application handler once a
  per-person connection source exists.
- Matching counts: consider counting automatically for small tables or when a
  cheap estimate is available, and show it in a pivot summary header. The count
  runs only on request today.

## Ideas

- Pivot option to leave out partial periods: restrict a bucketed date field to
  whole periods in the warehouse query, so totals and comparisons are like for
  like.
- Saved views: export and import a worksheet's query definition.
- Saved views: export and import a view's definition, and share one by link.
- A command palette for every action.
- Natural language to a structured filter and pivot (never raw SQL from the
  browser), shown for review before it runs.
- A full screen-reader walkthrough with a real reader (names, focus order and contrast were checked by script and by keyboard, not with assistive software), and a check of forced-colors mode on Windows.
