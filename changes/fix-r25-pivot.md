### Changed

- A pivot cut off at its cell limit says the same thing above and below the grid: the bar reads "cell limit reached: only the first 500 cells were read, the rest show –" and the footer gives the cells drawn and "only the first 500 read". Sorted by a column or by its labels, the bar also says the sort orders only the cells (or rows) read, and stays on screen rather than flashing past.
- The pivot bar says its totals cover "the whole table" when no search or filter applies, and "every row the search and filters keep" when one does.
- When a pivot sheet's rows change (on its data sheet, or by its own search and filters), the pivot from before stays on screen, dimmed and marked "Updating…" or "Out of date", with an Update button, until the new one arrives, instead of going blank.
- Opening the Filter panel from the toolbar no longer reads a list of values from Snowflake straight away; values load when you click or type in the value box, or choose a column or condition. Opening it from a column's heading still lists that column's values at once.

### Fixed

- After sorting a pivot's rows A to Z, turning on Top 10 now shows the kept rows by the value they are ranked by, with the sort arrow on that value instead of on the row label.
- Clearing the filters on a newly made pivot sheet now gives it its own filters, as the bar then says; switching sheets no longer brings the data sheet's filters back.
- A filter ticked from the list of values shows its matching-row count straight away, from the counts the list showed, instead of "Not counted".
