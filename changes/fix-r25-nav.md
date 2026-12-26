### Fixed

- After Go to a deep row (such as row 500,000,000), the first turn of the mouse wheel scrolls a full step at once; before, it stopped at the edge of the loaded rows while the next rows were read. The row you went to now sits a third of the way down the grid rather than against its bottom edge.
- Sorting or filtering keeps the grid scrolled across where it was, so the column you just sorted stays in view instead of the grid jumping back to column A.
- Pressing or right-clicking a column heading that is cut off at the grid's edge scrolls the whole column into view, past any frozen columns, and the column menu stays open while it does.
