### Changed

- A whole-column formula says which rows it covers when a filter or a search leaves some out ("42 of 78 rows: filtered on Worksheet 2"), beside the formula bar and in the cell's tooltip. Values typed over cells that are not in Snowflake's total are now said beside the formula bar too.
- The Restrict dialog lists the formulas, on any sheet, that read the column and become #REF!, and says how many earlier files of a schedule still hold it.
- A formula that points at a restricted column says that it is restricted and how to bring it back, not only that it is hidden.
- A file's record names the condition, denominator and time rule of a pivot's values, the filters of a compared table, and the totals an Excel pivot is laid out without.

### Fixed

- A pivot's Top N or value filter is now stated wherever a file is described (the Provenance sheet, the record beside a CSV or JSON Lines file, Parquet metadata, the email and the list of runs): the rule, how many rows it kept of how many, where the rest went and any tie left out. "All matching rows included" no longer says yes when the rule left rows out.
- A Top N pivot compared with another table no longer has, in its file, the rows only the other table has.
- A schedule of an unsorted view no longer says it lost its sort when a column built from a restricted one is left out, and a pivot's count of rows is kept.
- A whole-column formula on another worksheet includes values typed over that worksheet when all its rows are loaded, as a range with row numbers does.
- The email of a pivot compared with a second table names both tables.
- The change history says which restricted columns were left out when a schedule was made.
- A suggested schedule name is no longer cut in the middle of a word.
- "Read the whole table?" no longer opens over a formula being typed: it waits until the edit is finished.
