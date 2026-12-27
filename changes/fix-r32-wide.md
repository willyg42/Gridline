### Added

- "Show the rest as Other" also works for a Top or Bottom number of rows inside another field, such as the Top 10 restaurants in each region. Each region then ends with its own Other row, and its subtotal is the region's whole total, on screen, in charts and in Excel files. Where Other cannot be used, the reason is shown beside the box.

### Fixed

- A pivot with thousands of rows and hundreds of columns (restaurants by day) no longer freezes the page for seconds each time it is updated, and scrolls smoothly in every direction. Only the columns near the view are drawn; the selection, copying, Go to, find and files still cover the whole pivot. Colour rules on a pivot of millions of cells are applied a few seconds after it is shown, without stopping the page.
- Sorting a pivot's kept rows by another value or by one column keeps its Other row, which was dropped before.
