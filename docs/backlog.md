# Backlog

Known gaps and rough edges, kept current as work lands. Check an item off in
the pull request that fixes it, and add anything new you notice while working.
Larger plans live in `PLANS.md`; this file is for specific, small items.

## Release

- [ ] Cut v0.1.2 after the next feature. v0.1.1 has no macOS desktop builds
  (the link fix is on `main`); the Intel macOS desktop build is still unverified.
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
- [ ] A new chart can still cover the right-hand pivot columns. The pivot table
  stretches to the full width, so measuring free space beside or below it does
  not work; the real fix is a docked chart area (a layout decision).
- [x] The left rail's single "Data explorer" mark is no longer a button.

## Known quirks

- [x] CSV file names collapse hyphen runs and trim them from both ends.
- [x] Prefetch cache keys: reviewed, not a bug. A page is stored under the key of
  the query that produced it, so the only cost is one extra fetch right after
  the first load.
- [x] Background count showing "Counting…" while idle: reviewed, by design. An
  idle count requests the job immediately, so the label is accurate.

## Ideas

- Saved views: export and import a worksheet's query definition.
- Query history for the session, with re-run.
- Column statistics (distinct count, null rate, range, histogram) pushed to
  Snowflake.
- Conditional formatting rules per column.
- macOS and Linux desktop builds have not been run by a maintainer.
