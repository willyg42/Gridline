### Fixed

- A pivot with thousands of rows and hundreds of columns (restaurants by day) no longer freezes the page for seconds each time it is updated, and scrolls smoothly in every direction. Only the columns near the view are drawn; the selection, copying, Go to, find and files still cover the whole pivot. Colour rules on a pivot of millions of cells are applied a few seconds after it is shown, without stopping the page.
