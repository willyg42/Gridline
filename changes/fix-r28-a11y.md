### Added

- Pivot groups collapse and expand from the keyboard: Alt+Shift+Left and
  Alt+Shift+Right on a cell of the group, its right-click menu, or the command
  palette. The result is announced.
- Alt+Down on a cell opens its column's filter. In a column with a list of
  allowed values it still opens that list.

### Changed

- Collapsed pivot groups stay collapsed after Update while the row fields they
  belong to are unchanged.
- Escape in a pivot keeps the active cell, as it does in a sheet; it only
  gives up a wider selection.
- Announcements after a sort say its direction, and the number of matching
  rows is read out when it is known.
- Changing the theme is announced.

### Fixed

- In a short window, or zoomed to 200%, the page scrolls and the grid keeps a
  usable number of rows instead of shrinking to one or two.
- At 320 pixels wide the toolbar, its menus and the bars above a pivot wrap, so
  every control can be seen and reached.
- Links in the bars above a pivot are easier to read in the dark theme.
- Leaving the chart settings with Shift+F6 after typing a title, or updating a
  pivot from a value's Settings button, no longer loses the keyboard's place.
- Closing the chart settings after typing a title no longer risks leaving a
  dashed preview behind.
- Chart bars that open their rows are named as buttons to a screen reader.
- The number of formula suggestions is no longer read out after the list has
  closed, and undoing a filter is announced once.
- The grid's name follows a renamed table.
- Ctrl+Page Up and Ctrl+Page Down change sheets from the toolbar's and status
  bar's dropdowns too.
- Emails with tables state their language and mark row and column headings.
- The formula bar and the Pivot panel's field search are no longer grey boxes
  in the dark theme.
