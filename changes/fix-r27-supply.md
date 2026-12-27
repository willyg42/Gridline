### Added

- **Edit…** on a scheduled export changes its name, day and time. What it exports and whom it emails stay as they are.

### Changed

- The numbers in a scheduled export's email are laid out as small tables. A reader whose mail shows only plain text gets the same numbers as lines.
- The formula box in **Add calculated column** is a few lines tall and grows with a long formula. Enter still saves.
- Pivots scroll sideways by whole columns, as tables do, and a value cut by the right edge is drawn in the part that shows.

### Fixed

- Late data no longer looks like a clean week. A pivot whose dates have no data at all says so, and where the data ends, instead of blaming its value filter. A scheduled export set not to email when it has no rows is emailed with a warning when its dates have no data at all.
- An email about a pivot with no rows no longer counts its total line as a row.
- Typing into a selected range fills the cell the selection began at, not its far end.
- Home and Ctrl+Home bring the first column after the frozen ones into view.
- The line above a pivot shows its whole text instead of cutting it off.
- The message of an empty pivot stays within the part of the sheet that shows.
- Adding a calculated column no longer narrows the other columns.
- Typing a grouping's name (Week) in the pivot panel's date list lands on it.
- Enter in the table search chooses the table found, and **Open worksheet** no longer opens a table the search has hidden.
