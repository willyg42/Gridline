### Changed

- On a pivot, Tab goes to the next cell and Shift+Tab to the one before, as on a table, instead of stopping at every group's collapse button. Space on a group's cell collapses or expands it.
- A filter's list of values is one Tab stop. Down goes into it from the search box, the arrows, Home, End or a value's first letters move through it, and Space ticks.
- Pasting several cells over a table goes straight in, and one undo takes it back. It asks first only when it would replace something you typed, and says how many cells.

### Fixed

- Error messages, and a calculated column's name and formula, are easier to read in the dark theme: all meet the 4.5:1 contrast guideline.
- Adding a filter in the Pivot panel is read out, as removing one is.
- Escape from Filter or Columns opened from the command palette goes back to the cell you were on.
- Entering a formula with several cells selected says which one cell it filled, not the whole selection.
- F6 from the line of figures above the toolbar goes to the toolbar, not past it to the grid.
- Enter in **Send a test to** sends the test instead of saving and closing the email settings.
- The Filter panel's hint says how to list the values with the keyboard too.
- **Unique rows** on a table that cannot show them no longer uses up an undo step.
- A "Delete this schedule?" question left open is gone when you open **Scheduled exports** again.
- Undoing a search or filter that matched no rows goes back to the cell you were on, not to A1.
- Undoing a new calculated column says so, instead of "Restored calculated columns".
