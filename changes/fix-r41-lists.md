### Added

- On a blank sheet, SUM, AVERAGE, MIN, MAX, COUNT, COUNTA and ROWS total a whole
  list written inside them (TAKE, FILTER, UNIQUE, SORT and the like) or spilled
  by a formula, as in `=SUM(A1#)`. A figure is only given when it covers every
  row of the list.
- The first value typed over a table's cell says that it is kept in the workbook
  only and Snowflake is unchanged.

### Changed

- "Freeze all tables at this moment" is now "Snapshot all tables at this moment",
  apart from freezing panes and columns. The column menu's restrict item says
  "in this workbook", beside "for everyone".
- A difference marked better or worse reads "-2.9% · worse", so the word is not
  taken for part of the number.
- The line above a pivot starts with the period it covers and where the data
  ends.

### Fixed

- Money on a chart left on Automatic format is written in billions like the pivot
  above it, not in trillions.
- After a reload, the Query history keeps credit estimates, and list reads are
  listed by their column names.
- The STARTTLS advice in Email settings is hidden when Security is None, and
  Add calculated column no longer says the same thing twice.
