### Added

- `XMATCH` in cells: a position within a range, or the row for an `INDEX` over whole columns.
- A calculated column takes `=COUNTIF([Department], [Department])`, `=SUMIF([Department], [Department], [Pay])` and `=AVERAGEIF([Department], [Department], [Pay])`, each row's own department's figure, instead of saying it works out one figure and offering a blank sheet.

### Changed

- A `MATCH` over a whole column, which has no position of its own, now says what to write instead, with your column and value.
- The status bar says beside a column's total when it excludes typed values, without opening More.

### Fixed

- Ticking Unique rows on a data sheet no longer takes the number formats off a report that reads it, or gives a count the money format.
- A cell reference written while a sheet showed unique rows keeps its value after the columns are shown again and the page is reloaded.
- The connect screen no longer speaks of demo sheets before any were opened.
- A pivot made from a worksheet lists calculated columns added to that worksheet afterwards.
