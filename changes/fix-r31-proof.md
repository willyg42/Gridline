### Changed

- Restricting a column now reaches pivots that already use it. The pivot leaves
  the column out the next time it is read, keeps its other fields and values,
  and says so. A pivot waiting for Update says the restriction is why.
- **Take it out of … too**, when you restrict a column, now covers scheduled
  pivots as well as views.
- Scheduled exports says on each schedule which restricted columns it still
  uses, and the form warns when a view or pivot is filtered or sorted by one.
- A new schedule of a sheet still called Worksheet 1 or the like is named after
  the saved view on screen.

### Fixed

- A formula on another sheet that read a pivot's values no longer keeps showing a column's figures once the column is restricted.
- A file, its Provenance sheet and a scheduled email no longer say a restricted
  column was left out when the file uses it: as a pivot's field or value, from
  a compared table, in a copy or a formula, or to filter or sort. They say *Uses
  restricted columns* and how, sheet by sheet in a pack, for schedules made
  before a column was restricted too.
- A filter on a restricted column no longer shows its value in an email,
  Provenance, a file's record or the history of a deleted schedule.
- Provenance no longer prints a formula built from a restricted column after
  the column was taken out of a schedule, and lists only the calculated
  columns that the file has or reads.
- Restricting a column no longer takes columns built from another restricted
  column out of schedules.
- **Add this view** keeps the sheet's restricted columns on record, so a pack
  names what that sheet left out.
- A pivot no longer says the search or filters changed when a column was
  restricted.
- A view saved before a column was restricted shows as the view on screen again.
