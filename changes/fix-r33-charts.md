### Added

- Chart works on a blank sheet. It draws the selected cells, or the filled block around the selected cell: text in the first row names the series, text or dates in the first column are the categories, and each column of numbers is a series. Formulas are drawn as the value they show, and the chart follows its cells as they change. **Cells** in its settings points it at another range. When the cells have no numbers, a message says why.

### Changed

- Choosing Chart on a table's worksheet with several cells selected says why the chart draws a pivot of the whole table rather than the rows loaded.

### Fixed

- Choosing Chart before there is a pivot now adds the chart by itself as soon as the pivot has figures. The Pivot panel says so until then, with a button to give it up.
- Choosing Chart on a worksheet whose pivot already has a chart goes to that chart instead of adding a second one like it. A second chart added on the pivot's own sheet says that it is like the first.
- Restricting a column that a pivot groups by also removes its values from the colors that pivot's charts remember, so the workbook file no longer keeps those names. Colors chosen for them by hand go too.
