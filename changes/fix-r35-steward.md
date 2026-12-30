### Added

- A pivot compared with another table says which filters did not reach that table ("Restaurant is not in SALES_TARGETS, so its figures are for every restaurant"), above the pivot, in a file's record and in its email.
- A reviewer who pauses a schedule from the audit log can give a short reason. Its owner sees it on the schedule, and the log keeps it.

### Changed

- Resuming a schedule that a reviewer paused shows who paused it and why, and asks first. The audit log records that a reviewer's pause was ended.

### Fixed

- An email no longer says a pivot's total includes rows "the filter leaves out" when its filters did leave them out of the total. It names the Top N or value filter that did, and says Grand total when nothing was left out.
- An Excel file of a pivot with a Top N has its rows in the order on screen: the months under the Top 2 regions follow the calendar.
- A filter joined by OR to one on a field the compared table lacks no longer narrows the compared table by itself.
- An amount in an email rounds a half up, as on screen.
- An Excel file sorted by a value that comes after one marked F or U is sorted by that value, not by the one after it.
