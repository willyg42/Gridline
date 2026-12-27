### Added

- Pivot dates can be grouped by day of the week (Monday first) and month of the year, in calendar order, in the grid, charts and files. With months of the year in Rows, the field list's menu adds the same date to Columns by year.
- Date filters can keep one day of the week or one month of the year, whatever the year.
- A value compared with last year can compare a partial latest period with the same days last year (October 1 to 27 with October 1 to 27) instead of the whole period. It is a tick box in the value's settings.
- TEXT writes more everyday formats, such as `mmm d`, `mmm d, yyyy` and `$#,##0`, and says which formats it knows when it is given another.

### Changed

- Copied numbers keep the format they are shown in (dollars, percent, decimals) when pasted into a spreadsheet, from sheets and pivots, and are still numbers.
- With dollars, percentages and plain numbers selected together in a pivot, the status bar shows the Count and leaves out a Sum or Average that would mix them.

### Fixed

- Excel files, including emailed and scheduled ones, open with columns wide enough for their headings and values.
- A pivot's row numbers agree with the name box, and a reference typed in the name box or Go To selects that cell of the pivot.
- "Leave out partial periods" no longer stays on the banner of an empty pivot.
- "Color bars by target" no longer runs off the side of the Create chart panel.
