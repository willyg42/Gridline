### Added

- Sharing a workbook on a hosted deployment asks first when the server has no record of a user name, so a misspelt one is noticed, and says what the people it is shared with can do with a restricted column.
- The audit log records who opened a workbook shared with them, and names the workbook in which a column was restricted or its restriction lifted.
- A schedule's card says when the sheet shows a calculated column that its saved view does not have, and offers to add it to the view and send it.

### Changed

- **Add this view** and **Add this pivot** say what would be added to a schedule and to whom it goes, and ask first, when that sends rows, columns or a table the schedule does not send now. The button is no longer beside **Run now**.
- A new calculated column is left out of the views saved before it, until **Update** adds it. The message says so when the column is made.
- CSV and TSV files are headed with the names the grid shows, for table columns as for calculated ones; columns shown under the same name keep the table's own names. JSON Lines and Parquet keep the table's column names.

### Fixed

- Adding a value to a pivot no longer removes the Count of Rows it already shows.
- The open sheet's tab is scrolled into view when there are more tabs than fit.
- Restricting a column names the right sheet of a scheduled pack.
- The first column and the total of a change from the previous column have a short heading, such as *Sum of Net sales, % change*.
