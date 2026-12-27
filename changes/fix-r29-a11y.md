### Added

- Alt+F5 updates a pivot that is out of date, and on a table refreshes its
  data. **Update pivot** is also in the pivot's right-click menu and the command
  palette, and F6 stops at the **Update** button.
- Type the start of an item's name in any right-click or drop-down menu to go to
  it (`sort l` for **Sort largest to smallest**). A space typed as part of the
  name no longer presses the item the keyboard is on.
- Alt+Down on a pivot opens the Pivot panel at a filter on the cell's field.
- **New blank sheet** in the command palette, first when you type "blank".

### Changed

- An out-of-date pivot keeps its full contrast. A dashed frame and the bar above
  it say it is out of date, instead of faded figures.
- **Refresh data** on an out-of-date pivot updates it.
- Undo and redo say which cells they changed (**Cell edit undone in E3**) and
  select them.
- In a formula, Tab takes the first suggestion and Enter commits what you typed,
  as the hint says. Enter takes a suggestion only once you picked it with the
  arrow keys.
- After a search or filter, a screen reader hears how many rows match, or that
  they are not counted yet and how to count them.

### Fixed

- The Filter panel's messages, such as why a value was refused, are read out and
  tied to the box they are about.
- A calculated column you were typing is kept when another panel opens, and
  comes back when you open it again. The warning that Escape discards it is
  read out.
- In **Scheduled exports**, saving a schedule's email goes back to its
  **Email…** button, and deleting one goes to the next schedule's **Edit…**
  button, never to **Run now**.
- Ctrl+Z works from the header and toolbar, not only from the grid.
- Escape on "Read the whole table?" no longer closes the Filter panel under it.
- Renaming the table with Enter or Escape goes back to the grid, and Escape from
  renaming a sheet goes back to its tab.
- Undoing a pivot sheet's own search or filter makes it follow its data sheet
  again.
- An out-of-date pivot no longer says the data sheet changed when the pivot
  itself was filtered.
- The calculated column formula's hint is read once, not twice.
- F6 reaches the table picker of a new worksheet.
- The first heading of the pivot table in a scheduled email names its field
  instead of being empty.
