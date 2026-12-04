# Backlog

Known gaps and rough edges, kept current as work lands. Check an item off in
the pull request that fixes it, and add anything new you notice while working.
Larger plans live in `PLANS.md`; this file is for specific, small items.

## Release

- [ ] Cut v0.1.2 after the next feature. v0.1.1 has no macOS desktop builds
  (the link fix is on `main`); the Intel macOS desktop build is still unverified.
- [ ] Write a `CHANGELOG.md` and release notes; releases currently carry only
  generated notes.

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
- [ ] A new chart can still overlap the right-hand pivot columns; consider
  docking charts beside or below the pivot.
- [ ] The left rail holds one non-interactive "Data explorer" button.

## Known quirks (recorded, not fixed)

- [ ] The CSV file name trims leading and trailing hyphens from a worksheet name.
- [ ] Prefetch cache keys use the query snapshot from before column layout
  normalization.
- [ ] The background row count can sit on "Counting…" when idle.

## Ideas

- Saved views: export and import a worksheet's query definition.
- Query history for the session, with re-run.
- Column statistics (distinct count, null rate, range, histogram) pushed to
  Snowflake.
- Conditional formatting rules per column.
- macOS and Linux desktop builds have not been run by a maintainer.
