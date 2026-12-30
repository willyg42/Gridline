### Added

- A pivot compared with another table, and kept to its own rows by a filter that table lacks, says how many months or groups have a value there and no rows here, and which when they are few: above the pivot, in the email and in the file's record. *All matching rows included* points to it.
- Hosted: sending a table to an address that a schedule paused by a reviewer sent it to shows who paused it and why, and asks before going on. The audit log names the paused schedule beside the new one.

### Changed

- **Uses restricted columns** in the audit log also lists the pauses and resumes of a schedule that uses restricted columns.
- A scheduled email's title for the latest period says when a later whole period has no rows under the pivot's filters, so it agrees with the periods named above the pivot.

### Fixed

- The email and record of a pivot whose compared values cannot be in the file (that table lacks one of its fields) now say so and why. The schedule form no longer says that such a file is laid out as shown without naming the exception, and a schedule's card no longer says that its compared table was removed.
- A scheduled email no longer warns that the data may be late when the pivot's own date filter cuts the period: it says which days the filter keeps.
- Large amounts that only a pivot's subtotals have (a target by region, with statuses below) no longer gain ".00".
- Taking an inner row field out of a pivot keeps a sort by value that does not use it.
- A pivot by month, quarter or year compared with a monthly table (targets) left out the target of a month that a date filter starts or ends inside, but kept that month's sales, so attainment was overstated. The month's Sum or Count is now shared by the days the filter covers, as a pivot by week or day already does: in the rows, subtotals, column totals, grand total, shares, files and emails. The line above the pivot, the email and the file's record name the months. An average or a distinct count, which cannot be shared, is blank there.
- A pivot by week compared with a monthly table takes only the days a date filter covers of the week the filter starts or ends inside.
