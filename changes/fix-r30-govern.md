### Added

- Saving a calculated column built from a restricted column now offers **Save and restrict**, which adds it hidden and left out of files like the column it reads. **Save anyway** is still there.
- Query history lists columns restricted or their restriction lifted, values typed over cells, and notes, each with who, when and which cell or column, but never what was typed. **Changes only** shows just those.
- **Clear history…** in Query history deletes your queries, from the session and from the file kept on your computer, after asking. Restrictions, typed values and notes stay.
- Query history lists a jump to a row far down a table, with how long it took.

### Changed

- When Gridline runs on your own computer, Query history is kept after the page closes: up to 90 days, for the account and user signed in, without rows, typed values, search text or the values of filters on hidden or restricted columns.
- The warning on a formula that reads a restricted column tells a formula that gives back the column's own values from one that shows only a rank, a band or a total.
- The Restrict dialog's tick box names the calculated columns built from the column that are taken out of scheduled exports with it.

### Fixed

- The status bar's summary of loaded cells, and the tooltip of a formula that totals a range, say how many typed values they include, or that a total worked out in Snowflake leaves them out.
- A pivot marked out of date after its worksheet switched to another saved view says which view it was built from and which one Update will use.
