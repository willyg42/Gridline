### Changed

- A pivot cut off at its cell limit now shows the cells it did not read as "…" on a hatched grey background, with the tip "Not read: past the cell limit", so they no longer look like cells with no rows (—). The bar and the footer say how many cells there are in all when that is known: "only the first 500 of 80,604 cells were read".
- "+ Add value" in the Pivot panel opens a list of the fields to add (the suggested one first, then every number field, then Count of rows) instead of adding one unasked.
- A second value with the same name is numbered "Sum of Net sales (2)" rather than "Sum of Net sales2".
- A number field added to the pivot's Rows stays there, and a message offers "Use as a value instead".
- Query history names a pivot's Top N, Other and raised cell limit, so two runs of the same fields can be told apart ("Pivot by Restaurant across Business date · 1 value · Top 10 · with Other").
- When rows tie with the last one a Top N keeps, the pivot bar says so: "3 more rows tie with the 10th, left out by label order".
- With Equals, Contains and other typed conditions, the Filter panel reads the column's list of values only once you click, press Down or type in the value box; "Is one of" still lists them at once.
- Once the status bar shows a column's total over every row, its button reads "Column statistics" instead of offering "Total all rows" again.

### Fixed

- A Top 10 of a field with thousands of items across column fields (Restaurant by month) is no longer cut short at the cell limit: it reads the cells of the rows it keeps, so it no longer says "cell limit reached" when it has only about 130 cells, and "Show the rest as Other" now adds its Other row.
