### Added

- While you type a formula, click a cell to put its reference in. Click another to replace it, drag or Shift+click for a range, Ctrl+click to add another reference, and click a column's heading for the whole column. The cells pointed at have a dashed outline, and F4 fixes the reference just written.
- Click another worksheet's tab while a formula waits for a reference to point at its cells. Enter goes back and stores the formula where you began it.
- While you type a calculated column's formula beside the grid, clicking a column writes its name.

### Changed

- The help under the formula bar makes way when the mouse goes to the cells to point at one.
- While a formula is typed, whole columns such as E:E are coloured in the grid too, and another worksheet's references no longer colour this worksheet's cells.

### Fixed

- Clicking a cell while typing in another no longer loses what was typed: it is stored first, and an entry that cannot be stored (a formula with a mistake, text in a number column) stays in the formula bar with what is wrong, until it is corrected or you press Escape.
- Dragging the grid's scroll bar while typing a formula no longer ends the edit.
