### Added

- **Email…** in the bar above a pivot, *Email this pivot…* in its right-click menu and *Email this chart and its pivot…* on a chart open the schedule form for that pivot.
- The connection form and the table picker say what a schema is.

### Changed

- **Chart** draws the cells selected on a table's worksheet when all of its rows are loaded. When they are not, it makes a pivot with the selected columns already placed, and says why.
- The status bar counts a pivot's values plainly (*18 values*); how many have rows is in its tooltip. The bar above a pivot explains its letters as *F = better, U = worse*.
- A formula waiting for Snowflake shows *Loading…* rather than an error.
- **Send a test to** starts with the first address in **Email to**.
- A date filter asks for a date rather than offering a list of values, and one search or filter that keeps no rows is no longer described as several.

### Fixed

- A number column partly past the window's right edge no longer shows ##### when the column is wide enough.
- The Snowflake connection form keeps **Close** and **Connect** in view while its fields scroll, and says itself which box is still empty.
- The formula bar no longer keeps its formula colour when a pivot cell is selected.
- Selecting a cell no longer cuts a number that just fits its column.
- A chart's note, such as what the * after a part month means, is no longer cut off, and is in the picture copied or saved.
