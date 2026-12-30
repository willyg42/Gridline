### Changed

- A weighted percentage, such as SUMPRODUCT of Net sales and Labor % over SUM of Net sales, shows as a percentage, not as money.
- The pencil and × for renaming and deleting a worksheet sit beside the open sheet's tab.
- A calculated column that tries AVERAGEIFS, COUNTIFS, SUMIFS, MAXIFS or MINIFS is told to use WITHIN, and the UNIQUE refusal says where Unique rows is and how to use it.

### Fixed

- Hiding a column no longer turns the formulas that read it into #REF!. The column takes a letter after the last one shown, and the formula's note names it. A restricted column is still #REF!.
- A reference to a sheet showing Unique rows no longer fails with "unknown sort column".
- Text typed on a blank sheet runs on over the empty cells to its right.
- The data picker no longer asks for a Snowflake table on demo data, and its Blank sheet button no longer breaks a sentence.
