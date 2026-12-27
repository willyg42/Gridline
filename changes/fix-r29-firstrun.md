### Added

- The menu (⋯) on a pivot's date field has **Latest 2 whole months** (or weeks, quarters, years, as the field is grouped), and **Show every month again** to undo it. Help names it.
- When a date filter such as Last month finds no rows because the data ends earlier, the grid says where the data ends and offers periods that have data as buttons, as an empty pivot does. On a very large table that needs one read, so **Find where the data ends** asks first.
- A formula typed in the empty area beside a table is offered as a calculated column: press Enter, or the button that names it, and only a column name is missing.

### Changed

- The bar above a pivot is short: what the pivot is of, and anything that changes how its numbers read (the cell limit, partial periods, where the data ends). **Details** shows the rest.
- A new chart of two or three periods with several series starts as bars side by side, with the pivot's rows along the axis, instead of lines. Charts already set up stay as they are.
- **Chart** on a worksheet that already has a pivot goes to that pivot and opens the chart settings there. **New pivot instead** makes another.
- On the demo data, agreeing once to read a whole table covers every kind of read of it until the tab is closed. On a Snowflake account each kind still asks.
- An email address with no ending, such as me@example, is asked about before it is used. Choose the button again if it is right, as a name on a company network can be.
- **Run now** says whom the file was sent to, and a schedule's suggested name starts with the pivot's values (*Net sales by Region - Weekly*).
- The welcome text says that scheduled emails leave through your mail server, and Help says where a formula can be typed.

### Fixed

- A pivot sorted by one column (Sep 2026) stays sorted by it after a reload, and so do its chart, a Top 100, *Sort as one list*, ranks, and a fourth row field or third column field.
- A change made just before a reload or before the tab is closed is no longer lost.
- The grand total's % change from or to a partial period is marked \* and not coloured, as the rows above it are.
- A pivot that loses most of its columns shows its first ones, instead of staying scrolled past them.
- A new pivot no longer starts with the date grouping and filter field chosen for the last one.
- The filter panel no longer says to type a value for a condition that takes none, such as Last month.
