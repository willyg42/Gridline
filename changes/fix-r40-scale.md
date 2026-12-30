### Changed

- Money in a pivot that reaches a billion is shortened on Automatic ($520.5B); the formula bar has the exact amount.
- A list cut at 1,000 rows says how many rows there are in all, when it has no UNIQUE.
- Scheduling a report sheet that cannot be sent (a list, SUMPRODUCT and the like) says so when the form opens, naming every such cell.

### Fixed

- A sheet holding a large list no longer freezes the page: scrolling, keys and switching to it answer at once.
- Ctrl+F on a table that goes on past the loaded rows says which rows it counted and offers to search the whole table.
- Chart with one cell selected on a table's rows no longer leaves an empty pivot sheet: it says to select columns, with Build a pivot to go on.
- A formula over a range of pivot cells, such as =MAX(Pivot!C2:C7), keeps the currency format.
