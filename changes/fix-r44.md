### Added

- A bar chart that sets two periods side by side writes the change above each pair, so a 3% fall is visible while the bars still start at zero.
- **Restrict for everyone** names every scheduled export that uses the column, whoever made it, and takes an optional reason that the audit log keeps.

### Changed

- How old the data is reads the same everywhere: monthly figures end with their month (*Latest data Oct 2026*) and count as old from its last day, on screen as in emails and files.
- Query history opens from a button labelled **History** beside SQL.
- The note under **Remember this connection** says what is kept for single sign-on, and the connect form shows **More options** without scrolling.
- The pivot panel shows all the fields of a table like the demo one without a scroll box of its own.
- Cells pasted from a cut list, and totals over them, have an amber edge, and the status bar says a selection includes them.

### Fixed

- A formula that reads a count from a pivot (`='Pivot'!C5`, GETPIVOTDATA) no longer shows it as money, on screen, in an email or in an Excel file.
- Values copied from a list keep their currency or percentage when pasted.
- MEDIAN(IF(…)) and the like read as the values they work out, not as the column the condition tests.
- A large total in Column statistics no longer wraps onto a second line.
- A pivot read a few seconds ago is no longer marked as cached.
- The age of the data on a blank sheet is at the start of its heading, so a narrow window does not cut it off.
- The audit log no longer says a paused or resumed schedule sends a column that a table rule leaves out.
- A refused **Run now** says why beside its schedule.
