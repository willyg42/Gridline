### Added

- The Snowflake connection form says that queries on your own account use Snowflake credits, and how Gridline asks before very large reads, estimates what was used and can warn or stop at a daily number you set.
- A scheduled email whose figures are marked F or U explains the letters in its text.
- Each scheduled export's row says whether its file has a chart.

### Changed

- The schedule form lists what will be sent in a few short lines, starting with whether a chart is included; the rest is under **More about this file**. The **Schedule** button and the last message stay in view however many schedules there are, and only one part of the dialog scrolls.
- **User name** and **Password** in Email settings are marked optional, with when they are needed and what to do for an account that also asks for a code when you sign in.
- A scheduled pivot that has changed since it was scheduled now says what changed, such as *its chart was removed* or *its filters*.
- A schedule's last run reads *File saved, 6 rows*. The ID of the query it read is under **Runs** and in the line's tooltip.
- The place passwords are kept is called *this computer's password store* everywhere, and Help explains it.
- **Counting all rows** in the connection form is now **Show how many rows a table has**, and its choices say what they do. The usual choice counts each time a table opens; it used to read *When you ask*, which was not so.

### Fixed

- An email that could not be sent, as a test or from a schedule, says which server and port were tried, what went wrong and what to check, instead of only that the server could not be reached.
- An email the server had accepted is no longer reported as not sent when the server then closes the connection badly.
