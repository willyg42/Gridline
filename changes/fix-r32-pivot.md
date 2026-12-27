### Changed

- A chart belongs to its pivot as soon as it is drawn: closing its settings, switching worksheets or reloading keeps it, and files and scheduled emails include it. Its settings apply as you change them, **Done** replaces Save chart and Cancel, and Ctrl+Z takes back the chart or the last visit to its settings.
- Searching a data sheet no longer changes a pivot made from it, nor marks it out of date. A pivot made while its data sheet is searched keeps that search as its own. Filters are followed as before.
- The bar above a pivot names the search and filters that narrow its rows, and **Clear search** there takes the pivot's own search away.
- The control that removes a chart reads **Delete** instead of ×. Undo still brings the chart back.

### Fixed

- Reloading the page no longer rebuilds a pivot whose search or filters have changed: it comes back with the rows it was built on, still marked out of date, until you choose **Update**. On a very large table a reload reads nothing for it: when its figures are no longer held, the sheet says so and waits for Update.
- Detail rows and files of a pivot marked out of date cover the rows its figures show, not the ones Update would read.
- The arrow beside the search box says which columns a search reads: every column in the demo data, or the table's own default columns by name. Only those are highlighted, and a number that matches as it is stored ($18,500.70 for 18500) is marked too.
- A pivot narrowed by a search is no longer told to widen its filters.
- A line chart with a single, partial point shows it as a ring instead of drawing nothing.
- The chart settings name what is drawn: with Region and Business date in rows, a line chart says its series are the regions.
- The dash in a grand total's change from the previous row or column says why, in its tooltip and to a screen reader.
