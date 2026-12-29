### Added

- A hosted deployment that runs queries as each person can keep a shared audit log in a table of its own (`GRIDLINE_AUDIT_TABLE`): who restricted a column or lifted it, asked for and finished an export, or shared, deleted or restored a workbook, with the table, columns, rows and query ID, and never a value. File › Audit log lists it with filters. People named in `GRIDLINE_AUDIT_REVIEWERS` see everybody's events, anyone else their own.
- When the audit log cannot be written, exports, lifting a restriction, sharing with someone new and deleting a workbook are refused with a message, and reviewers see since when.
- `GRIDLINE_DEMO_HOSTED=on` shows the hosted experience on demo data on your own computer, with several people to choose from.
- A hosted deployment that runs queries as each person can run scheduled exports itself and email them, with nobody's computer on (`GRIDLINE_SCHEDULE_TABLE`). A schedule reads as the person who made it, only they see it, and it is sent at most once however many servers run. After the server restarts it waits until its owner opens Gridline once.
- The operator of a hosted deployment sets the mail server, its password and the domains that may be emailed through the environment. People choose only recipients and a message.
- A scheduled export can be paused and resumed.
