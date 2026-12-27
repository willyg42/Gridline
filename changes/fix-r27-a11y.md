### Changed

- When a sort, filter, search or column change finishes, a screen reader hears what was done ("Sorted by Net sales: Rows 1–21") rather than "Sorting by Net sales".
- Running a panel's command from the command palette while the panel is open goes to the panel instead of closing it.

### Fixed

- Ctrl+Z now undoes adding, changing, moving, deleting or clearing conditional formatting rules, deleting a chart, and renaming the connected table, each as one step in order with your other changes. Before, it passed over them and undid something older.
- The pivot panel's Update button no longer covers the control the keyboard is on, nor do the buttons at the foot of the chart, calculated column and value settings. In a short window they scroll with the rest.
- After "+ Add value", the keyboard goes to the new value.
- Collapsing or expanding a pivot group from the keyboard stays on its button, and a screen reader hears "West collapsed".
- Sorting a pivot is announced, and the sorted heading says so to a screen reader.
- Moving from cell to cell no longer reads out the count, sum and average of that one cell. Selecting several cells still does.
- Escape on a dropdown that is not open closes its panel. An open list closes first.
- F6 reaches the Conditional formatting, Insert chart and Add calculated column panels.
- The same value added twice to a pivot is told apart in the grid, laid-out files and scheduled emails: "Sum of Net sales" and "Sum of Net sales (2)".
- Ctrl+Page Up and Ctrl+Page Down from the charts keep the keyboard on the page when the next worksheet has no charts.
- A screen reader hears selected pivot cells as selected, and "Charts (1)" without its arrow.
- In the pivot panel, Row and Column look pressed when the field is there.
- On a phone-wide window, or zoomed to 400%, the pivot panel, its Update button and "Connect to Snowflake" stay on the screen.
