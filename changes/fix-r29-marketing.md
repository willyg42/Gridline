### Added

- `REGEXMATCH`, `REGEXEXTRACT` and `REGEXREPLACE` in cells and calculated columns, and `INDEX(TEXTSPLIT([Campaign], "_"), 2)` for one part of a name split at a separator.
- A chart series can take any color, typed as a hex code, with a note when it is hard to see.
- **Copy as shown with headers** in the right-click menus and the command palette copies the text the cells show with their headings.
- A value's settings can leave out the F and U letters; changes keep their sign or an arrow, and copies, files and emails follow.

### Changed

- A chart's trendline leaves partial periods out, on screen, in the emailed picture and in an Excel file's chart. The legend names the line and the note under the chart says what it leaves out.
- A chart's series colors belong to the series' names, so a filter or a new series no longer moves them. Colors chosen before are carried over.
- In a pivot, the first Escape after a copy keeps the selection.
- An email's summary of a pivot shown as % of row total names the largest column and its share, instead of always 100.0%.

### Fixed

- A stacked chart of shares adding up to 100% no longer gets an axis to 150% after a filter.
- A week-over-week change stays a comparison with the week before when the pivot is sorted by a value; it compared each row with the row above.
- A horizontal bar chart in an Excel file lists its bars top to bottom as on screen, with the values along the bottom, and a chart of shares has a percentage axis.
- A small chart card gives the plot more room by shortening its notes to a line.
- The selection's summary stays on one line beside many worksheet tabs.
