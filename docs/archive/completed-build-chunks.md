# Completed build chunks

The record of finished work that used to sit at the top of `PLANS.md`, moved
here in December 2026. It is history and is not kept up to date: what works now
is in [current-state.md](../current-state.md), changes since v0.1.0 are in
[CHANGELOG.md](../../CHANGELOG.md), and anything these chunks left open moved to
[backlog.md](../backlog.md).

## Completed build chunk — Pivot limits and Top N

Completed December 5, 2026 (phase 8 of [pivot-redesign.md](pivot-redesign.md)).

- [x] Up to eight values; a visible cell limit (500 to 5,000) with matching total bounds and a truncation message in the banner.
- [x] Top 10 action on the first row field; the full ranking controls kept in a collapsed section.

## Completed build chunk — Pivot worksheets

Completed December 5, 2026 (phase 7 of [pivot-redesign.md](pivot-redesign.md)).

- [x] Pivot inserts a new worksheet (copy of the source definition, no pivot) and opens the panel there; the data worksheet is untouched.
- [x] Charts live on the pivot worksheet; "Show detail rows" became "Remove pivot".

## Completed build chunk — Pivot filters

Completed December 5, 2026 (phase 6 of [pivot-redesign.md](pivot-redesign.md)).

- [x] `pivotFilters` on the pivot request, validated by the same filter validator, at most ten, ANDed with worksheet filters.
- [x] Filters section in the panel with chips, a value picker backed by distinct values, live update, workbook file support and drill-through.

## Completed build chunk — Live pivot updates

Completed December 5, 2026 (phase 5 of [pivot-redesign.md](pivot-redesign.md)).

- [x] Debounced apply on every draft change, with the panel kept open and stale runs aborted.
- [x] "Update automatically" switch, remembered per computer; large sources (100 million rows or more) start manual.

## Completed build chunk — Workbook files

Completed December 5, 2026.

