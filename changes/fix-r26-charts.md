### Added

- A pivot cell's right-click menu has **Copy with headers**, which copies the picked cells with the pivot's heading row and their row labels.
- The resize line above the charts under a pivot works from the keyboard: Tab to it and press the Up and Down arrows, or Home and End for the smallest and largest height. A screen reader hears its height.

### Changed

- Copying pivot cells (Ctrl+C or Copy) now copies the numbers themselves, unformatted, as a sheet's cells copy, so a paste into another spreadsheet adds up instead of arriving as text such as "$4,439.3M".
- The charts under a pivot keep a readable height however long the pivot is (at least 240 px, or half the space in a short window), instead of shrinking to their titles under a long pivot.
- Data labels of a value shown in thousands, millions or billions read in the same units as the pivot's cells ($4,439.3M, not $4.4393B), with a decimal more only where neighbouring values would read alike.
- A new chart of months by region, or of Region then Month down the rows, starts as a line per region instead of dozens of grouped bars.
- The formula bar shows a pivot cell as the pivot shows it ($4,439.3M, or the row's label) instead of its raw number.

### Fixed

- A new pivot sheet starts with its first cell selected, instead of carrying over the block picked on another sheet and adding it up in the status bar; each pivot sheet keeps its own selection.
- Renaming a pivot sheet's tab renames the heading above the grid too, while the heading still has the name it was made with ("RESTAURANT_PERFORMANCE pivot").
