### Fixed

- A sheet with more than about 50 different totals or lookups over whole
  tables, such as a SUMIFS report of regions by month, never finished loading
  and went on querying Snowflake for as long as it was open. Each question is
  now asked once.
- When Snowflake could not answer a whole-column formula such as `=SUM(E:E)`,
  the cell showed the total of the loaded rows as if it were the whole one. It
  now shows an error that says why.
