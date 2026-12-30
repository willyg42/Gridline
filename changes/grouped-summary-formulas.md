### Added

- Grouped summaries by formula on blank sheets: `GROUPBY(row_fields, values, function)` and `PIVOTBY(row_fields, col_fields, values, function)` over whole columns of a table worksheet, with totals, sorting, a filter condition and `TAKE` for the first rows. Snowflake works them out over every row. A summary cut to 1,000 groups says so and has no total row.

### Changed

- A pivot with three or four values can now read up to 100,000 cells, as one with one or two can.
- The message for a pivot cut short says how many rows are missing in fewer words.
