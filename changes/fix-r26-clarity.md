### Added

- A pivot by week, month or quarter whose data stops a whole period or more before today says so in its banner: *Data ends Oct 27, 2026: there is no data for Nov or Dec*.
- When pivot cells are marked F or U, the banner explains them: *F favourable · U unfavourable*.
- The ⋯ menu of a date in the Pivot panel's field list offers **Add to Columns by month** and **Add to Rows by month**, in one step.
- While the demo is explored, the header says *Demo data · no charge*, and the welcome screen says the demo can be explored at no charge.

### Changed

- On the demo data, the question before a large read says *This is demo data: nothing is charged* instead of naming warehouse credits, and the Compute tile, pivot panel, wide-search and automatic-refresh notes show no credit estimate.
- **Connect to Snowflake** in the header is no longer the highlighted button; the welcome screen's Connect stays the first choice.
- The Compute tile reads in plain words: *X-Small · last query about 0.0010 credits · today about 1.50 credits*.
- Under Query time, **Query details** opens what Snowflake ran and the query's ID, which no longer fills the header; the SQL button's tooltip says what it shows.
- File › **Pin every table to now** is now **Freeze all tables at this moment**, with a tooltip saying what it does.
- After **Schedule**, the form starts afresh as *Schedule another …* with an empty name, rather than a ready-made *… (2)* inviting the same schedule twice.
- Help's month-on-month steps name the Pivot panel's buttons rather than dragging.

### Fixed

- After a pivot is built again (a value added, Update), the selected cell stays on the same row and column labels, and the view keeps its scroll, instead of landing on another cell; the toolbar's number format then shows that cell's format.
- **Add this pivot** is unavailable, with *Already in this schedule*, on a schedule that already sends the pivot as it is now.
- Escape in the Pivot panel, once a pivot is built, closes the panel and puts the keyboard on the pivot, so Ctrl+End and the arrow keys work there at once.
