### Added

- Conditional formatting goes with an Excel export, a scheduled Excel file and
  each sheet of a pack, as the sheet's own rules: comparisons, text, blanks, top
  and bottom N, color scales, data bars and icon sets. The email of a pivot
  shows the same colors and icons in its table of rows, with text that reads on
  each fill. A formula rule, or one on a column the file does not have, is left
  out, and the Provenance sheet says so. What a rule on a restricted column
  compares with is never sent or written.
- A run's log says which columns each sheet of a pack held, and which columns a
  view or pivot was filtered by.

### Changed

- The email's table of a pivot with weeks or months across has two heading rows,
  the week once over its values, shows F and U beside a variance, and is kept to
  about 900 pixels wide; weeks that do not fit are in the file.
- Money left on the automatic format has no cents in an Excel file or an email
  when every amount is a million or more, as in the pivot. The cells still hold
  the exact amounts.
- An Excel file of a pivot keeps its row labels in view when scrolled across,
  as well as its headings.
- A schedule of a sheet with conditional formatting says its sheet has changed
  since, until **Use this view** (or **Use this pivot**) sends the colors too.

### Fixed

- A month the data covers only in part, such as October 2025 in a pivot of
  months by years, is marked in a scheduled email and its Excel file as it is in
  the app: a dashed line or a paler bar in both charts, a star in the email's
  table and italics on the sheet, each with the days covered.
- The email of a Top 10 + Other pivot lists the Other line.
- The Provenance sheet counts a pivot's rows as the app and the email do: *6
  rows and a total line*, not 7 rows.
- The restricted columns a file leaves out, and the columns built from one, are
  on lines of their own in the email and the Scheduled exports form.
