### Added

- A number in a pivot's Rows or Columns can be grouped into bands (**Group into
  bands…** in its menu): a step, with a start and an end if you like. Net sales
  by 5,000 reads *$15,000 to under $20,000*, in the pivot, its charts, files and
  schedules, and a band opens its own rows.
- `FLOOR` and `CEILING` take a step in calculated columns and in cells, as in
  `FLOOR([Pay], 5000)`.
- A schedule made from a saved view remembers it and says so on its card.
- A schedule that still leaves a column out after its restriction was lifted
  says so on its card, with **Put it back**, on any sheet and after a reload.

### Changed

- **Use this view** and **Use this pivot** on a schedule ask first when the rows,
  columns or sort it sends would change, and say how. The change history says
  what changed.
- A change from the previous column is headed by that period, *% change from
  Aug 2026*. Names you gave stay, and formulas that read the value by name work
  as before.
- When a restriction takes the only row field from a sheet of a schedule, the
  Restrict dialog says so and offers to leave that sheet out, or pause a
  schedule that has nothing else, until the restriction is lifted.

### Fixed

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
