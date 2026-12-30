### Changed

- A count, sum or average by a condition, on a sheet that reads a table whose pivot hides small groups, now reads *hidden*, as the scheduled email does, and so does anything worked out from it. Such a sheet can be scheduled.

### Fixed

- A column restricted for everyone no longer leaves made-up values in calculated columns built from it: those columns are left out too, and the notice over the table names them. A formula that reads one shows #REF!.
- Lifting that restriction puts the column, and the ones built from it, back where they were.
- A pivot can use a calculated column added after the pivot was made.
- Hiding small groups now reaches report sheets already scheduled, even if it had been turned on and off before in the same visit.
- Typing a whole list by its first cell (such as `A5#`) now says why it is not supported.
