### Fixed

- Scheduled report sheets sort lists by a column's custom order, as the sheet does, including the first rows taken from such a list and totals of them.
- Where a pivot of a table hides small groups, another sheet lists its labels only as distinct rows in the order of the labels (with `UNIQUE`). A list that repeats rows, or would come in its sheet's sort order, now reads hidden, on screen and in scheduled reports.
- Totals asked for by values inside a scheduled list formula now count toward the sheet's limit of 100 totals.
