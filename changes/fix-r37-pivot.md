### Added

- **Hide groups of fewer than** can count the different values of a column (**different Employee ID**) instead of rows, so that one person with a row a month is still a group of one.

### Fixed

- An Excel file's Provenance sheet no longer repeats "Filters the compared table lacks".
- A date that reads as a year of five digits is refused when the filter is added, and date errors name the column as the app does.
- A CSV or other one-line-per-cell file of shares of a parent total says that subtotals and totals are not in it.
- The heading drops "pivot" once the pivot is cleared.
- Scheduled email is quieter: no leading "Written", no demo query ID, and the highest and lowest lines give the figure without repeating the value's name.
- Clearer wording in the Connect dialog; an empty pivot no longer hints at typing a formula; the message after **Chart** builds a pivot no longer goes out of date.
- Chart text is larger, a chart alone under the grid takes its whole width, and **Enlarge** makes the text grow with the chart.
- **Chart** with one cell selected stays on your sheet and starts a chart there, rather than moving you to the pivot already charted (the message offers to go there).
- A chart of a pivot that hides small groups says they are hidden, not zero: a note on the chart (and on the one in an emailed or Excel file), "(hidden)" on a category with nothing shown, and **<5** or **hidden** in its data table.
- A value named **% change** (or **Var %**) loses that name when it is no longer shown that way.
- A hosted schedule no longer says you are emailed when it has no address to email; each schedule says whom it tells.
- Compared with a monthly table such as targets, the month the data ends in is shared by the days the data covers, as a filtered month is: **On or after 15 Sep** and **Between 15 Sep and 27 Oct** now give the same target, and the line above the pivot, the file's record and the email say that the data ends Oct 27.
