### Added

- A chart's colors can be chosen: a palette (Standard, Cool, Warm or Blues, each checked for color-blind readers) and a color for any one series or slice. They are saved with the chart and used in the emailed picture and an Excel file's chart.
- A chart's right axis takes a title, a minimum and a maximum of its own, as the left one does.
- Bar and line charts can show a trendline (a straight line through each series' values), on screen, in the emailed picture and in an Excel file's chart.
- "Copy as shown", in the right-click menu of sheets and pivots and in the command palette, copies the text the cells show ($704.9M) for a message or slides. Copy still copies the plain numbers.

### Changed

- A pivot by day of the week or month of the year says when its dates hold more of one day than another (53 Tuesdays but 52 of every other day) or only part of a month, marks the short months as partial, and points to an average per date. Charts of it say so too.
- Adding a date from the field list to Columns while it is in Rows by month of the year adds its years beside it instead of moving it; the message offers to move it.
- "+ Add value" suggests amounts before ratios, and an average for a ratio such as sales per order.
- Data labels on charts use the pivot's own decimals ($4.4B, not $4.4393B), and the ticks of an axis all have the same number of decimals.

### Fixed

- With "Compare a partial latest period with the same days last year" ticked, a pivot whose dates do not reach those days shows a dash with the reason, not a percentage against the whole period.
- Square brackets inside quoted text in a formula, as in `=[Region]&" [new]"`, are text, not a column.
- In a sheet, one amount divided by another (`=B4/B3-1`) shows as a percentage instead of "$0.0M".
- An Excel file's chart has the data labels the chart on screen shows, and its right axis is in dollars when its values are.
- The note under a small chart no longer runs past the card, and the bar below the grid stays on one line with many sheets.
