### Added

- Column statistics gives the 25th and 75th percentiles beside the median.
- Ctrl+C on a selection longer than the rows on hand reads the rest and copies it all, up to 10,000 rows and 100,000 cells, with progress and Escape to cancel. It used to copy the 250 or so rows that were loaded. Past the limit it says what to do instead.
- When a calculated column with WITHIN, RANK or another whole-column function is typed on a filtered sheet, the panel says that it covers the whole table, not only the filtered rows.

### Changed

- A long selected range on a sorted, filtered or searched demo table now gets its exact total.
- When a range has no exact total, the status bar says why and what would make it possible, such as sorting a table whose rows have no fixed order.
- The numbers of a column or pivot value left on Automatic show the same number of decimals (0.90 and 1.00 beside 0.92), without rounding any of them further.
- The Name box shows a selected whole column as F:F rather than F1:F250.
- Each tab of a scheduled Excel pack is named after its own sheet, as the schedule's card lists them. The first tab used to take the schedule's name.
- Five sheet tabs fit beside the figures of a selected cell on a laptop screen.

### Fixed

- On Snowflake, the exact total of a selected range in a sorted table covers the very rows on screen where several rows share the same sort value.
- On an unsorted Snowflake table with no row key, a range's total could be of other rows than those shown. The status bar now says that the rows have no fixed order instead.
- The demo no longer asks about warehouse credits after switching back to a sheet.
- Query history names the range a total was for, with its rows ("Total of Transactions, F5000:F6987 (1,988 rows)"), instead of calling it a whole-column total.
- Distribution labels in Column statistics show both ends of each band.
- A scheduled email says when regions tie for highest or lowest, or when all are equal, instead of naming the same region as both.
- The formula check in the calculated column panel no longer calls a formula valid that saving then refuses, such as SUM([Pay] WITHIN [Region]). It shows the form that works: WITHIN(SUM([Pay]), [Region]).
