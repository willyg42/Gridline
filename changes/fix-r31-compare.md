### Added

- **+ Compare with the previous month** (or week, quarter or year) on a date placed in a pivot shows the latest two whole months and the % change between them, in one step. It stays lit while it is on, and turns off the same way. Right-clicking a month's heading offers it too.
- A chart you give no title says which periods it covers: *Sum of Net sales by Region, Aug 2026 and Sep 2026*. A scheduled file names its own.
- When a chart's bars are too close in value to tell apart, its settings say why and what helps: data labels, or a minimum for the axis.
- The form for a scheduled export starts with what sending it by email needs, and what to ask IT for.

### Changed

- A pivot value shown as a change from the previous column no longer adds empty columns under the first period and the total, on screen, in charts and in Excel files. A cell formula that reads a pivot by address, such as *=Pivot!E3*, may now point one or more columns too far right.
- The demo data, which costs nothing, no longer asks *Read the whole table?*. Your own Snowflake account still asks.
- The pivot's *Row ranking and filter* is now **Sort and filter rows**, in plainer words, and says whether each row's total or one column sorts the rows.
- One filter alone no longer reads *Group 1 · All*. Several read *All of* or *Any of*.
- Under a pivot, the status bar and Query history count its *values, not counting totals* instead of *pivot cells*.
- The warehouse's size (X-Small) is explained where it is shown, and left out on demo data.
- After a page reload, the Pivot panel no longer says *Changes not applied yet* on a pivot nobody changed.
