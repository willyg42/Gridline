### Added

- A value's ⋯ menu in the Pivot panel offers **Add % change from the previous month** (or week, quarter, year or column, as the pivot is laid out) in one step.
- A pivot by month whose date filter finds no data also offers the latest two whole months (*Use Aug and Sep 2026, the latest two whole months*), first when the pivot compares each month with the one before. A filter such as Last 4 months that reaches past the end of the data offers the latest whole months beside the pivot.
- When a change from the previous column or row is blank throughout, the pivot's info bar says why and how to fix it, with a button where one filter change is enough.
- A scheduled pivot's email says where the data ends, and opens with it when a whole month (or other period) is missing before the run: *NOTE: the data ends Oct 27, 2026, 61 days before this run*.

### Changed

- The Pivot panel fits more on screen: a shorter field list, one line for a date field, and **Compare with another table** folded until it is used, so Values and Filters show without scrolling at common window sizes.
- A pivot value on Automatic leaves the cents off when all its amounts are a million or more. The formula bar, copied cells and exported files keep them, and a format or decimals you chose are not changed.
- Filter buttons show a funnel, and the default-alignment button no longer looks like undo.
- The schedule form's note that every run covers the same dates stands out as a warning.
- Clearer words: the sample email message, the delete-worksheet question, *Snowflake query ID* in the email, and *Ready to open the demo data* on the demo.

### Fixed

- Clicking the empty ruled area beside the last column or below the last row and then typing, pasting or deleting no longer changes the cell selected before. A message offers a calculated column or a blank sheet instead.
- *At* and its time zone stay on one line in the schedule form.
- After the last schedule is deleted, the form is again *Schedule this pivot* with a suggested name.
- The search boxes in the table picker and the Pivot panel show one focus outline, not two.
