# Finance and power-user features plan

A plan, not a description of what works today (that is
[current-state.md](current-state.md)). It turns research into an ordered set of
features for finance users (planning and analysis, accounting, controllership,
treasury) and spreadsheet power users working on tables too large for a desktop
spreadsheet. Status: **proposed**, 2026-12-20. When a step is accepted it moves
into [improvement-plan.md](improvement-plan.md); small gaps go in
[backlog.md](backlog.md).

## What the research says, and how far to trust it

The research drew on dozens of published sources across five angles: planning workflows,
accounting and audit controls, power-user habits, other tools in the category,
and finance data shapes. The full report names other products, so it is kept
outside this repository. What matters for the plan:

- **Trust beats breadth.** Spreadsheets stay in finance because the data is not
  trusted, not because planning software is missing. In a 2025 survey of 362
  planning and analysis practitioners, 96% used spreadsheets for planning, 61%
  named unreliable data as a challenge and 60% inaccessible data. A 2024 survey
  found 45% of the team's time goes on collecting and validating data against
  35% on insight, and the top planning problem was the lack of one trusted
  source (30%). Auditors test the same triad: where a number came from, the
  logic applied, and the parameters used (completeness and accuracy of
  information produced by the entity).
- **The desktop row limit fails silently.** A desktop spreadsheet holds 1,048,576
  rows and drops the rest of a larger file without saying so. Other tools in the
  category cap imports near the same figure, bill compute on every pivot
  interaction, or give no warning when a dataset is too large. Silent partial
  data and cost surprise are the documented complaints.
- **Power users test fidelity.** The functions finance people reach for most are
  conditional sums and counts, lookups, error handling, date and text
  functions, and pivots with drill-down. They will notice any difference in how
  blanks, text, dates, rounding and wildcards behave.
- **Finance data has shapes a plain sum gets wrong**: balances that cannot be
  added across time, ratios that must be computed after totals, fiscal calendars
  with 52/53-week years, ragged hierarchies, currency translation by rate type,
  and variances whose favourable direction depends on the account.
- **Planning engines are a different product.** Versioned budgets, driver
  models, allocations and consolidation are real needs, but the sources place
  them in planning platforms. This plan does not build them.

**Where the evidence is thin, stated plainly:** nothing found shows users asking
for as-of reads, spend caps or read-only-by-default; the value of those rests on
the reproducibility requirement and on competitor complaints, not on demand. There
was no usage data per function, no first-hand practitioner threads, and no
independent survey of which close tasks stay in spreadsheets. Several standards
bodies' primary texts could not be read. Most "user voice" is vendor-authored.
Each step below says whether it is backed by evidence or is inference.

## What already exists, and what does not

Already built and relevant: exact full-table counts and a Matching rows count,
a data freshness tile, as-of reads through time travel, a row comparison against
an earlier time, spend estimates with a daily alert and a cap, grouped filters,
pivots with drill-through, up to eight measures, Top N, collapsible row
hierarchies, date bucketing (year, quarter, month and so on), column statistics,
charts, conditional formatting, number, currency, percent and date formats,
typed overlays kept apart from source rows, exports in five file types with a
list of typed edits, and per-person execution so roles and policies apply.

Gaps, checked against the code on 2026-12-20:

- Calculated columns run in Snowflake but allowed only 19 functions when this was written (32 since v0.79.0): `ABS`, `AND`,
  `COALESCE`, `CONCAT`, `DAY`, `IF`, `LEFT`, `LEN`, `LOWER`, `MONTH`, `NOT`,
  `OR`, `RIGHT`, `ROUND`, `TRIM`, `UPPER`, `YEAR` and the constants. There are
  no conditional aggregates, lookups, date arithmetic, error handling or text
  formatting.
- Display formats offer fixed decimals only: no parentheses for negatives, no
  display in thousands or millions, no zero shown as a dash.
- No exported file or shared view carries a record of the query, filters,
  as-of time, row count and who ran it.
- No fiscal calendar, year-to-date, prior-period comparison or variance
  columns with favourable and unfavourable direction.
