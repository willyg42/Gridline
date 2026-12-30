### Added

- SUBTOTAL (its function numbers, 1 to 11 and 101 to 111, but not PRODUCT) totals only the rows the sheets show, following search and filters, also from another sheet.
- ROW() and ROW(reference).
- SUMPRODUCT with conditions on columns, such as `=SUMPRODUCT(('Worksheet 1'!C:C="West")*'Worksheet 1'!E:E)`, is worked out as SUMIFS in Snowflake. Where it cannot be, the cell says to use SUMIFS.
- An XLOOKUP returning several columns, typed on a blank sheet, fills the cells to its right, one column each.

### Changed

- FILTER, SORT and UNIQUE now say that a cell does not hold a list of rows, and name the filter, sort and Unique rows features of the grid.

### Fixed

- Filtering or searching a worksheet no longer changes what formulas on other sheets read from it: `='Worksheet 1'!E5`, INDEX, lookups and totals of its columns are of the sheet as if unfiltered, in its sort, as in any spreadsheet. A formula on the filtered sheet itself still covers the rows shown, with "Use every row" beside it.
- An address you point at or type while the other sheet is filtered, searched or showing unique rows (E14, B2:B9, INDEX(E:E,14)) is the row you see as 14 there, not another one. The formula keeps that filter, so filtering later does not change its answer. It has a small funnel, says which filter in its note, and offers "Use every row". Copying, filling and saving keep it.
- A column on a blank sheet widens for the text a formula puts in it, such as an Order ID looked up later, instead of cutting it until the page is reloaded.
- A long status bar gives way to the sheet tabs: the last tab is no longer cut off while the selection's figures and the row numbers take room.
- Editing a blank sheet that holds tens of thousands of pasted cells pauses for less time.

### Removed

- The funnel mark on totals of another worksheet's filtered rows: such totals are no longer narrowed by that filter.
