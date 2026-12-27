### Added

- Adding a field with very many different values (an order number) to a pivot
  is warned about in the Pivot panel, before Update, when column statistics, a
  filter's list or an earlier pivot already showed how many it has.
- Beside the sort buttons and under the search box, one line says about how
  many rows a sort or search of a very large table can read.

### Changed

- A pivot of thousands of rows appears, scrolls, collapses and takes a click
  at once: only the rows near the view are drawn. Selecting, copying, totals,
  formulas and files still cover the whole pivot.
- A text column's filter menu opens without asking to read the table. Sort or
  type a condition right away; **List values…** asks when you want the list.
- Once you agree to counts of a very large table, each new search or filter on
  it is counted by itself until the tab is closed.
- Query history shows more entries at a time, and closing it brings back the
  Pivot panel it replaced.
- The question before a count or a list of values says, under Details, what is
  read and what follows.

### Fixed

- The header says how long a pivot took in all when that was much longer than
  its queries.
- After a pivot is built again with more rows, the selected cell stays in view.
- Color rules stay on a pivot's cells when a group is collapsed or expanded.
- A calculated column such as `=E*G` says how to write a column and gives the
  formula that works, rather than only `#NAME?`.
- A pivot reused from the cache is listed in Query history as such, with no
  time or credits.
- The status bar's Max, "Query details" and "Refresh failed" are no longer cut
  off.
- Ctrl+F on a pivot finds text in the pivot's own cells, instead of the rows of
  the table behind it.
