### Changed

- A new scheduled export is named for its sheet and how often it runs (*Worksheet 1 - Daily*), and the name follows the **Every** choice until you type your own, so several schedules of one table can be told apart.
- After **Schedule**, the saved schedule is marked in the list and the dialog says *Scheduled: <name>, next run …*, so the form starting afresh is not taken for nothing saved.
- The schedule option **Email only when there are rows** now reads **Don't send an email when the export has no rows** (same meaning).
- A scheduled view that has changed since it was scheduled now says what differs (*now shows Net sales*, *no longer shows Status*, *sort*, *filters*, *search*).
- A file's Provenance sheet names the restricted columns it leaves out (*Restricted columns left out: 2: Pay, Bonus*), and a scheduled email says *Left out: Pay, Bonus (restricted).* Names only, never their values.
- A pivot value shown as the same period last year says under **Show values as** which period it is compared with (the same month a year before, or 52 weeks back along days and weeks), not only in the cells' titles.
- The user guide says that WITHIN in a calculated column works over the whole table, whatever the sheet's search and filters.

### Fixed

- A schedule that a restricted column was taken out of no longer says the view on the sheet has changed since it was scheduled.
