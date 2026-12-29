### Added

- MEDIAN, QUARTILE and PERCENTILE of a whole column or a long range of a table
  sheet are worked out in Snowflake over every row, instead of showing #REF! or
  #VALUE!. Snowflake's answer is an estimate, as in Column statistics, and the
  cell marks it with ≈.
- A blank sheet whose formulas read tables shows their query time and has its
  own Query history.
- A large copy is listed in Query history as one entry, with its reads, time and
  estimated credits. Repeated finds, and the pages formulas read from another
  sheet, are added up the same way.

### Changed

- A blank sheet grows to hold a paste, up to the 100,000 cells one copy takes, as
  one step to undo. Clearing a range takes as many. A paste that makes the
  workbook too large to save says so, and one that does not fit a table says why.
- Ctrl+End on a blank sheet goes to its last cell in use.
- A new chart of a Top N pivot leaves Other out, and says so, when Other is more
  than five times the largest row shown. Include Other brings it back; charts
  already made are not changed.

### Fixed

- In the demo, searching or filtering by part of an order ID counts every
  matching row, so pages, counts, totals, statistics and pivots agree.
- A count smaller than the rows already on screen is never shown as the count: it
  reads as not counted, with the rows seen so far and a way to count again.
- Query history names calculated columns and other sheets' columns as people see
  them, states the conditions of SUMIFS and COUNTIFS, and labels a pivot that
  comes back out of date with the search and filters it was built over.
- The toolbar's progress text for a copy or a pivot is no longer cut off.
