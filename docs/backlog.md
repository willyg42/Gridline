# Backlog

The one list of known gaps, rough edges and ideas that are not yet steps in
[improvement-plan.md](improvement-plan.md). When an item becomes a step, move it
there; when one is fixed, delete it in the pull request that fixes it (the
change log records what shipped). Add anything new you notice while working.

## Spreadsheet editing

- Undo and redo cover values, formulas and formatting, but not column layout,
  filters, sorts or worksheet operations.
- Selections and sparse edits need a sweep of the remaining virtual-scrolling,
  source-refresh and page-cache-eviction edge cases.
- Move interaction state to TypeScript module by module as each subsystem is
  isolated and tested.

## Pivots and charts

- A pivot worksheet is an ordinary worksheet whose table has a pivot; it does
  not follow later changes to its data worksheet's filters.
- Pivot filters have only been run against the fake database and demo data, not
  live Snowflake, and their value suggestions ignore the other filters.
- The live-update guard uses table size rather than an estimated query time.
- The chart dock's height cannot be dragged, and its collapsed state is not
  saved with the workbook.

## Connecting and finding data

- Connect by pasting what you have: say on the form that an account URL is
  accepted and show the account it resolves to; make warehouse and role pickers
  filled after connecting; explain failures in plain language (account not
  found, no warehouse, role cannot use the warehouse, sign-in window closed).
- Table search: include columns, favorites, row-count and last-changed hints, a
  column preview with sample values, and a catalog cached and refreshed in the
  background.
- Search is off until `SNOWFLAKE_SEARCH_COLUMNS` is set when Gridline starts, and
  the connection form has no way to choose search columns, so on a table opened
  from the browser in local mode search only explains that it is off. Add a
  per-table choice of searchable columns (with a cost note) to the table picker.
- The table list for a database is fetched once per connection, so a table
  created or granted afterwards does not appear until the connection is made
  again. Add a refresh to the table picker and an expiry for the cached list.

## Desktop

- A dropped workbook file is not bound for autosave, because the browser does
  not give its path.
- Drag a CSV onto the window to open it; "Show in folder" after an export.
- Multiple windows or connections side by side.

## Trust, cost and limits

- Show the SQL: add bytes scanned and a link to the query in Snowflake's
  history.
- Every truncated result should say why and offer the full path (export, a
  narrower filter).
- Cost guardrails: daily and per-workbook estimates, a confirmation before an
  action expected to scan a very large table, and a visible warehouse-suspended
  state.
- Snapshots: pin a result as of a time where the source supports it, refresh on
  open or on a schedule, and show what changed since the last refresh.
- A support bundle: version, redacted logs and environment (never credentials)
  in one file, with a visible log folder.

## Exports

- Export the grid's edits and typed cell formulas as a separate sheet or file
  (cell, value, formula); promote translatable formula columns to warehouse
  calculated columns so they export with the data.
- Large exports write one file of at most 5 GB, so a very large JSON Lines or
  CSV export fails (it says so). Splitting the result across several files, with
  a download for each, would lift that limit.
- Tell the browser when an export was cut at the row cap (the headers are sent
  first, so today it is only logged). Large exports already report it
  (`truncated`).
- Parquet: typed integers, decimals and dates once the providers expose exact
  column types.

## Hosted identity

Status and the remaining order of work are in
[principal-and-caches-design.md](principal-and-caches-design.md); step 28 of the
improvement plan turns it on.

## Development account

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

- Saved views: export and import a worksheet's query definition.
- Query history for the session, with re-run.
- Multi-column sort, and a right-click header menu (sort, filter, hide, freeze,
  format).
- A command palette for every action, and find-next in results.
- Natural language to a structured filter and pivot (never raw SQL from the
  browser), shown for review before it runs.
- Dark mode, high contrast, and a screen-reader pass.
