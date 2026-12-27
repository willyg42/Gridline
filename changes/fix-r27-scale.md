### Changed

- Count matches (and Ctrl+End, when it counts for you) and a filter's list of values now ask "Read the whole table?" on a very large table, as column totals and pivots do, once for the browser tab. "Is one of" asks when you choose it; with Equals or Contains you can type a value without being asked, and Down arrow in the box asks for the list. Sorting and searching still never ask.
- A whole-column total is kept when you sort or come back from another sheet, instead of reading the table again. A new search, filter or Refresh works it out afresh.
- Query history names the column in "Column statistics of Net sales", and lists a whole-table total asked for beside a search as "whole table", on its own, not as a second run of the search's.

### Fixed

- Clearing the search or filters on a new pivot sheet before building anything now gives the pivot its own, as it does once a pivot is built. The bar no longer says "Search and filters follow Worksheet 1" over a pivot of the whole table, and the old search no longer comes back.
- A pivot cut off at its cell limit names the outer groups it has no rows for, such as "Southwest and West not shown"; the grand total still includes them.
- "Return to this" on an earlier pivot in Query history can be undone with Ctrl+Z, in one step that also puts back the search and filters.
- On an out-of-date pivot, the rows no longer show through the column headings as you scroll.
- When a search or filter could not be read, for example because the daily credit cap was reached, the status bar no longer keeps the row range and totals of the view before.
- In the demo, a column's total is the same to the cent however it is asked for.
