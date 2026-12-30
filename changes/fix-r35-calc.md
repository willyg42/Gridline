### Added

- `INDEX` with `MATCH` works over whole columns of a large table, on its own sheet or another: `=INDEX(Orders!E:E, MATCH(A2, Orders!A:A, 0))` answers as `XLOOKUP` does. `=INDEX(Orders!E:E, 5000000)` reads that one cell.
- `COUNTUNIQUE` counts the different values of a range or a whole column, exactly and over every row; `COUNTA(UNIQUE(C:C))` is the same.
- A formula whose total leaves rows out because its table is filtered or searched offers **Use every row** beside the formula bar. It puts the formula in the new `ALLROWS`, as in `=ALLROWS(SUM(Orders!E:E))`, which covers the whole table whatever its filters; **Follow the filter** takes it away again.

### Changed

- A filled column of `XLOOKUP` or `VLOOKUP` over a large table now goes to Snowflake as one query for up to 500 values, instead of one query for each cell, and `SUMIFS`, `COUNTIFS` and `AVERAGEIFS` that add up the same column go up to 100 at a time. Rows filled down but not yet on screen are asked for with them. Query history shows one entry that says how many values it was for.

### Fixed

- Lookups over a pasted list of thousands of rows no longer freeze the sheet at every edit: only the cells that depend on the edited one are worked out again, on screen or off, and a list is searched through an index instead of from the top for each formula. The same goes for `MATCH`, `SUMIF` and `COUNTIF` over cells of the sheet.
- Query history lists a lookup that found nothing, as it did read the table.
