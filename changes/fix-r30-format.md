### Added

- `TEXT` takes formats in thousands, millions and billions: each comma after the
  digits divides by 1,000, as in `"$#,##0.0,,,"`, and K, M, B or a text in quotes
  can follow (`"$#,##0.0,,,B"` writes $705.6B).
- `REGEXTEST` works as another name for `REGEXMATCH`.
- Column statistics show the median of a number column. On Snowflake it is an
  estimate, marked ≈, from the query already made.

### Changed

- A horizontal bar chart opens tall enough for the names and labels of its bars,
  until you size the charts area yourself. Month and weekday names too long for
  their bars are shortened to Jan, Feb, Mon instead of cut off.
- Number boxes select what they hold when you go into them, so typing replaces
  it, and say so when what you typed is not a number they can take.
- A `#VALUE!` from an unknown `TEXT` format, or from `TEXTSPLIT` on its own, says
  what to change.
- A cell can show up to 15 decimals.

### Fixed

- **Decrease decimal** and **Increase decimal** change what you see by exactly one
  place on Automatic, in a sheet and on a pivot: 0.63 becomes 0.6 or 0.627.
- A calculated column that gives text, such as `=TEXT(MONTH([Date]),"00")`, starts
  as Text and keeps its leading zeros. A text such as 03 in a Number column keeps
  them too, on screen and in Excel and JSON Lines files.
- Renaming a pivot value keeps the colour chosen for it in charts.
- On a pivot, a new conditional formatting rule starts on the value you selected,
  not on the first one.
- A calculated column that answers yes or no shows TRUE or FALSE, not 1 or 0.
