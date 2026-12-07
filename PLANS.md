# Gridline Unified Roadmap

This is the single prioritized plan for Gridline. Product features, architecture, reliability, security, and operations compete in one backlog. Infrastructure work belongs near the top only when it unlocks more user value, removes a material adoption risk, or protects the scale contract.

The current ordered list of next steps, from the December 2026 review, is [docs/improvement-plan.md](docs/improvement-plan.md). Work through it in order and check steps off there.

## Product outcome

Gridline should become the default spreadsheet surface for business users exploring governed Snowflake data. It should feel familiar for everyday analysis while remaining responsive, bounded, and trustworthy on datasets that cannot fit in browser or application memory.

The grid is a projection of structured query and workbook definitions. Snowflake remains the execution engine. No roadmap item may achieve a spreadsheet interaction by downloading or materializing an unbounded source result.

## How work is prioritized

Rank candidate work by:

1. How often it helps a business user complete a real analysis.
2. Whether it turns one-time exploration into repeatable team usage.
3. Whether it materially improves trust, speed, or spreadsheet familiarity.
4. Whether it removes a blocker to safe multi-user rollout.
5. Whether it creates a reusable platform for several later capabilities.

Prefer the smallest complete workflow that can be measured with users. Do not build generalized infrastructure without a named milestone and exit criterion that needs it.

The current deployments serve small teams. Until adoption or operational evidence changes that constraint, prioritize spreadsheet capability, analytical depth, and interaction quality over multi-user platform infrastructure. Reliability work still moves forward when it protects data correctness, bounded execution, or an active user workflow.

## Current foundation

Gridline currently provides:

- Bounded Snowflake table and view browsing without requiring a primary key.
- Multi-worksheet workbooks stored in the browser's IndexedDB store and in `.gridline` workbook files.
- Range, row, and column selection; keyboard navigation; TSV copy and paste; bounded fill handles; and selection summaries.
- Server-side projection, type-aware filters, sorting, configured search, and exact background counts.
- Column search, visibility, ordering, resizing, and pinning.
- Sparse cell values, formulas, and display formats plus Snowflake-executed structured calculated columns.
- Server-side grouping, pivots, totals, drill-through, bounded aggregate caching, and pivot-linked chart objects.
- Virtualized rows and columns, rolling page caches, prefetch, cancellation, deep row navigation, and loading states.
- A Snowflake-hosted single-instance deployment with separated deployment, runtime, and endpoint-access roles.

The largest near-term adoption gaps are deeper spreadsheet editing, richer formula authoring, more capable pivots, and shareable analytical output. Durable team workbooks and multi-instance infrastructure remain planned, but are not the next investment for small-team deployments.

## Completed build chunk — Pivot limits and Top N

Completed December 5, 2026 (phase 8 of [docs/pivot-redesign.md](docs/pivot-redesign.md)).

- [x] Up to eight values; a visible cell limit (500 to 5,000) with matching total bounds and a truncation message in the banner.
- [x] Top 10 action on the first row field; the full ranking controls kept in a collapsed section.
- [ ] Field limits (3 rows, 2 columns, 4 combined) not raised: needs timing of 5 and 6 combined fields on a real warehouse.
- [ ] No export beyond the shown cells: a pivot export is the bounded result on screen. Top N is fixed at 10 from the button (the section edits it); there is no per-field Top N for second or third row fields.
- [ ] Cost estimate next to the cell limit not built; the existing spend stamp follows each run.

## Completed build chunk — Pivot worksheets

Completed December 5, 2026 (phase 7 of [docs/pivot-redesign.md](docs/pivot-redesign.md)).

- [x] Pivot inserts a new worksheet (copy of the source definition, no pivot) and opens the panel there; the data worksheet is untouched.
- [x] Charts live on the pivot worksheet; "Show detail rows" became "Remove pivot".
- [ ] Not a separate worksheet kind: a pivot worksheet is an ordinary worksheet whose table has a pivot, and a pivot worksheet does not follow later changes to its data worksheet's filters.

## Completed build chunk — Pivot filters

Completed December 5, 2026 (phase 6 of [docs/pivot-redesign.md](docs/pivot-redesign.md)).

- [x] `pivotFilters` on the pivot request, validated by the same filter validator, at most ten, ANDed with worksheet filters.
- [x] Filters section in the panel with chips, a value picker backed by distinct values, live update, workbook file support and drill-through.
- [ ] Not verified against live Snowflake (fake database and demo data only); suggestions ignore the other filters.

## Completed build chunk — Live pivot updates

