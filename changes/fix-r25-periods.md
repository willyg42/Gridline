### Added

- A pivot change worked out from a partial period (a month's % difference from a first month with 4 of 31 days) ends in an asterisk, and the pivot banner says what the asterisk means and offers **Leave out partial periods** with one click.
- A new bar chart starts with data labels on when it has up to 12 bars, or bars within 5% of each other, so bars of nearly the same height can be told apart; labels of close values take up to four decimals ($6.1383T, $6.1382T).
- When a chart plots percentages beside amounts (Sum of Net sales and its % of grand total), a new chart puts the percentages on a secondary axis, and a note under that box says why when it is unticked.

### Changed

- Pivot value settings for a balance read **Across dates** with *Sum all dates*, *Latest date only*, *Earliest date only* and *Average per date*.
- A bar chart names every bar when the bars are wide enough, wrapping a two-word name onto a second line, instead of every other bar.

### Fixed

- On a short chart card the plot no longer runs up under the legend, and the chart area can no longer be dragged shorter than a card, which cut the card's foot off.
- Side-by-side bars no longer draw data labels that run into each other.
- An Excel file of a pivot whose Top N runs in Snowflake names its Other row with how many items it holds, *Other (9,290 items)*, as the pivot does.
