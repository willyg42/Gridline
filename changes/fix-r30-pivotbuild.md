### Added

- Before its first Update, a pivot sheet names the fields picked so far and has an **Update** button of its own. A date that keeps only its latest periods says so on its chip in the panel (*latest 2 whole months*).
- A value against last year, or year to date, on exact dates shows only dashes: the Pivot panel now says why under the value, and **Group Business date by month** puts it right.
- Searching the pivot fields for a restricted column says that it is restricted, and a search that matches nothing says so.
- On the demo data, calculated columns of Sales targets can be grouped by, summarized and filtered in its pivot, and column statistics work on that table.

### Changed

- A date ticked for a pivot goes in by month when its dates are known to cover more than two months, instead of listing every day. **Use exact dates** in the message, or *Exact date* in its grouping, lists the days. Nothing extra is read to decide, and saved pivots stay as they are.
- **Sort as one list** and **Keep only the latest** can be chosen at once: they set Tabular row labels, Subtotals off or Leave out partial periods as needed, and say so. When they cannot apply, the reason is written under them.
- The bar above a pivot says what F and U mean, and names the latest whole month, without opening **Details**.

### Fixed

- **Add % change from the previous month** no longer vanishes from a value's menu when the month is above another row field: it stays, with what to move first written under it.
- Sorting a pivot from a heading updates **Order** in the open Pivot panel at once.