Completed December 5, 2026 (phase 5 of [docs/pivot-redesign.md](docs/pivot-redesign.md)).

- [x] Debounced apply on every draft change, with the panel kept open and stale runs aborted.
- [x] "Update automatically" switch, remembered per computer; large sources (100 million rows or more) start manual.
- [ ] The guard uses table size, not an estimated query time; cancellation at Snowflake relies on the existing request abort and was not measured live.

## Completed build chunk — Workbook files

Completed December 5, 2026.

- [x] Versioned `.gridline` file: the serialized workbook in a labelled envelope, with no results or credentials.
- [x] Save and Open buttons, drag-and-drop open (now items in the File menu, with New workbook and Save as; see `docs/improvement-plan.md` step 8), a confirmation before replacing, and the previous workbook kept under a second storage key.
- [x] Native dialogs through a `DesktopFiles` binding (atomic write, 20 MB read cap), browser download and file picker otherwise.
- [x] Desktop window: a Recent menu (last ten files, stored as paths only in the user's config folder; missing files drop off), Save writes straight to the bound file, autosave about two seconds after each change, and Show in folder. The window is bound to a file by a save or a confirmed open; the page never supplies a path to write, and an opened file is bound only after the person agrees to replace the workbook.
- [x] A desktop self-check (`GRIDLINE_DESKTOP_SELF_TEST=1`) runs in CI on Windows: the real window opens the demo table and answers on the file bridge.
- [x] Double-clicked `.gridline` files open in the desktop window (Windows registers the type per user; one window, later files handed to it). CI covers the launch argument and the registration; a real Explorer double-click and the second-launch hand-over have not been run by a person.
- [ ] The native dialogs, autosave and Show in folder have not been run in a live window (the Go logic and the page behavior are tested with a stubbed bridge). Dropped files are not bound for autosave because the browser does not give their path.

## Completed build chunk — Pivot show values as, totals and label sort

Completed December 5, 2026 (phase 4 of [docs/pivot-redesign.md](docs/pivot-redesign.md)).

- [x] Show each value as normal, % of grand total, % of row total or % of column total.
- [x] Switches for the grand total row, grand total column and subtotals, saved with the pivot.
- [x] Sort rows by label from the row heading (client-side over the returned rows).

## Completed build chunk — Pivot field list and value settings

Completed December 5, 2026 (phase 3 of [docs/pivot-redesign.md](docs/pivot-redesign.md)).

- [x] Checkbox per field: a number adds a Sum, anything else a row; unticking removes it everywhere.
- [x] Value settings dialog (summary, column, format, decimals) replaces the inline controls.
- [ ] Custom value names and dragging a field into Values are not built.

## Completed build chunk — Group folded into Pivot

Completed December 5, 2026 (phase 2 of [docs/pivot-redesign.md](docs/pivot-redesign.md)).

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

## Priority order

| Priority | Milestone | Value unlocked | Main code |
|---|---|---|---|
| 1 | Core spreadsheet editing | Make the grid natural for daily work | Paste, fill, formula copy, formatting, unified undo/redo |
| 2 | Formula authoring and reusable calculations | Let business logic live in the workbook | Autocomplete, type inference, richer functions, named calculations, lineage |
| 3 | Pivot and chart workspace | Turn exploration into decisions | Pivot polish, slicers, chart objects, linked filters, presentation formatting |
| 4 | Durable team workbooks | Reopen, reuse, and share analysis | Identity, workbook repository, autosave, versions, read-only sharing |
| 5 | Fast query workflow | Keep large-data interaction responsive for a team | Durable jobs, progress, cancellation, queueing, dataset policies, shared sessions |
| 6 | Governed multi-source analysis | Answer questions spanning datasets | Relationships, safe joins, lookup formulas, cardinality and cost controls |
| 7 | Asynchronous delivery | Share complete results outside the live grid | Staged exports, job progress, expiry, download authorization, audit trail |
| 8 | Controlled writeback | Support operational workflows safely | Separate writeback tables, validation, approvals, concurrency, history |

## Priority 4 — Durable team workbooks

### Why this remains planned

Durable workbooks convert one-time exploration into repeatable work. Users should be able to save an analysis, reopen it from another browser, recover an earlier version, and share a governed view without exporting or rebuilding it.

### First build chunk

- Establish a server-verified current-user identity. Never authorize from a browser-supplied user ID.
- Define a versioned workbook repository interface and a Snowflake-backed production adapter.
- Persist workbook definitions, worksheet objects, layouts, filters, sorts, formulas, calculated columns, groups, and pivots.
- Keep result pages, query-session IDs, counts, abort controllers, and caches transient.
- Add create, open, rename, autosave, duplicate, and archive workflows.
- Add optimistic version checks so concurrent browser sessions cannot silently overwrite each other.
- Add a recent-workbooks screen with clear saved, saving, conflict, unavailable, and retry states.
- Add read-only sharing first. Add editor permissions only after the ownership and conflict model is proven.
- Add bounded version history and recovery.

### Exit criteria

- A user can save a workbook, close the browser, and reopen the same analysis without state loss.
- A shared read-only workbook cannot be modified by its viewer.
- Concurrent edits produce an actionable conflict rather than last-write-wins data loss.
- Permissions are enforced server-side and covered by tests.
- Workbook documents contain no secrets, source rows, or unbounded query results.

## Priority 1 — Core spreadsheet editing

### Why this is next

Gridline already browses and summarizes large Snowflake datasets, but users cannot yet perform familiar multi-cell editing workflows around that data. Range editing unlocks the largest immediate capability gain for the current small user base and creates the foundation for fill, formatting, richer formulas, and reusable analysis.

### Scope

- [x] Paste a rectangular range from another spreadsheet with a preview and validation before applying it.
- [x] Drag a fill handle to copy values or formulas with relative-reference adjustment.
- [x] Copy, cut, paste, clear, and duplicate complete ranges.
- [x] Apply number, currency, percent, date, text, alignment, and decimal formats without changing source values.
- [ ] Extend unified action history beyond values, formulas, and formatting to column layout, filters, sorts, and worksheet operations.
- [ ] Preserve selections and sparse edits across every virtual-scrolling, source-refresh, and page-cache-eviction edge case.
- [ ] Incrementally move interaction state to TypeScript modules as each edited subsystem is isolated and tested.

Source tables remain read-only. User-entered values and formats are sparse workbook overlays until an explicit controlled writeback workflow is introduced.

### Exit criteria

- A user can paste, fill, format, undo, and redo a representative analysis with familiar keyboard and pointer workflows.
- Sparse edits remain bounded and survive save and reopen.
- Sorting, filtering, refresh, and paging cannot attach an edit to a different source row.
- The browser remains bounded when formulas and formats span large logical ranges.

## Priority 5 — Fast query workflow

### Scope

- Move expensive sorts, filters, groups, pivots, formulas, and exports behind durable query jobs.
- Show queued, running, completed, cancelled, and failed states with elapsed time and actionable errors.
- Propagate cancellation to Snowflake and release every expired, failed, cancelled, or evicted resource.
- Add per-user concurrency limits, global backpressure, bounded retries, and fair queueing.
- Introduce a governed dataset registry containing default ordering, optional verified keys, searchable fields, freshness, warehouse policy, and deep-navigation guidance.
- Add an administrator-controlled warehouse choice for approved expensive workloads; ordinary worksheets use governed defaults.
- Replace process-local query-session and aggregate metadata with durable repositories and leases.
- Keep node-local hot-page caches replaceable, small, and isolated from durable workbook state.
- Reuse Snowflake result metadata where it avoids repeated work without materializing unbounded results.
- Add optional reproducible as-of paging only for sources whose governance and access path support it.
- Measure first-page, next-page, deep-page, filtered, sorted, grouped, pivot, formula, and export latency on representative sources.

### Exit criteria

- One user cannot exhaust the service for everyone else.
- Cancelling a job stops its Snowflake work and releases server resources.
- The UI never appears frozen while warehouse work is queued or running.
- Query sessions survive an application-instance restart when their Snowflake work remains valid.
- Each governed source has an explicit key, ordering, search, deep-navigation, and expensive-query policy.
- Multi-instance deployment passes load, expiry, cancellation, and failure-injection tests.

## Priority 2 — Formula authoring and reusable calculations

### Scope

- [x] Add formula autocomplete, inline documentation, validation before execution, and precise cell or calculated-column errors.
- Expand the Snowflake-executed function set from measured business workflows.
- Version the formula AST and add stronger type inference, date and time handling, null semantics, explicit conversions, and expression complexity budgets.
- Support named calculations that can be reused across worksheets in one workbook.
- Show dependencies and lineage for calculated columns.
- Add clear fallback behavior for formulas that cannot execute in Snowflake without evaluating unbounded rows in the browser.
- Add cross-worksheet references only after durable workbooks and stable object identity are complete.
- Keep arbitrary SQL out of browser-authored formulas.

### Exit criteria

- Supported formulas produce the same result across paging, sorting, filtering, and refresh.
- Invalid formulas fail before warehouse execution with a specific, actionable message.
- Calculation complexity is bounded and cannot bypass projection or query limits.
- Named calculations persist, version, and share with their workbook.

## Priority 3 — Pivot and chart workspace

### Scope

- [x] Add pivot sorting, top and bottom filters, value filters, and measure formatting.
- [ ] Add reusable pivot layouts and configurable subtotals.
- [ ] Redesign Group and Pivot into one spreadsheet-style pivot (rows-only pivots, field list, live update, Filters well, show values as, pivot worksheet). Planned in `docs/pivot-redesign.md`; phase 1 (rows-only and columns-only pivots) is done, the rest not started.
- Add spreadsheet-native slicers that update connected groups, pivots, and charts through structured filters.
- [x] Create chart objects backed by bounded aggregate definitions rather than downloaded raw rows.
- Support core line, bar, stacked bar, area, scatter, and KPI presentations.
- Keep charts linked to workbook filters, permissions, and refresh state.
- Add presentation-ready titles, labels, legends, number formats, layout, and image export.

### Exit criteria

- A user can build, save, reopen, filter, and share a pivot and linked chart without downloading raw source rows.
- Totals remain Snowflake-computed and correct when the visible leaf result is bounded.
- Chart queries inherit the workbook's source authorization and workload policy.

## Priority 6 — Governed multi-source analysis

### Scope

- Define approved relationships between governed datasets in the dataset registry.
- Add a visual structured join definition with validated fields, cardinality, and cost warnings.
- Support lookup-style calculated expressions that compile to governed Snowflake joins.
- Prevent accidental many-to-many expansion and require explicit limits for costly relationships.
- Preserve projection, predicate pushdown, cancellation, and bounded responses throughout the joined plan.

### Exit criteria

- Users can combine approved sources without writing SQL.
- The server rejects unapproved joins, ambiguous cardinality, and unbounded expansion.
- Join plans remain visible, cancellable, auditable, and attributable to a governed workload.

## Priority 7 — Asynchronous delivery

### Scope

- Export complete structured results through asynchronous Snowflake jobs rather than browser memory.
- Write exports to a controlled stage or approved object storage with expiration and cleanup.
- Show progress, cancellation, completion, size, row count, and failure states.
- Authorize each download against the current user and workbook permissions.
- Record source, query definition, requester, timestamps, and delivery events for audit.

### Exit criteria

- Export size does not increase application-process memory proportionally.
- Expired and cancelled exports release staged files and metadata.
- A shared workbook never grants export access beyond the viewer's authorization.

## Priority 8 — Controlled writeback

### Scope

- Store annotations, classifications, and proposed changes in separate controlled tables.
- Add validation, optimistic concurrency, approvals, and audit history.
- Make writeback capabilities explicit for each governed dataset and user role.
- Never translate arbitrary grid edits directly into governed source-table updates.

### Exit criteria

- Every write is attributable, validated, reversible where required, and permission-checked.
- Source data cannot be mutated through an ordinary paste, formula, or cell edit.

## Work that accompanies the milestone that needs it

The following work is not a separate roadmap. Pull it into the highest-priority milestone that requires it:

- Application identity, authorization, group mapping, and permission tests.
- Query tags, audit events, quotas, workload policy, and cost attribution.
- Structured metrics and traces for queue time, Snowflake time, transfer time, cache reuse, cancellation, and failures.
- Automated browser, accessibility, integration, load, cancellation, and failure-injection tests.
- Security review of identity, SQL compilation, workbook permissions, exports, secrets, and dependencies.
- Lifecycle cleanup for sessions, leases, count records, workbook versions, exports, and staged files.
- Versioned, forward-compatible workbook, API, and repository migrations.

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

## Success measures

- Users can answer a recurring business question without rebuilding the workbook.
- A saved workbook opens to a usable grid quickly while background work remains visible and cancellable.
- Common page, filter, sort, group, pivot, and formula interactions meet agreed percentile latency budgets on representative sources.
- Browser memory and transferred rows remain bounded regardless of source-table size.
- Shared workbooks preserve governance and never broaden the viewer's authorized data scope.
- Failed or cancelled work leaves no orphaned Snowflake queries, sessions, leases, or staged files.
- Users increasingly choose Gridline for governed large-data exploration.

## Deliberately later

- Arbitrary source-table editing.
- Macros or general-purpose scripting.
- Unrestricted browser-authored SQL.
- Offline copies of complete Snowflake datasets.
- Feature breadth that does not improve the spreadsheet analysis loop.

These items should not displace durable workbooks, spreadsheet editing, query responsiveness, formulas, pivots, charts, or the code required to make those workflows safe and reliable.
