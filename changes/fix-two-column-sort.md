### Fixed

- Demo data: sorting by a column and then by Order ID now keeps the first sort across the whole table; before, each page was put in order on its own, so the first rows could show every status mixed together.
- Demo data: a sort that needs a column worked out from Order ID, which the demo cannot put in order across the whole table, now says so instead of ordering one page at a time.
- After a pivot is cleared or removed, formulas on other sheets that read its cells (such as `=Pivot!C5`) now show #REF! instead of silently reading whatever row of the plain data is in that place. Undo brings them back, and a sheet holding one cannot be scheduled until it is fixed.

### Added

- "Custom order…" on the menu of a pivot's row and column headings.
