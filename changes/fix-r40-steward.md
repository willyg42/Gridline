### Changed

- A formula that reads a list cut to its first rows (SUM, COUNTA, COUNTIF, XLOOKUP and formulas built on them) now shows `#CALC!`, says why and points to SUMIFS or COUNTIFS, on every sheet, in files and in copies. The status bar gives no sum of such a list, a chart of it says it is cut, and copying it says so.
- Query history lists the reads that UNIQUE, SORT, FILTER and TAKE make.
- A CSV schedule's email and record now say how old the data is and which months have no rows, and carry the headline figures, as an Excel schedule's do. The Excel file's Provenance sheet says how old the data is too.
- A formula pointing at a column restricted for everyone now says so, and which column it means.

### Fixed

- The audit log of a scheduled run no longer lists a column restricted for everyone as sent. It names it apart, with who restricted it, and the file's record and email say restricted for everyone rather than in the workbook.
- A schedule no longer says that it goes on sending a column restricted for everyone.
- A column whose restriction is lifted comes back where the table has it, is read without pressing refresh, and a note says it was lifted.
- Selecting a column of a list counts the cells of the list, not only the formula's own.
