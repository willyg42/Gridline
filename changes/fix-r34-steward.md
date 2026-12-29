### Added

- The audit log says how a run, an export or a schedule change uses a restricted column: that its own values are in the file, or which calculated column is built from it, by the name people see. It also says when the person was asked and chose to send it, and when a column was left in a schedule as it was restricted. **Uses restricted columns** lists only those events.
- The audit log can be saved as a CSV file: the events that match the filters, the newest 10,000. Taking it is itself in the log.
- An email refused because an address is outside the allowed domains is in the audit log.
- A reviewer of the audit log can pause somebody else's schedule from the log. The log records it, the owner's list says who paused it, and only the owner can resume it.

### Changed

- The audit log says whether a run was due or started with Run now, and what a changed schedule went from and to: its name, time, recipients, table, format, columns and filtered columns, never a value.
- A total of a whole column on another sheet says how many typed values it reads.
- The Restrict dialog also names the formulas that read a column built from the one you restrict, as they keep their figures, and those cells say so.

### Fixed

- An email of a pivot cut by a Top N, a value filter or the row limit no longer calls the lowest row shown the lowest of all: it says *Lowest Region of the 7 shown*. The description of a chart for screen readers does the same, and never names Other as the lowest.
- A file's record no longer has a line about partial periods when the pivot has no date field.
- The form for a CSV of a pivot with an Other row says that the file does not have that row.
- On a hosted server, a file's record names the person who ran it and the version, the Email… box no longer offers to be left empty, and deleting a schedule no longer speaks of files left in a folder.
- A schedule's suggested name leaves out a field that does not fit instead of cutting its name in half.
