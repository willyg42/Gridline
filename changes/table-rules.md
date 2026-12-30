### Added

- Restrict a column for everyone: right-click its header and choose Restrict for everyone. The column is then left out for every person and workbook, in the grid, pivots, filters, formulas, totals, files, scheduled emails and report sheets, until it is lifted. A notice on the table says which columns are restricted, and each change is listed with who made it.
- Hosted deployments name the data stewards who may set these rules (`GRIDLINE_STEWARDS`, with `GRIDLINE_RULES_TABLE`). They govern Gridline only, not Snowflake itself.

### Changed

- The message for a pivot that loses a restricted column no longer says it is restricted "in this workbook", as it may be restricted for everyone.
