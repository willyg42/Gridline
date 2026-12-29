### Added

- A hosted deployment that runs queries as each person can keep a shared audit log in a table of its own (`GRIDLINE_AUDIT_TABLE`): who restricted a column or lifted it, asked for and finished an export, or shared, deleted or restored a workbook, with the table, columns, rows and query ID, and never a value. File › Audit log lists it with filters. People named in `GRIDLINE_AUDIT_REVIEWERS` see everybody's events, anyone else their own.
- When the audit log cannot be written, exports, lifting a restriction, sharing with someone new and deleting a workbook are refused with a message, and reviewers see since when.
- `GRIDLINE_DEMO_HOSTED=on` shows the hosted experience on demo data on your own computer, with several people to choose from.
