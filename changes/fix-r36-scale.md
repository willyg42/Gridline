### Fixed

- Filtering or searching a worksheet no longer changes what formulas on other sheets read from it: `='Worksheet 1'!E5`, INDEX, lookups and totals of its columns are of the sheet as if unfiltered, in its sort, as in any spreadsheet. A formula on the filtered sheet itself still covers the rows shown, with "Use every row" beside it.

### Removed

- The funnel mark on totals of another worksheet's filtered rows: such totals are no longer narrowed by that filter.
