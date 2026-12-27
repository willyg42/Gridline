### Added

- Type a range of any length in the name box, such as `E40000000:E40001000`: it is selected from its first row and highlighted, and **Total selected rows** gives its exact figures.

### Changed

- A selection longer than the rows held in the browser says how many of its rows the figures cover ("Loaded rows only: 1,237 of the 1,988 selected"), and **Total selected rows** works out the exact ones in Snowflake.
- Copy, paste, fill, formats, notes and Delete no longer act on part of a selection without saying so: they load it first, or say which rows were copied or that nothing changed.
- A pivot's footer and Query history give its size in the same words, naming both the cells shown and those with rows, and Query history lists the usual 500-cell limit too.

### Fixed

- Shift+click after a long scroll selects from the cell first clicked. It used to start from the first row still loaded, with a wrong sum and no warning. The active cell no longer moves by itself while scrolling.
- Shift+Page Down and Shift+Down go on past row 250 after a jump back to row 1.
- The subtotals of a "Top 10 in each region" pivot are headed **total of rows shown**, and Details says so. An Excel file of it had each region's full total there; it now has the same figures as the screen.
- The message about updating a pivot no longer covers the Cancel button, and goes when the build ends.
- Pivot groups you closed stay closed after a reload, and "This worksheet has its own search and filters" shows straight after one.
- Counts of a hundred million and more fit inside the column statistics panel.
- Adding a calculated column keeps you on the row you were on.
