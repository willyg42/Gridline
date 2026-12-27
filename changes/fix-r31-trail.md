### Added

- **Changes only** in Query history also lists a column built from a restricted one that was saved with **Save anyway**; a scheduled export created, changed (**Use this view** and **Add this view** too) or deleted; and the history being cleared, with how many queries were deleted.
- The name box and Go To select whole columns: `C:C` or `C:E`.

### Changed

- A typed value or note in Query history comes with the sort and the filtered columns at the time, so its cell can be found after the rows are sorted another way.
- The question asked when restricting a column names the scheduled exports that still send it, not only how many there are.

### Fixed

- Restricting a table's only text column keeps it out of the search. The search still matched it, so typing a value showed which rows had it.
- A pivot without column fields reads *Refreshed* after it is built or refreshed. It said *Cached*, because one of its queries answered two of its parts. Figures that were read earlier still say so, with the time they were read.
- The warning under a formula on a restricted column no longer says the values stay hidden when some can come back as they are, as with `TEXT`, `FLOOR`, `ROUND`, `LEFT` or an `IF` that returns the column.
- A formula that totals another sheet's column says in its tooltip when values typed over that column are not included.
- Restricting a column no longer adds a *Search* step to undo, and undoing an earlier step no longer brings the column back into the search.
- A very small cost estimate reads *under 0.0001 credits*, not *at most ≈<0.0001 credits*.