- Shortcuts missing that finance users rely on: F4 to cycle absolute
  references, Alt+= to sum, Ctrl+; for today, Ctrl+` to show formulas, Ctrl+1
  for number formats.
- No annotations or review status against rows; governed tables stay read-only
  by rule, so this needs its own controlled tables and an explicit workflow.

## Principles for this work

1. Nothing here may weaken the invariants in [AGENTS.md](../AGENTS.md): governed
   sources stay read-only, the browser sends structured definitions and never
   SQL, work is pushed into Snowflake, the browser stays bounded.
2. A feature either runs in Snowflake or is labelled as applying to the loaded
   rows only. It never silently differs.
3. Every function documents how it treats blanks, text, dates, case, wildcards
   and rounding, and where that differs from a desktop spreadsheet.
4. Rounded or scaled display values never feed another calculation.
5. Trust signals come before breadth of functions.

## Order of work

### Step 0: a finance-shaped sample, and conversations *(S, do first)*

- Add a deterministic finance sample to the demo provider (ledger lines with
  account, cost centre, entity, currency and date; a trial-balance snapshot; a
  fiscal calendar; a rate table; budget and prior-year columns) so every later
  step can be built and tested without touching a real account. The existing
  five-million-row table covers scale checks. *Inference: needed for testing.*
- Hold five short conversations with finance people (two planning and analysis
  leads, a controller, an accountant who closes the books, an auditor or
  internal-audit reviewer). Test the four needs where this product's bet is
  larger than the evidence: provenance on exports, completeness shown with every
  number, spend caps, and as-of reads. These cost nothing and could change the
  order below. *This is for the product owner; it cannot be done from the code.*

### Step 1: trust on every number *(M, evidence-backed)*

1. **Provenance on exports** *(built: v0.80.0 for direct exports, a Provenance sheet in Excel, file metadata in Parquet, a saved text note for the plain types; v0.90.0 a Record note for very large staged exports. Saved workbooks hold definitions only, never results, so they need no record of one. Still to do: rows written in the note of a direct plain-file export)*. Every export, and every saved workbook that holds
   results, carries a block: source object, search and filters in plain words,
   visible columns, sort, as-of time, row count (exact when known, otherwise
   marked), who ran it (the Snowflake user), the query id, the app version and
   the time it was made. Spreadsheet files get a second sheet named Provenance;
   the other file types get a small companion file. The block is built on the
   server from the same definition that ran the query. A truncated export says
   so in the file itself.
2. **Control totals** *(built, v0.81.0, inside the column statistics panel; the typed figure is kept only while the page is open)*. For any numeric column, a one-click tile gives the total
   over the whole filtered set (column statistics already compute it), the total
   over the whole table, and a field to type the figure the person expects
   from their source system, showing the difference. Nothing is stored beyond the
   worksheet.
3. **Frozen packs** *(built, v0.91.0: File › Pin every table to now; a workbook is frozen while every table has the same pin; reproducible only within Snowflake's history window)*. A "Pin everything to now" action sets every connected table
   in the workbook to the same as-of time and records it, so a month-end pack can
   be reproduced later exactly. Opening such a workbook states the time it
   reproduces and offers to read the current data instead.
4. **Check the checks.** Run the real-account checks for provenance, control
   totals and frozen packs through `scripts/live-check.mjs` and the smoke suite.

### Step 2: formulas the way finance writes them *(L, evidence-backed list, inferred mapping)*

1. **More row-level functions in calculated columns** *(built: v0.79.0 `IFERROR`, `IFS`, `ISBLANK`, `MOD`, `SIGN`, `FLOOR`, `CEILING`, `POWER`, `VALUE`, `QUARTER`, `EOMONTH`, `EDATE`, `CONTAINS`, `SUBSTITUTE`; v0.87.0 `SWITCH`, row-wise `MIN`/`MAX`, `DATE`, `WEEKDAY`, `DAYS`, `DATEDIF`, `FIND`, `TEXT`)*, each validated by the
   server allowlist and compiled to Snowflake: `IFERROR`, `IFS` and `SWITCH`,
   `MIN`, `MAX`, `MOD`, `SIGN`, `FLOOR`, `CEILING`, `POWER`, `VALUE`, `ISBLANK`,
   `DATE`, `EOMONTH`, `EDATE`, `QUARTER`, `WEEKDAY`, date differences, `FIND`,
   `SUBSTITUTE`, `CONTAINS`, and `TEXT` for a short list of formats.
2. **Conditional measures in pivots** *(built, v0.83.0: one condition per value, one column and operator, no list of values)*, the counterpart of conditional sums and
   counts: a measure may carry a condition ("sum of net sales where status is
   Open"), compiled to one aggregate expression in the same grouping query.
3. **Lookup columns** *(built, v0.86.0 as a LOOKUP function: one key, a correlated subquery, key uniqueness checked and cached for ten minutes)*. A calculated column may bring in a column from a second
   governed table by an exact match on named key columns, compiled as a bounded
   join. The server checks that the key is unique in the lookup table and says
   plainly when it is not, rather than multiplying rows.
4. **A function reference and semantics page** *(built, v0.88.0: `/functions.html`, linked from the assistant)*, linked from the formula
   assistant, giving each function's treatment of blanks, text versus numbers,
   dates, case, wildcards and rounding, and marking anything that applies to
   loaded rows only.
5. Not in this step: dynamic-array spills, Goal Seek, XNPV and XIRR, macros.

### Step 3: finance display and variance *(M, evidence-backed)*

1. **A number-format code engine** *(built, v0.78.0)*: sections for positive, negative, zero and
   text; parentheses for negatives; thousands and millions by display only;
   colour names; a dash for zero. It extends the current formats and is saved in
   the workbook. Values are never altered.
2. **Variance measures in pivots** *(built, v0.82.0 as "Show values as" choices; sign rules are per value, not per account class, and are worked out in the browser from the pivot results)*. A derived measure compares two measures or
   one measure across two periods: difference, percent difference, and a
   favourable or unfavourable label. Each field or account class carries a sign
   rule (revenue-like or expense-like) so the label is right; a threshold
   highlights the rows that need commentary. Calculated after aggregation from
   complete results, or in the same grouping query, never row by row.
3. **Keyboard parity** *(built: number-format shortcuts Ctrl+Shift+1/3/4/5 and, in v0.89.0, F4,
   Alt+=, Ctrl+; and Ctrl+`; Ctrl+1 is reserved by browsers)*: F4, Alt+=, Ctrl+;, Ctrl+`, Ctrl+1 and the number-format
   shortcuts, each added to the shortcut list and the keyboard smoke tests.

### Step 4: time and calendars *(L, partly inference)*

1. **Fiscal calendar setting** *(year start month built, v0.84.0, per pivot: fiscal year, quarter and period groupings; a calendar table for 4-4-5 and 52/53-week years not built)* per workbook: year start month, or a calendar
   table in Snowflake (for 4-4-5 and 52/53-week years). Date grouping gains
   fiscal year, quarter and period.
2. **Time calculations on a measure** *(built, v0.85.0, in the browser: year, quarter and prior-year by calendar or fiscal start; no calendar table yet, so a 53rd week is not disclosed)*: year to date, quarter to date, trailing
   twelve months, and the prior comparable period (through the calendar table, so
   a 53rd week is shown and disclosed rather than counted as growth).
3. **Per-measure time aggregation** *(built, v0.92.0: a sum at the last or first date, or averaged per date, and a ratio of two sums, all in the warehouse)* for balances: sum, last, first or average
   across time, so a balance is not added across months and a ratio is computed
   from summed numerator and denominator.
4. **Design only for now:** currency views (reported, and constant at a chosen
   rate), with a rate type per measure class. Translation adjustments belong to
   the accounting system, so the grid will display results rather than derive
   them.

### Step 5: hierarchies and annotations *(L, design first)*

1. **Parent-child and ragged hierarchies** defined once for a source (level
   columns or a parent column), rolled up in Snowflake with subtotals, and
   expandable in the pivot. Time-varying hierarchies are read through as-of
   reads where the source supports them.
2. **Annotations**: comments, flux explanations and review status stored in a
   separate controlled table, append-only, keyed by source, row key and period,
   with author, time, status and the id it supersedes. Writes are explicit,
   confirmed and limited to that table; the governed source is never touched. It
   needs a design note first (permissions, orphaned notes when a key changes,
   who may mark reviewed) and a real account to test on, and should wait for the
   conversations in Step 0.

### Step 6: the tool's own record *(M, inference)*

A per-workbook history of the definitions run (source, filters, as-of time,
time, run-by), without SQL text or secrets, that can be exported. Auditors will
treat the tool as part of the control environment, so its own change record
matters. Confirm the shape in conversation before building.

## Deliberately not built

Versioned budgets, driver models, allocations, eliminations and consolidation
(planning-engine work); writes to governed tables; a scheduler that runs while
the application is closed; dynamic-array spills; macros. Revisit after Steps 1
to 4 if conversations show a need that cannot be met by a controlled input table.

## How each step is verified

- A unit test per function and per format code, written against an independent
  calculation, and a check that the Snowflake query text the server produces
  matches the documented semantics.
- The finance sample in the demo provider for browser workflows, and the
  five-million-row table through `scripts/live-check.mjs` for scale, as-of and
  provenance checks.
- A smoke feature per user-visible step, including keyboard use.
- Documentation changes in the same pull request: [current-state.md](current-state.md),
  the user guide, the changelog and this plan's status.

## Decisions for the product owner

1. Is Step 0's finance sample enough to begin, or should the conversations
   happen first? (Recommended: build the sample while arranging them.)
2. Is read-only by default acceptable for the first finance release, with
   annotations in Step 5 as the only controlled input?
3. Should Step 1 provenance ship before any new function work? (Recommended:
   yes, because it is the best-supported need and the smallest.)
