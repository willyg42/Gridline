### Added

- Ctrl+Z and Ctrl+Y step back and forward through a pivot's updates, sorts,
  rankings and layout changes. The last few results are kept, so stepping back
  usually asks Snowflake nothing.

### Changed

- While a new pivot is built, the one before stays on screen, greyed and marked
  as updating, instead of going blank. **Cancel** goes back to it.
- A pivot that is filtered, laid out or ranked another way opens at its top
  left. Sorted from a heading, it opens on the first row with that column still
  in view; refreshed, it stays where you were.

### Fixed

- A pivot answered from results read in the last 5 minutes says when they were
  read, not that they were read just now. **Refresh data** always reads the
  pivot again.
- An empty pivot sheet no longer shows the query time and cell count of the
  pivot shown before it.
- A pivot cut short at its cell limit says how many of its rows are missing
  though the grand total counts them, in the banner and in a line above the
  grand total.
- Values in a pivot's last column were still cut to "$3,93…" after the bar
  above the pivot changed height.
- Going back to a pivot after the search or filters of its data sheet changed
  no longer loses the place it was scrolled to.
