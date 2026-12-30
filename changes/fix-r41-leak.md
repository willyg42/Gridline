### Added

- The schedule form says which columns in the file are worked out from hidden columns.
- A schedule that still sends a column the sheet now hides says so on its card, and one with a column restricted for everyone says its runs leave it out.
- A blank sheet whose formulas read a table names the table, where its data ends when that is known, and when it was last read.
- Pasting cells copied from a cut list says they are not all of it.

### Fixed

- After a restriction on a column was lifted, hiding that column did not keep it out of scheduled files, emails and exports. A file now has exactly the columns the form lists. Workbooks saved in that state are cleaned as they open.
- A column hidden before it was restricted stays hidden when the restriction is lifted.
- A schedule no longer says the view "now shows" a column that is restricted, and that runs still send it.
- The rows of a table say where its data ends, once a pivot has read it, as its pivot does.