- [x] Versioned `.gridline` file: the serialized workbook in a labelled envelope, with no results or credentials.
- [x] Save and Open buttons, drag-and-drop open (now items in the File menu, with New workbook and Save as; see `docs/improvement-plan.md` step 8), a confirmation before replacing, and the previous workbook kept under a second storage key.
- [x] Native dialogs through a `DesktopFiles` binding (atomic write, 20 MB read cap), browser download and file picker otherwise.
- [x] Desktop window: a Recent menu (last ten files, stored as paths only in the user's config folder; missing files drop off), Save writes straight to the bound file, autosave about two seconds after each change, and Show in folder. The window is bound to a file by a save or a confirmed open; the page never supplies a path to write, and an opened file is bound only after the person agrees to replace the workbook.
- [x] A desktop self-check (`GRIDLINE_DESKTOP_SELF_TEST=1`) runs in CI on Windows: the real window opens the demo table and answers on the file bridge.

## Completed build chunk — Pivot show values as, totals and label sort

Completed December 5, 2026 (phase 4 of [pivot-redesign.md](pivot-redesign.md)).

- [x] Show each value as normal, % of grand total, % of row total or % of column total.
- [x] Switches for the grand total row, grand total column and subtotals, saved with the pivot.
- [x] Sort rows by label from the row heading (client-side over the returned rows).

## Completed build chunk — Pivot field list and value settings

Completed December 5, 2026 (phase 3 of [pivot-redesign.md](pivot-redesign.md)).

- [x] Checkbox per field: a number adds a Sum, anything else a row; unticking removes it everywhere.
- [x] Value settings dialog (summary, column, format, decimals) replaces the inline controls.

## Completed build chunk — Group folded into Pivot

Completed December 5, 2026 (phase 2 of [pivot-redesign.md](pivot-redesign.md)).

- [x] Remove the Group button, panel, grid and saved `grouping` state; share helpers through `field-keys.js`.
- [x] Migrate saved groupings to rows-only pivots when a workbook loads (workbook version 3).
- [x] Show subtotals on outer pivot rows when the result is complete.
- [x] Keep the exported pivot CSV free of expand and drill arrows.

## Completed build chunk — Pivot-linked chart objects

Completed November 2, 2026. This chunk turned bounded pivot results into movable worksheet presentations without downloading source rows.

- [x] Create bar, line, and KPI chart objects from the active pivot.
- [x] Let users select the pivot measure and configure a title, legend, and data labels.
- [x] Persist chart definitions and worksheet placement while keeping aggregate results transient.
- [x] Support pointer drag, resize, edit, and delete interactions.
- [x] Refresh charts automatically when their linked pivot, filters, source, or ranking rules refresh.
- [x] Drill from a chart mark to the governed detail-row workflow.
- [x] Bound rendered categories and series independently from the already bounded pivot response.
- [x] Add model, persistence, rendering, and browser workflow coverage and update current-state documentation.

Exit criteria:

- A user can create a chart from a pivot, resize its width, reload the browser, and recover the same chart definition and width.
- Bar and line marks use the pivot row path as categories, pivot columns as series, and one selected pivot measure.
- KPI charts show the selected full-source pivot total.
- Pivot or worksheet refresh updates every linked chart without storing query results in the workbook.
- Clicking a chart mark can open the same bounded detail workflow as a pivot cell.
- A chart renders at most 30 categories and 12 series and clearly reports visual truncation.

## Completed build chunk — Pivot ranking, filtering, and formatting

Completed November 2, 2026. This chunk added governed row-total ranking, filtering, and presentation controls to pivot tables.

- [x] Add persisted row sorting by a selected pivot measure.
- [x] Add server-side Top/Bottom N ranking and numeric value filters over row totals.
- [x] Keep leaf cells and row totals bounded to eligible row members while preserving independently computed source totals.
- [x] Add number, currency, percentage, and decimal formatting per pivot measure.
- [x] Show active pivot rules in the panel and result banner with clear loading, empty, and truncation states.
- [x] Validate the structured pivot rule on the server and keep all SQL identifiers, directions, operators, and limits allowlisted.
- [x] Add SQL-plan, endpoint, model, persistence, rendering, and browser workflow coverage.

Exit criteria:

- Users can sort pivot rows by any configured measure and request All, Top 5/10/25, or Bottom 5/10/25 rows.
- Users can apply one numeric threshold to the same row-total measure before ranking.
- Snowflake excludes ineligible leaf rows before the bounded result reaches the browser.
- Measure display formatting affects leaf cells and totals without changing aggregate values.
- Worksheet reload restores the pivot rule and measure formats.
- The pivot banner distinguishes ranked visible rows from full-source totals.

## Completed build chunk — Guided formula authoring

Completed November 2, 2026. This chunk made bounded cell formulas and full-dataset calculated columns discoverable and safer to author.

- [x] Add mode-aware formula and structured-column autocomplete to the cell formula bar and calculated-column editor.
- [x] Add keyboard navigation, insertion, function signatures, concise descriptions, and examples.
- [x] Validate drafts before execution and identify unsupported functions, unknown columns, and incomplete syntax at the relevant character.
- [x] Add commonly needed logical and text functions with matching browser and Snowflake semantics.
- [x] Clearly label loaded-cell formulas versus full-dataset Snowflake calculated columns.
- [x] Add focused catalog, suggestion, diagnostic, evaluator, SQL compiler, keyboard, and browser workflow coverage.
- [x] Document the emergency compute-pool shutdown command for cost control.

Exit criteria:

- Typing `=` offers relevant functions; typing `[` in a calculated column offers searchable source and calculated columns.
- Arrow keys move through suggestions, Tab or Enter inserts one, and Escape dismisses the assistant.
- Function help updates while a formula is authored and the editor reports actionable errors before save or commit.
- Added functions produce consistent results in bounded cell formulas and Snowflake-executed calculated columns where both modes support them.
- The UI never implies that a loaded-cell formula evaluates over the full source dataset.
- The documented shutdown command stops service compute without deleting the service configuration.

## Completed build chunk — Cell and range formatting

Completed November 2, 2026. This chunk added bounded, non-destructive display formatting to sparse worksheet overlays.

- Add a compact formatting bar for automatic, number, currency, percentage, date, and plain-text display formats.
- Add increase/decrease decimal controls plus left, center, right, and default alignment.
- Apply or clear formatting across complete selected ranges with mixed-format state shown in the toolbar.
- Persist sparse formatting overlays with each connected table without changing source values, query predicates, sorting, filtering, or Snowflake SQL.
- Include each formatting command as one bounded action in unified undo/redo history.
- Preserve the existing 10,000-cell action limit and keyless query-definition scoping used by value and formula overlays.
- Add focused model, formatting, history, persistence, and browser workflow coverage.

Exit criteria:

- Users can format a selected range and immediately see number, decimal, date, and alignment changes.
- The formatting bar accurately represents a single format, a mixed range, and source defaults.
- Clear formatting restores source-column display behavior without changing values.
- Formatting survives worksheet switching and browser reload and is reversible as one undo/redo action.
- Sorting, filtering, refresh, and paging cannot move a format onto a different source row.
- No formatting action fetches additional source rows or changes warehouse execution.

## Completed build chunk — Fill handle and smart range fill

Completed November 2, 2026. This chunk completed the first bounded fill workflow for sparse worksheet overlays.

- Add a visible fill handle to cell-range selections and allow pointer dragging in all four directions within the loaded bounded window.
- Copy formulas with relative-reference translation while preserving absolute references.
- Extend basic numeric and ISO-date series when the source edge contains at least two compatible values; otherwise repeat the source pattern.
- Support Fill Down with Ctrl/Cmd+D and Fill Right with Ctrl/Cmd+R.
- Validate the complete fill before changing the worksheet, retain the 10,000-cell action limit, and include each fill as one undoable action.
- Persist only the resulting sparse overlays; never generate an unbounded column or fetch rows solely to satisfy a fill.
- Add focused unit and browser coverage for fill geometry, series inference, formulas, shortcuts, pointer interaction, undo, and persistence.

Exit criteria:

- A user can drag the fill handle from a cell or range and see the intended target before releasing it.
- Numeric and date series extend predictably, formulas translate correctly, and ordinary values repeat.
- Fill Down and Fill Right produce the same bounded, atomic result as pointer fill.
- Undo and redo treat the fill as one action, and the result survives browser reload.
- A fill cannot cross outside the currently loaded worksheet window or exceed 10,000 changed cells.

## Completed build chunk — Paste and range editing

Completed November 2, 2026. This chunk added bounded spreadsheet-style range editing without changing governed Snowflake source data.

- Paste rectangular tabular data into the selected range with an explicit preview for multi-cell changes.
- Copy, cut, clear, and duplicate complete ranges using familiar shortcuts.
- Adjust relative formula references when formulas are pasted to a new location while preserving absolute references.
- Validate the entire operation before applying it; invalid or oversized operations must not partially change the worksheet.
- Replace formula-only history with one bounded action history for sparse value and formula overlays.
- Persist bounded overlays with the worksheet while keeping Snowflake source data read-only.
- Add focused unit and browser coverage for paste parsing, formula translation, range changes, undo, redo, and persistence.

Exit criteria:

- A user can copy a rectangular range from another spreadsheet, preview it, paste it, and undo or redo the operation.
- Cut, clear, and duplicate operate on the full selected range without modifying the governed source.
- Relative and absolute references behave predictably when formulas move.
- Paste validation is atomic and bounded.
- Sparse overlays survive worksheet switching and browser reload without storing source result pages.

## Completed build chunk — Query reliability and testability

Completed November 2, 2026. This chunk hardened the existing large-data query workflow before additional spreadsheet features are added.

- Extract testable Snowflake query plans from database execution for page and aggregate requests.
- Give every query-session page request a server-owned cancellation scope and propagate cancellation to Snowflake.
- Replace silent active-session eviction with explicit capacity backpressure and lifecycle tests.
- Produce pivot leaf values and totals with one Snowflake grouping-sets query.
- Add database-contract tests for generated SQL, bound values, result mapping, cancellation, and session capacity.
- Isolate and test the browser query-session client, including expired-session retry and abort behavior.

Exit criteria:

- Cancelling or closing a session cancels its in-flight page requests.
- Session pressure returns an actionable capacity response without terminating another worksheet.
- A pivot performs one bounded warehouse query and retains accurate leaf and total results.
- The Snowflake page and aggregate execution paths have contract coverage without requiring a live production table.
- The standard test suite, static checks, and isolated browser grouping and pivot workflows pass.

## Completed milestones

### Hosted deployment foundation

- [x] Package a non-root Linux AMD64 container.
- [x] Use Snowflake's mounted rotating OAuth token at runtime without shipping a private key.
- [x] Separate deployment, service-runtime, and endpoint-access roles.
- [x] Deploy and verify source discovery, column discovery, paging, and service readiness.
- [x] Provide bootstrap, deployment, status, cost-control, and operator documentation.

### Bounded large-table browsing

- [x] Freeze structured query definitions behind opaque expiring sessions.
- [x] Return at most the page size plus one look-ahead row.
- [x] Support keyless offset paging and optional verified composite seek keys.
- [x] Exclude hidden columns from projection unless execution metadata requires them.
- [x] Add isolated page caches, prefetch, request cancellation, row and column virtualization, and deep bounded navigation.

### Spreadsheet analysis foundation

- [x] Add range selection, keyboard navigation, copy, summaries, worksheets, and column management.
- [x] Add sparse cell formulas and structured Snowflake-executed calculated columns.
- [x] Add grouped filters, sorting, grouping, pivots, totals, and drill-through.
- [x] Persist worksheet definitions in browser storage while excluding runtime caches.

### Durable exact counts

- [x] Add queued, running, ready, and failed asynchronous count states.
- [x] Persist count leases and exact results in Snowflake across service restarts.
- [x] Bound worker concurrency and keep page browsing independent from counting.
- [x] Reveal exact unfiltered row and page totals when ready without presenting them as filtered totals.
- [x] Verify the hosted billion-row workflow and durable reuse after restart.
