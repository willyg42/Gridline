### Fixed

- **Privacy:** a file no longer has a hidden or restricted column that a visible
  calculated column reads. On the demo's small tables, exports of all rows and
  scheduled files included it while saying it was left out.
- **Privacy:** taking a restricted column out of a schedule that sent nothing
  else left it with no columns, which was read as every column. It is refused
  now, and a run of such a schedule fails instead of sending the table.
- The server leaves restricted columns out of every file of rows itself,
  including those of schedules saved earlier.
- A schedule no longer says its view "now shows" a restricted column.
