# Pivot usability test script

A 30-minute session with one person at a time, five people in all. Pick people
who use spreadsheets every week but have not seen this app. Use the demo
dataset so nothing depends on a Snowflake account.

## Setup

- Start the app with demo data and open the demo table, so the Worksheet 1 grid is showing.
- Screen-record if the person agrees; otherwise one person asks, another writes.
- Say: "We are testing the app, not you. Think aloud. I will not help unless you are stuck for a minute."
- Do not name features. Give the task, then watch.

## Tasks

For each task note: did they finish, how long, where they hesitated, what they
said, and what they clicked first.

1. **Total by group.** "Show total net sales for each region."
   Watching for: do they find Pivot, understand that a new worksheet appears, tick a field, find the sum.
2. **Add a breakdown.** "Now split that by status, across the top."
   Watching for: Column versus Row, dragging versus buttons.
3. **Change how values look.** "Show each region's sales as a share of the grand total, with no decimals."
   Watching for: the value settings button, Show values as.
4. **Narrow it.** "Only Central and West, and only sales over 100."
   Watching for: the Filters section; whether they expect to filter the data sheet instead.
5. **Rank.** "Which ten restaurants sold the most?"
   Watching for: the Top 10 button, or the collapsed ranking section.
6. **See the rows behind a number.** "What orders make up Central's total?"
   Watching for: double-click, the arrow on the row label.
7. **Make a chart.** "Chart this for a slide."
8. **Come back later.** "Save your work, close it, and open it again."
   Watching for: Save and Open, expecting it to just persist.
9. **Undo the pivot.** "Go back to just the data." (Watching for Remove pivot, or simply switching worksheets.)

## Questions after

- What did you expect to happen when you clicked Pivot? Was the new worksheet a surprise?
- Did the pivot update by itself the way you wanted? Did anything run when you did not expect it?
- Which step felt slowest or most unfamiliar?
- What did you reach for that was not there?

## Decide from the results

Count the tasks that at least three of five finished unaided. Fix anything
that fewer than three managed before adding features. Specific things to
settle:

- Whether inserting a new worksheet on Pivot should be explained (toast or label) or changed.
- Whether automatic updates should stay on by default.
- Whether Top 10 needs to be settable per field, or the collapsed ranking section is enough.
- Whether the cell limit and truncation message are noticed and understood.
