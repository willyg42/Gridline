### Added

- A weighted sum over whole columns of a large table works: SUMPRODUCT(E:E, F:F) and SUM(E:E*F:F), also on another worksheet and with SUMPRODUCT conditions such as (C:C="West"). Snowflake multiplies the columns row by row and returns the total.

### Fixed

- Other arithmetic on whole columns or ranges, such as SUM(E:E-F:F), no longer keeps you in the formula bar with "Invalid or unsupported formula": the cell shows #VALUE! with what to use instead.
- A ratio worked out inside LET is shown as a percentage, not as money.
- SUMIF and AVERAGEIF show money when the column they add up is money.
- While you click cells on another worksheet, the list of functions no longer stays open over them.
- A value typed over a column no longer pushes Count, Sum and Average out of the status bar.
- A long count in the status bar, such as a pivot cut at its cell limit, takes two lines instead of squeezing the worksheet tabs.
- A pivot cut at its cell limit says how many of the rows listed have values read.
