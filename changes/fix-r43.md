### Changed

- Restricting a column for everyone names the scheduled exports that use it before you confirm.
- From another sheet, a table whose pivot hides small groups gives only totals of all its rows (and lists of its text and dates). Its cells, ranges, lookups (XLOOKUP, VLOOKUP, MATCH, INDEX), ranked values, filtered or numeric lists and totals by a condition read *hidden*, with whatever is worked out from them.

### Fixed

- A blank sheet no longer offers Column statistics, which it cannot give.
- Asking to resume a run a reviewer paused clears the earlier red refusal.
- Long values in the Column statistics cards wrap inside the panel.
- A single selected formula no longer repeats its value as Count, Sum, Average, Min and Max in the status bar, and totals of formulas are shown in their format.
- A file of rows that ends well before today says so in its record and in the scheduled email, as a pivot file does.
- A click in the name box keeps the whole reference selected after an entry that was refused, so retyping replaces it.
- A formula that totals cells pasted from a cut list is marked, and so are the exported file and a scheduled sheet.
- Copying a whole list with its first cell pastes values, not a formula that reads other columns where it lands.
