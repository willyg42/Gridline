### Added

- A scheduled export that wrote no file, or whose email did not go out, is named in a line above the sheet that opens Scheduled exports, where the reason is. It is read out by screen readers and stays after a reload, until you open that list or dismiss it, or a later run succeeds.
- A value's ⋯ menu in the Pivot panel adds its difference or % difference from any other value in one click, named Var or Var %.

### Changed

- The email of a scheduled pivot with weeks or another field across the top lists its rows, with the latest columns that fit and the total, and says how many are left to the file. With a variance, its highest and lowest rows go by that value.

### Fixed

- The details of an Excel export of a pivot sorted as one list say so, not "within each group".
- Opening the Pivot panel beside a pivot no longer widens its value columns so that the last one is pushed out of view.
- A number that rounds to zero is never shown as a negative zero, such as "-0.0%" in the status bar or "(0.0M)" in a cell shown in millions.
