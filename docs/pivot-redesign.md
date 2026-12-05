# Pivot redesign: one pivot, built the way spreadsheet users expect

Status: **phases 1 to 7 done** (2026-12-05); phase 8 is partly done. Written 2026-12-05 after a review
of the current Group and Pivot features against how a desktop spreadsheet
pivot behaves. Finding ids refer to [desktop-audit.md](desktop-audit.md).

## Decisions (2026-12-05)

Taken by the maintainer as "whatever feels most familiar":

- **Live update is the default**, with a Manual update switch and a cost guard for large sources.
- **Insert pivot creates a new worksheet** beside the data (phase 7).
- **Group disappears as a separate feature**; its saved groupings migrate into pivots (phase 2).

## Why

The pivot engine is sound: everything runs in Snowflake, totals cover the whole
filtered source, and drill-through opens the underlying rows. The *way a pivot
is built* is more different from a spreadsheet than it needs to be, and the
product's promise is familiarity.

What differs today (verified in the code):

| Today | Spreadsheet expectation |
| --- | --- |
| A pivot must have at least one row **and** one column field (`validatePivotSpec`, `draftProblem`, `isPivotActive`). | Rows plus values is the most common pivot. |
| **Group** and **Pivot** are two panels, two result grids and two saved states (`grouping`, `pivot`) for nearly the same job. | One pivot feature; "group by" is a pivot with no columns. |
| Build a draft in a panel, press **Apply**; the result replaces the detail grid until you click "Show detail rows". | The pivot updates as you tick and drag fields, and lives beside the data. |
| No page filters, no "show values as", no toggles for grand totals or subtotals, no sorting by row label (clicking a value's Total header already ranks rows), value settings are format and decimals only. | All of these. |
| Limits: 3 row fields, 2 column fields, 4 combined, 5 values, 500 leaf cells. | No such limits. |
| Row ranking is five permanent controls ("Row ranking and filter"). | Top N is an action on a field. |

## Goals

1. **One feature.** A single Pivot, with rows only, rows and columns, or
   columns only. Group goes away as a separate concept.
2. **Direct manipulation.** Tick or drag a field and see the result; no Apply
   step by default.
3. **The controls people already know:** Filters well, Values settings, "show
   values as", grand total and subtotal toggles, header sorting, Top N.
4. **Honest limits at warehouse scale.** Keep what protects the browser and the
   warehouse, say clearly when a result is truncated and what to do about it.
5. **Saved workbooks keep working.** Existing `grouping` and `pivot` state
   migrate; nothing a person built is lost.

Non-goals (for this plan): calculated fields inside a pivot, GETPIVOTDATA-style
cell formulas, slicers and timelines, multiple pivot caches, OLAP-style
hierarchies. They can follow once the base is right.

## Design

### Field list and auto-placement

A field list with a checkbox per column. Ticking a text or date field adds it to
**Rows**, a number field adds a **Sum** to **Values**, a date field uses the
chosen bucket (day to year, already built). Dragging to Rows, Columns, Values
and Filters stays, and the existing Row and Column buttons remain as the
keyboard path. This makes the first pivot a two-click action.

### Wells

Filters, Columns, Rows, Values. Columns may be empty. A pivot with no columns
renders as a hierarchical list with subtotals, which is what the Group grid is
today, so one renderer serves both.

### Live update with a guard

Changing a field re-runs the pivot after a short pause. Stale requests are
aborted (the Snowflake query is cancelled), results are cached per definition,
and the existing loading state and cancel stay. For large sources a cost guard
asks before running (see Limits); a "Manual update" switch in the panel turns
live update off, which is the current Apply behavior.

### The pivot lives beside the data

An "Insert pivot" action creates a **pivot worksheet** linked to the source
table's definition, like inserting a pivot on a new sheet. The data worksheet
stays as it was; there is no "Show detail rows" mode switch. Drill-through
still opens a detail worksheet. Linked charts attach to the pivot worksheet.

### Filters well

Pivot-level filters that narrow the pivot without changing the source worksheet
(distinct-value pickers already exist). They add to the worksheet's own
filters, never replace them.

### Value settings

Per value: name, function (count, sum, average, min, max, distinct count),
number format, decimals, and **Show values as**: normal, % of grand total, %
of row total, % of column total, difference from previous (later). The
percentages are computed in the browser from the leaf cells plus the row,
column and grand totals the server already returns, so they need no new query.

### Totals, subtotals, sorting, Top N

- Toggles for grand totals (rows and columns) and for subtotals per level.
  Both come from data already returned.
- Click a value header to sort rows by it; click the row heading to sort by
  label. This maps to the existing row rule with no limit.
- **Top N** becomes an action on a row field ("Top 10 by Sum of Net sales"),
  stored as the same row rule. The always-visible ranking block is removed.

### Limits, stated plainly

- Keep the leaf cell cap, but make it a visible setting with a cost estimate
  and, when hit, a banner that says what was cut and offers an export of the
  full pivot.
- Raise fields and values after measurement. The engine uses one GROUPING SETS
  query; combined fields beyond four increase its cost sharply. Measure on the
  dev account with 5 and 6 combined fields before raising the limit, and raise
  values from 5 to 8 (cheap).

## Phases

Each phase is a separate change that leaves the product working, with tests and
a smoke step, merged only on green CI.

1. **Allow rows-only (and columns-only) pivots. Done.** Rows only shows one value column and a grand total row (no duplicate Total block); columns only shows a single Total row. A row ranking is dropped when there are no row fields. Server, grid, charts and the Pivot panel all handle it; the old rule is covered by Go, JS and smoke tests. Server validation, the
   grouping-sets plan when there are no column fields (row totals equal leaf
   cells), `isPivotActive`, `draftProblem`, grid rendering, linked charts.
   Smallest step, immediately removes the "why must I add a column" friction.
2. **Fold Group into Pivot. Done.** The Group button, panel, grid and `grouping` state are removed; a saved `grouping` opens as a rows-only pivot (workbook version 3, covered by `workbook-model.test.js`), and outer pivot rows show client-side subtotals (count, sum, min, max; averages stay blank, and nothing is shown when the result was cut at 500). `/api/v1/aggregate` is still served and tested but the app no longer calls it; remove it with the next API cleanup. Original plan: Group button opens the Pivot panel with columns
   empty; migrate saved `grouping` into `pivot` on load (versioned workbook
   upgrade, covered by a persistence test); one renderer (keep the hierarchical
   one with collapsible levels and drill buttons); delete `grouping-panel`,
   `group-draft` duplicates and the `/api/v1/aggregate` grouping path once the
   pivot path covers it (keep `/aggregate` if the chart code still needs it).
3. **Field list with auto-placement and a Values well. Done** (except a custom value name, which needs the name carried through grid headers and charts, and dragging a field into Values). Ticking a number adds a Sum, anything else a row; each value has a settings dialog (summary, column, format, decimals). Original plan: Replaces the Row and
   Column button list; Values gets the settings dialog (name, function, format,
   decimals, show as).
4. **Show values as, totals and subtotal toggles, header sorting. Done** (percent of grand, row and column total; grand total row and column and subtotal switches; label sort on the row heading; charts still plot the plain values). Original plan: All
   client-side over data already returned; one phase because they share the
   rendering code.
5. **Live update. Done** (700 ms debounce, newer runs abort older ones, manual switch remembered per computer, large-source guard at 100 million rows by table size, no cost estimate in seconds yet; the freshness and spend stamps already follow each run). Original plan: Debounced apply, abort and cancel stale runs, a "Manual
   update" switch, the cost guard for large sources, and the freshness and
   spend stamps updated per run.
6. **Filters well. Done** (a Filters section with chips and a value picker, `pivotFilters` ANDed with worksheet filters, up to ten, kept in files and drill-through). Original plan: New `filters` on the pivot definition, validated by the
   same filter validator as the grid; picker reuses distinct values.
7. **Pivot worksheet. Done** (Pivot inserts a worksheet copying the source, filters, search and calculated columns, with no pivot; charts live there; "Show detail rows" became "Remove pivot"; no separate worksheet kind, so it does not follow later filter changes on the data worksheet). Original plan: A worksheet kind `pivot` linked to a source definition,
   "Insert pivot" action, linked charts move to it, remove "Show detail rows".
   The largest change; do it after the panel is settled.
8. **Top N action and limits. Partly done** (values 5 to 8, a 500 to 5,000 cell limit with a truncation message, a Top 10 button on the first row field; field limits, a cost estimate and a full-pivot export are not done). Original plan: Move ranking to a field action, add the visible
   leaf-cap setting and truncation banner with export, measure and raise field
   and value limits.

Phases 1 to 4 deliver most of the familiarity. Phases 5 to 7 change how the
feature feels to use and carry the most risk.

## Compatibility and migration

- Workbook version bump with an upgrade function: `grouping` becomes a pivot
  with `columns: []`, measures carried over; `pivot` gains `filters: []` and
  per-value `showAs: "normal"`. Older files open; newer files opened by an older
  build show a clear "made with a newer version" message rather than loading
  half a pivot.
- Saved workbooks, drill paths, linked charts and the SQL view must keep
  working at each phase. The SQL dialog already reports the pivot statement.
- Bucketed dates (`column@month`) are part of the pivot definition and carry
  over unchanged.

## Testing

- Go: validation of empty column or row lists, plan SQL for rows-only and
  columns-only pivots, bucketed fields, filters, row rules; fake-database
  execution tests for the grouping-sets reader.
- JS: draft rules, migration from old state, show-values-as arithmetic against
  known totals, sort and Top N mapping, live-update abort behavior.
- Smoke: build a rows-only pivot with two clicks, add a column, change a value
  to % of row, sort by a header, filter with the Filters well, drill through,
  reload and confirm the pivot is restored.
- **Usability check before phases 5 to 7:** watch five people who use a desktop
  spreadsheet build the same three pivots (sales by region; region by month;
  top 10 products) in this app, record where they hesitate, and adjust the
  panel before building the pivot worksheet.

## Risks and open questions

- **Live update cost.** Every field change is a warehouse query. Mitigation: the
  guard, caching, debounce, and manual mode; decide the default threshold (for
  example ask above an estimated 30 s or a source over 100 million rows).
- **Pivot worksheet scope.** It touches the worksheet model, persistence,
  charts and tabs. Confirm the direction before starting phase 7.
- **Removing Group** changes a feature people may already use. The migration
  keeps their saved groupings; the button label and location need a decision.
- **Distinct count** needs `COUNT(DISTINCT ...)` in the grouping-sets query,
  which can be expensive and cannot be derived from child totals; decide
  whether to include it in phase 3.
- Decisions needed from the maintainer: default to live update or manual;
  whether "Insert pivot" should create a new worksheet or stay a mode of the
  current one; whether to keep the Group name as a shortcut label.

## Relationship to the roadmap

It adds a pivot item to tier 2 of [desktop-roadmap.md](desktop-roadmap.md) and
builds on the date buckets and show-the-SQL work already done. The proposed
order is phases 1 to 4 first, then files and native dialogs, then phases 5 to 8.
