### Added

- Keep only the latest whole periods: beside Leave out partial periods in the Pivot panel, enter 1 for the latest whole week, month, quarter or year the data has, or 2 for it and the one before. The periods are worked out again on every update, export and scheduled run, and the bar above the pivot names them ("Aug and Sep 2026, the latest two whole months").
- A scheduled export that fails emails its recipients that no file was written, and why. A Run now that fails is shown only in the Scheduled exports list, where a last run that wrote no file now stands out.

### Changed

- With several values, a pivot's column labels (such as weeks) stand once above their values, with each value's name below, so more columns fit. Copies, addresses such as =Pivot!B2 and screen readers still get each column's whole name.
- A tabular pivot keeps all its row label columns in view when scrolled sideways, as long as they leave enough room for the values.
- The email of a scheduled pivot with up to 25 rows and no column fields lists the rows whatever their order.

### Fixed

- A scheduled pivot that leaves partial periods out, when only part of its one week has loaded, no longer fails without an email. It sends the same rows the grid shows, marked partial, in an email that starts "Check the data:" and says how far the data goes.
- End in a wide pivot stops with the last column at the right edge, without empty space beside it or a hidden row label. Moving a field between Rows and Columns keeps the active cell in view.
- Leave out partial periods in the bar above a pivot ticks the box in the open Pivot panel at once.
- A schedule whose name was suggested ("… - Monthly") follows its frequency when that is edited; a name you gave stays.
- The bar above a pivot that leaves periods out says its totals cover those periods, not the whole table.
- The box for a custom number format stays open while you type in it, also when the grid scrolls or loads.
