### Added

- Restricting a column, and lifting the restriction, are steps for Ctrl+Z, in order with cell edits. Undoing or lifting a restriction gives pivots back the values, fields, sort and chart settings it took out, unless they were changed since. Schedules stay as they are: the message names those that still leave the column out and offers to put it back.
- The Restrict dialog names the pivots that use the column, by sheet, with what each will show, and the schedules that only filter, sort, search or match two tables by it.
- Scheduling a view or pivot, adding it to a schedule, or using it in place of the scheduled one asks before a restricted column, or one built from it, begins to be sent. It stays out unless you choose to send it.
- A pivot that shows Count of Rows because its value was restricted says so above the pivot, and so do the schedule, its email and the Provenance sheet, which also name a Top N, sort or built column that went.
- The heading of a calculated column built from a restricted column is marked "fx·R", with the restricted column in its tooltip and for screen readers.
- The query history records when a restricted column is left in a schedule.

### Fixed

- Restricting the column that matches a compared table no longer drops the other table's figures from a scheduled pivot.
- A schedule no longer says that its view or pivot has changed when only a restriction changed it.
- The pivot panel no longer offers a compared table's restricted columns, or lists its fields twice after Update.
- Files and emails name a restricted column left out of a compared table.
