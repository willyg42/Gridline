### Added

- `TEXT` takes `dddd` for the full weekday (`Monday`), in cells, in calculated columns run in Snowflake and in the demo. The user guide shows how to write a quarter label (`="Q" & QUARTER([Business date])`), as `TEXT` has no quarter format.
- XLOOKUP can match on two columns of a blank sheet by joining them with `&` on both sides, such as `XLOOKUP([Region] & "|" & TEXT([Business date], "yyyy-mm"), Targets!A:A & "|" & Targets!B:B, Targets!C:C)`, so a key column no longer has to be built by hand.

### Fixed

- The formula panel no longer says "Ready to validate" while the line under it shows an error, such as a `TEXT` format that is not supported.
- A new calculated column whose XLOOKUP returns money (a currency column, or blank-sheet cells formatted as currency) starts as Currency, not Number.
- Cells copied from a table's money or percentage column keep that format when pasted into a blank sheet, and cells copied with **Copy with headers** paste with the column names as their first row, keeping their formats.
