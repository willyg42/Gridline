### Added

- Scheduled report sheets can hold grouped summaries (`GROUPBY` and `PIVOTBY`, and `TAKE` of one), worked out over every row at each run, in the columns' custom sort orders. A cut summary has no total row.
- Scheduled report sheets can hold a total for each value, such as `=SUMIFS(..., A1:A6)` or `=COUNTIFS(..., C1#)`, spilled as on the sheet.
- Scheduled report sheets can hold `MATCH` and `XMATCH` over the sheet's own cells or a list.

### Fixed

- On a blank sheet, a total over a range of another list's cells, such as `=SUMIFS(..., A1:A6)`, shows its figures; it could show #VALUE! or $0.00.
