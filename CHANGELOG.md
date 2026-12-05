# Changelog

All notable changes are listed here, newest first. Versions follow the release
tags.

## Unreleased

### Added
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
