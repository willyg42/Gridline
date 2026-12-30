### Added

- STDEV.S, STDEV.P, VAR.S and VAR.P (and STDEV and VAR), and COUNTA, over cells,
  whole columns and long ranges, on the table's own sheet or from another one.
  Snowflake works them out over every row.
- LARGE and SMALL of a whole column or a long range, for the first 10,000 places.
- XLOOKUP and VLOOKUP over whole columns of a very large table on another sheet,
  instead of #REF!.
- A cell whose total or lookup leaves rows out because another sheet is filtered
  or searched has a small funnel in its corner. Its tooltip says how many rows it
  covers and which sheet is filtered.

### Changed

- Sorting a sheet no longer works out again the whole-column totals that other
  sheets read from it. Lookups, single cells and ranges of rows are read again,
  since they depend on the order.

### Fixed

- XLOOKUP and VLOOKUP over whole columns no longer say #N/A for a value that is
  in the table. In the demo this happened on any sorted, filtered or searched
  sheet; on Snowflake, when the lookup's query failed. A lookup that could not go
  through every row now shows #VALUE! and says why.
- When several rows match, a lookup returns the first in the order shown, on
  Snowflake too.
- XLOOKUP's match and search modes that are not supported say so when the cell is
  selected, as does MATCH over a whole column.
- A conditional total whose query failed shows #VALUE! with the reason, not a
  figure from the loaded rows.
- Editing a sheet is quick again when a formula covers thousands of pasted rows:
  about 0.1 seconds an edit, from several seconds with 10,000 rows.
- After a reload, a Top N or value-filtered pivot that is out of date comes back
  on screen while its figures are held (about 5 minutes), as other pivots do.
- The question before reading a very large table gives its size after a reload,
  and is not asked for the demo's tables, which cost nothing.
- Query history names the columns a search was limited to.
- With a search that matches nothing, the row counts read 0 of the table's rows.
