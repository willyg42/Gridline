### Added

- A formula can read single cells and short ranges of another table worksheet, such as `='Worksheet 2'!C3` or `=SUM('Worksheet 2'!C3:C20)`. It gives the value that worksheet shows there, in its own sort, filters, search and columns, whether or not it is open, and reads only the pages it needs. Where the row at an address can change, the cell's tooltip says so.
- A scheduled CSV, TSV or JSON Lines file comes with a small text file beside it, and in its email, that says where it came from: table, filters, time and query. After a direct export the message offers Save its record.

### Changed

- Renaming a worksheet changes the formulas that read it.
- Credit estimates read "about 0.0008 credits" or "less than 0.0001 credits" everywhere.

### Fixed

- A column named in brackets in a cell formula, such as `=SUM('Worksheet 2'![Sales])`, is answered with the letter to write instead before it is applied.
- A formula that reads a column or worksheet that does not exist says which one is missing, and what the last column is.
- A value still being read is no longer replaced by the IFERROR alternative.
