### Added

- A condition of SUMIFS, COUNTIFS and the like may be a range of cells or a
  list such as `{"West","Central"}`; SUM, MAX, AVERAGE and the like take the
  figures together.
- The rows of a table say where its data ends as soon as they are shown, not
  only after a pivot.

### Changed

- Removing a pivot renames a sheet still called "Pivot" to "Worksheet N", and the
  Chart button is no longer highlighted while its charts are not shown.
- A CSV of a pivot names its partial periods in the record that goes with it.

### Fixed

- A range as a condition showed 0 with no warning. It now gives a figure for
  each value, or says that a cell holds one.
- A range given where one value is taken (LEN, IF, XLOOKUP and others) could give
  a wrong answer; it now shows `#VALUE!` with the reason.
- Ctrl+Z after Remove pivot took back two steps, so the pivot returned without
  its chart or empty.
- A blank sheet's column menu no longer offers column statistics.
