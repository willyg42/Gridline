# Backlog

Known gaps and rough edges, kept current as work lands. Check an item off in
the pull request that fixes it, and add anything new you notice while working.
Larger plans live in `PLANS.md`; this file is for specific, small items.

## Release

- [x] v0.1.3 cut with matching counts, full exports (CSV, Excel, Parquet, JSON Lines, TSV), freshness and cost stamps, and per-person providers.
- [x] v0.1.2 cut with the macOS desktop link fix. The Intel macOS desktop build
  is still unverified until a maintainer runs it.
- [x] `CHANGELOG.md` added. Copy the matching section into each release's notes.

## Interface polish

- [x] Remove controls with no behavior (Sort button, Share, More options,
  Saved views, Query history, placeholder avatar, static Live/Healthy labels).
- [x] Charts are drawn only while their pivot is showing and start bottom-right.
- [x] Grouped and pivot results hide the formula bar and format toolbar.
- [x] Filter panel hides "Group" and "Group match" until there is a condition to combine with.
- [x] Clicking a pivot Total header ranks the rows (largest, smallest, off).
- [x] Chart cards have a delete button.
- [x] The "Freeze through" label follows the selection while the panel is open.
- [x] A new worksheet no longer shows the previous worksheet's filter chips and banners.
- [x] Charts are docked below the pivot instead of floating over it.
- [x] The chart dock collapses to a slim bar.
- [ ] The chart dock's height cannot be dragged, and its collapsed state is not
  saved with the workbook.
- [x] The left rail, which held only an inactive "Data explorer" mark, is removed.

## Known quirks

- [x] CSV file names collapse hyphen runs and trim them from both ends.
- [x] Prefetch cache keys: reviewed, not a bug. A page is stored under the key of
  the query that produced it, so the only cost is one extra fetch right after
  the first load.
- [x] Background count showing "Counting…" while idle: reviewed, by design. An
  idle count requests the job immediately, so the label is accurate.

## Hosted identity (see docs/principal-and-caches-design.md)

- [x] Principal, identity resolver, per-owner query sessions, per-person aggregate cache keys.
- [ ] Run the caller's-rights probe in a test account and record the results.
- [ ] Per-person connection source and hosted resolver (off by default).
- [ ] Per-person source discovery and column metadata.
- [ ] Per-person exact counts and a policy for background work.

## Ideas

- Saved views: export and import a worksheet's query definition.
- Query history for the session, with re-run.
- Column statistics (distinct count, null rate, range, histogram) pushed to
  Snowflake.
- Conditional formatting rules per column.
- macOS and Linux desktop builds have not been run by a maintainer.

## Development account

- Run `devtest/` against a trial account: warehouse tests first (`scripts\devtest.ps1 init`, run the rendered SQL, `scripts\devtest.ps1 test`), then decide on the optional hosted-identity probe. The five live tests pass on a Standard trial (secure view stand-in for policies). Still open: real policies need an Enterprise trial, and the hosted-identity probe has not run.
- Enable GitHub secret scanning and push protection on the public repository (a setting only the owner changes).
- Extend the live tests to the second person in the application handler once a per-person connection source exists.
- Per-person providers are built and live-tested but not yet wired to a setting; next is the hosted connector (needs the probe results) and keying the async count cache table by person.
- Matching counts: consider counting automatically for small tables or when a cheap estimate is available, and show it in a pivot or group summary header. The count currently runs only on request.

## Exports

- Staged asynchronous exports for results beyond a few million rows: Snowflake writes Parquet or compressed CSV files with `COPY INTO` to a separate, controlled stage in parallel, and the server hands out signed download links. Needs a stage and write access outside the read-only source, plus lifecycle cleanup of staged files.
- Export the grid's edits and typed cell formulas as a separate sheet or file (cell, value, formula); promote translatable formula columns to warehouse calculated columns so they export with the data.
- Tell the browser when an export was cut at the row cap (the headers are sent first, so today it is only logged).
- Parquet: typed integers, decimals and dates once the providers expose exact column types.
