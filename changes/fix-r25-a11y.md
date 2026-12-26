### Changed

- Connect to Snowflake: the row-count setting is under More options at the end of the form, opened by itself when a saved connection counts rows another way.
- A pivot's row label shows the rows behind it with Enter (or its context menu); its ↗ button is no longer a Tab stop of its own.
- Small buttons (a filter chip's ×, a header's filter button, a pivot label's buttons) take a click over at least 24 by 24 pixels, with the same look.

### Fixed

- A screen reader hears each event once: a sheet that loads says its rows once, a pivot says when it is ready once, and saving the email settings is said once, not again from the status bar or the toolbar.
- The "Save changes?" question reads its message with its title and opens on Save, without moving from Cancel first.
- Escape in the Pivot panel goes back to the Pivot button; F6 into the panel lands in its field search.
- The table picker starts in its search box each time it opens, also after Explore the demo data.
- Column pin buttons say whether they are on, and Cut, Copy, Paste, Paste special and Clear contents in the right-click menu say their keys.
