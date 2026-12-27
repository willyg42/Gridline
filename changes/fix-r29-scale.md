### Added

- A pivot's **Cell limit** goes up to 25,000 cells, or 100,000 for a pivot of
  one or two values (it was 5,000). A pivot cut short offers a higher limit as
  a button in its banner.
- The Pivot panel says when a field looks nearly unique, such as an order
  number, before anything has been counted: on a very large table, when every
  loaded value is different. **Count … values** checks it in Snowflake, after
  asking.

### Changed

- Sorting a pivot or changing its ranking opens it at the top, on the first
  row in the same column, so the largest or smallest are what you see.
- Selecting all of a very large pivot adds it up in the background instead of holding
  up the page.
- A pivot cut short shows one count of cells in the footer: how many were read,
  of how many.
- Excel files and scheduled emails lay out pivots of up to 25,000 cells as shown
  (it was 5,000).

### Fixed

- Values under a pivot's half-visible last column were cut to "$3,93…" after
  an Update.
- **Update** in the banner applies the changes waiting in the Pivot panel,
  instead of building the old pivot again.
- The active cell of a pivot stays in view when an Update moves it, or a side
  panel opens or closes. A pivot of other fields opens at its top left.
- The status bar no longer cuts off Max on a pivot that was cut short.
- With a filter or search on, the message shown while a pivot updates says it
  reads the matching rows, not the whole table.
- **Column statistics** no longer stays in the footer of a pivot worksheet.
- Adding a date field to a pivot no longer moves the fields below it in the
  list.
- In the demo, a pivot by Order ID says how many orders there are in all.
