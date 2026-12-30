### Added

- A date column's filter lists its years and months to tick, latest first, with their rows. Months in a row become one Between condition; months apart become several, any of which will do, so pivots, schedules and files follow them. The other conditions are still there.

### Changed

- **Chart** with columns selected charts them, over the rows the sheet shows, even when a pivot was already made from the sheet. The message offers to go to that pivot. The chart needs no further **Update**; before a very large read Gridline still asks.
- **Compare with the previous month** (or week, quarter or year) leaves out the Total column that added the two periods up, on screen and in files and emails. **Grand total column** under Layout brings it back. Pivots already saved keep theirs.
- The bar above a pivot says its sort as one phrase, such as *sorted by Net sales in Sep 2026, largest first*, and what F and U mean is said above the marks and under **Details**.
- New schedules of a pivot get plainer names, such as *Net sales by region, monthly - Weekly*, which their files, email subjects and Excel sheets use. An Excel sheet name that is too long ends at a whole word. Schedules already saved keep their names.
- The schedule window says once that schedules run only while Gridline is running, starts on Week, and keeps the details of a run under **What a run needs**.
- A new bar chart of a pivot has its bars in the pivot's order.
- Emails write dates as the app does, *Dec 29, 2026*, and F and U are *better* and *worse* everywhere.

### Fixed

- A schedule no longer says its pivot has changed after a reload when nothing was changed, for schedules already saved too. When something did change, it is named instead of *Other settings*.
- The buttons of the schedule window stay where they are when a message appears.
- Messages in the schedule window no longer say *below* for something above them.
- The chart of a pivot filtered to a period names it in its title, on screen, in Excel files and in emails.
- Under an empty table, the message says to remove the filter or the search, not *it*.
- What F and U mean is shown under the first change heading of a pivot with periods across its columns, where it was missing.
