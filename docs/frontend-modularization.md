# Plan: splitting `web/app.js` into modules

Status: phases 0 to 5 and phase 6 (cell values and edits, selection, formatting, clipboard and fill) are done; steps 7a (grid rendering), 7b (paging and query sessions) and 7c (navigation) are done; step 7d (input events) is next. This is the largest open item from [the code review](code-review.md).

## Why

`web/app.js` is the UI coordinator: about 4,900 lines, 227 functions, 89 top-level event listeners, and the only frontend code with no automated tests. The pure logic around it (formulas, pivots, charts, range editing, virtualization) is already split into small tested modules; what remains is the part that wires state to the DOM. Today a change anywhere in it can break anything else, and nothing but manual use would notice.

## What we found

- **Almost no hidden state.** The only mutable module-level variable is `searchTimer`. Everything else lives in one `state` object (lines 45–120) and one `elements` registry of DOM lookups (lines 138–293). That means functions can move between files without changing how they share data.
- **The code already has natural sections.** Functions cluster by name and purpose:

  | Area | Examples | Approx. lines |
  | --- | --- | --- |
  | Paging and query sessions | `loadPage`, page cache, prefetch, rolling window, go-to | 300–750 |
  | Grid rendering | `render`, `buildHeader`, `buildRow`, virtual rows and columns | 875–1000, 1930–2120, 3130–3200 |
  | Grouped and pivot grids | `renderGroupedGrid`, `renderPivotGrid`, panels, drill-through | 1000–1230, 2340–2760 |
  | Charts | `renderCartesianChart`, drag/resize, chart dialog | 1230–1560 |
  | Formula bar and calculated columns | assistant, drafts, dialogs | 1610–1820 |
  | Row counts | `loadExactCount`, `loadAsyncExactCount` | 1820–1915 |
  | Filters | panel, chips, distinct-value suggestions | 2115–2340 |
  | Column panel | order, visibility, pinning, freeze | 2755–2950 |
  | Source setup | database, schema, table, column pickers | 2950–3130 |
  | Cell values and formulas | overlays, references, evaluation | 3210–3450 |
  | Selection, editing, history | select, undo/redo, summaries | 3450–3780 |
  | Formatting, clipboard, fill | toolbar, TSV, paste, fill handle | 3780–4125 |
  | Worksheets, export, toasts | tabs, rename, delete, CSV | 4140–4400 |

- **Cross-calls are few and one-directional in practice.** `render()` is called from about 22 places, `loadPage()` from 6, and `persistWorkbook()` from 30. These are the seams to treat as shared actions rather than imports.
- **Tooling is ready.** Edge is installed here for browser tests, Node 24+ is already required for the existing tests, and the server can already serve and cache files by content hash.

## Constraints

- No bundler, no npm dependencies, no build step. The app stays "edit a file, refresh the page" (`scripts/dev.ps1`).
- The Content-Security-Policy stays `script-src 'self'`: no inline scripts.
- No behavior change in the split itself. Every phase is a move, verified by tests, not a rewrite.
- The existing tested modules (`window.Gridline*`) keep working unchanged.

## Approach

### Module system

Use native ES modules (`<script type="module">`), which browsers load without a bundler and which are deferred by default, so the current `elements` lookups at load time keep working.

- New code goes in `web/app/`. A `web/app/package.json` containing `{"type": "module"}` makes Node treat those files as ES modules for tests, while the existing UMD files in `web/` keep working with `require`.
- A small `web/app/globals.js` re-exports the existing `window.Gridline*` modules, so feature files import them like any other module and can be tested with fakes.
- Two shared singletons replace the module-level constants: `state.js` (the `state` object and its defaults) and `elements.js` (the DOM registry). Features import what they need.
- **Caching.** Hashed `?v=` URLs only cover files named in `index.html`. Files that modules import by relative path are not versioned, so the server must serve them with an `ETag` and `Cache-Control: no-cache`, which makes every load revalidate and avoids stale code after an upgrade. (Importmaps would solve this but need an inline script, which the CSP forbids.) The server already hashes content; this adds the header handling in `webassets.go`.

### Breaking cycles

Features call each other (for example grouping calls `loadPage`, and paging calls `render`). Instead of circular imports, a tiny `actions.js` exposes `render`, `loadPage`, `persistWorkbook`, and `showToast` as stable functions that `app.js` wires up at startup. Feature modules import `actions`, never each other's internals.

### Event wiring

The 89 top-level listeners move into each feature as a `registerXEvents()` function, called once from `app.js`. Order of registration matters in a few places (keyboard shortcuts); the phase notes call those out.

### Testing

- **Pure logic first.** Parts that are really computation (page-cache keys and rolling-page composition, edit history, selection bounds, TSV building, formula reference resolution, cursor history) move into DOM-free modules with unit tests, following the existing pattern.
- **A browser smoke test as the safety net.** A script (`scripts/smoke.mjs`) starts the app in demo mode, drives headless Edge or Chrome over the DevTools protocol (no dependencies; the pattern already works here), and checks the main flows: open a worksheet, page, sort, filter, group, pivot, chart, edit a cell with undo and redo, paste, and switch worksheets. It runs in `scripts/test.ps1` when a browser is found and is skipped with a message otherwise.

## Phases

Each phase is one pull request that keeps the app working.

0. **Safety net. Done.** `scripts/smoke.mjs` drives the real UI in headless Edge or Chrome against the demo data (14 steps, about 5 seconds) and runs in `scripts/test.ps1` and in CI on Linux. To check that it catches regressions we deliberately broke `app.js` three ways (sorting never descends, undo disabled, pivot rendering throws) and it failed each time. Baseline before any code moved: `web/app.js` was 4,873 lines with 227 functions, 89 top-level listeners and one mutable module variable.
1. **Module infrastructure. Done.** `app.js` is a module entry point. `web/app/globals.js` (the one place that reads the `window.Gridline*` modules), `elements.js` (the DOM registry) and `state.js` (the state object, workbook, and constants) were moved out verbatim, and `actions.js` adds the hub for `render`, `loadPage`, `persistWorkbook` and `showToast`. The server serves unversioned files with an `ETag` and `no-cache` (304 when unchanged); the versioned entry point stays immutable. The test scripts and CI cover `web/app/`. `app.js` is now 4,633 lines; the smoke test passed 14 of 14 before and after.
2. **Pure extractions. Done.** Computation moved out of `app.js` into DOM-free modules under `web/app/`, each with unit tests (60 new tests): `format.js`, `paging.js` (query params, LRU page cache, projected columns, cursor history, scope hash, rolling-window composition), `selection.js`, `formula-refs.js` (dependencies injected), `clipboard.js`, `cell-input.js`, and `edit-history.js`. `app.js` keeps thin wrappers that read `state` and call them, so call sites did not change. One function (`columnName`) turned out to duplicate `columnIndexToLetters` and was removed. Two tools came out of it: `scripts/check-names.mjs` (a static check that every name the old file defined is still defined or imported where it is used; it caught a missing import) and four more smoke-test checks for what the phase rewired (range and reference formulas, fill down, copy and select-all, typed numbers). Those were mutation-tested: four deliberate wiring bugs each failed the smoke test, after one initially slipped through and the select-all check was added.
3. **Leaf features**, in three steps, because measuring them showed the plan overstated how independent two of them are. Toasts, CSV export, and row counts really are leaves (a few state fields each); worksheet tabs touch 47 `state` fields and form a loop with source setup.
   - **3a. Toasts, CSV export, row counts. Done.** `toast.js`, `export.js`, `row-count.js` (DOM and network) over pure `csv.js` and `count.js` (the background-count state machine and the page-status text), with 25 new unit tests. `getCellValue` joined the actions hub. `app.js` is now 4,344 lines. The smoke test gained steps for CSV export (detail and grouped), the page status, and the background-count polling (driven by loading the real module in the page and scripting the server's answers). Eight deliberate bugs in the moved code were each caught.
   - **3b. A worksheet runtime-state factory, then worksheet tabs. Done.** `worksheet-state.js` now holds, side by side, what a fresh worksheet starts with and what is saved when you leave one (it was written out by hand in three places), and a unit test checks they cover the same fields, so a field added to one list and forgotten in the other fails a test instead of leaking between worksheets. Adding a worksheet turned out to be "switch to a brand-new sheet" with a different ending, so the two functions share one `showWorksheet`. `worksheet-names.js` (numbering, unique names, delete-neighbor, drill-through naming; the drill-through code had its own copy of the numbering) and `workbook-access.js` are pure or tiny; `worksheets.js` is the DOM module. `persistWorkbook` repeated eight assignments from `captureActiveRuntime`; they now share `saveWorksheetTable`. The hub gained six entries. `app.js` is now 4,122 lines. Smoke steps added for per-worksheet view (filter, sort, page size, including across a reload) and for the naming and delete rules. Eleven deliberate bugs were tried: nine were caught directly, and two (dropping the table's `values` or `source` from the save) are redundant with other code (`openSelectedSource` writes the same fields), which 3c should fold in.
     - Found while testing, left as is (a move-only change): after clicking "+" the filter chips of the previous worksheet stay visible under the source picker until the new sheet loads.
   - **3c. Source setup. Done.** `source-picker.js` holds the picker's decisions as pure, tested functions (which databases, schemas and tables to offer, column search, the "Clear all" toggle, the "6 of 8 selected" summary, the column layout a worksheet starts with, how a table is named after its source, and the full set of state a source change resets), and `source-setup.js` does the fetching and the DOM. `openSelectedSource` wrote six table fields by hand just before calling `persistWorkbook`, which writes the same fields; those copies are gone, which also made the shared save the only writer, so the two 3b mutations that had been redundant (dropping `source` or `values` from the save) are now caught by the smoke test. A unit test checks that every field a source change resets is one a worksheet actually carries. The hub gained `closeColumnsPanel` and `closeFilterPanel`. `app.js` is now 3,926 lines. A new smoke step covers the picker end to end: what it offers, Clear all and Select all, search, deselecting columns, the layout and table name that result, the hidden columns in the Columns panel, and a reload. Of nine deliberate bugs, seven were caught; the other two (marking the layout ready, and saving once more before the page loads) are redundant with what the first page load does anyway.

Phase 3 is complete: `app.js` went from 4,633 lines to 3,926 across 3a, 3b, and 3c.
4. **Panels:** columns, filters, calculated columns and the formula assistant. Measuring them showed they are small and not tangled (about 700 lines, 6 to 11 `state` fields each) apart from one thing: the panels are mutually exclusive and each one's open function closed the other three by hand. So this phase is done in three steps.
   - **4a. A panel manager and the Columns panel. Done.** `panels.js` makes opening a panel close the others (each panel registers how to close itself). `column-layout.js` holds the layout rules as pure functions (normalizing a saved layout, move, hide, pin, freeze, widths, which columns the grid shows, pinned offsets) with 26 unit tests; `columns-panel.js` is the DOM module. Duplicates removed: pinning and freezing both rebuilt the "pinned first" order by hand, the column search predicate existed twice (here and in the source picker), and the Filter button's click handler closed the other panels by hand just before the open function did. `app.js` is now 3,637 lines. New smoke steps cover pinning, unfreezing, drag-to-reorder, freezing (first column and through the selection), resizing (including that the width is saved the moment the drag ends), hiding a pinned column, searching, a reload, reset, and the panels closing each other. Eleven of twelve deliberate bugs were caught; the twelfth (hiding a column not unpinning it) is redundant with the normalization that runs on the next page load.
     - Found and left as is: the "Freeze through C" label does not update when the selection changes while the panel is open; it is worked out when the panel draws (the button itself uses the current selection).
   - **4b. Filters. Done.** `filter-model.js` holds the rules as pure functions (the conditions each column type offers, which need a value or a range, group numbering and logic, input types, chip text). `filters-panel.js` owns the panel, the chips, the value suggestions and the form events, and registers itself with the panel manager. Three new smoke steps cover the conditions per column type, any/all groups with chip editing and removal, and value suggestions.
   - **4c. Calculated columns and the formula assistant. Done.** `calculated-column-model.js` validates a draft against the other columns and says what to clean up on delete; `formula-assistant-model.js` holds the suggestion-list decisions; `formula-assistant.js` draws the assistant for both the formula bar and the dialog; `calculated-columns.js` owns the dialog. Two new smoke steps cover the formula bar assistant and adding, editing and deleting a calculated column. Known quirk, not fixed here: after a render with no suggestions the selected index stays at -1, so Tab/Enter do nothing until an arrow key is pressed.
5. **Analysis views:** grouping, pivot, charts, in three steps.
   - **5a. Grouping. Done.** `group-draft.js` holds the panel rules (limits, hints, what blocks applying, banner text) as pure functions. `grouping-panel.js` owns the panel and the load, apply and clear flow; `grouped-grid.js` draws the outline grid. The hub gained `setLoading`, `setCellContent` and `drillThroughPath`. Found on the way: drill-through had been broken since phase 2 (a missing import), fixed in its own PR together with a stronger `check-names.mjs`.
   - **5b. Pivot. Done.** `pivot-draft.js` holds the panel rules as pure functions (axis limits and moving fields, hints, what blocks applying, value formats and labels, how a ranking rule follows its value, the banner text). `pivot-panel.js` owns the panel and the load, apply and clear flow; `pivot-grid.js` draws the grid and its drill-through. Two new smoke steps cover the panel limits and a ranked pivot with accurate totals, formats, five kinds of drill-through, reopening, a value filter and exit. The demo data has no second low-cardinality field, so nested pivot rows and collapse are covered only by the pure tests. Known quirks, not fixed here: a value with blank (automatic) decimals is formatted with no decimals (`Number(null)` is 0); dropping a field onto another on the same axis does not reorder, because the axis container's drop handler also fires and moves it to the end.
   - **5c. Charts. Done.** `chart-view.js` holds the decisions and geometry as pure functions (value text, titles, drill paths, the plot scale, bar and line placement, labels, card size, move and resize limits, dialog options). `chart-render.js` draws a card's body (bars, lines, legend, number tile, messages); `charts.js` owns the cards, pointer move and resize, and the create, edit and delete dialog. One new smoke step covers charts from a missing pivot through edit, drill-through, move, resize and delete. Not covered by smoke: charts from a second table, and the truncation notice for more than 30 categories (pure tests only). Known quirk, not fixed here: a value with blank decimals is formatted with no decimals in charts too.
6. **Selection and editing:** in three steps.
   - **6a. Cell values and edits. Done.** `cell-values.js` holds what a cell contains and shows (overlay keys with migration from older key shapes, formula records, formula and calculated-column evaluation with caching and cycle detection). `cell-edits.js` holds committing the formula bar, the shared edit path with history, undo and redo, clearing a range, and focusing the formula bar. Both read the shared state, so they are unit tested through `test-env.js`, which loads the browser scripts into Node with a stubbed DOM (35 tests; the same bugs were also run through mutation testing, three survivors are unreachable or equivalent because the calculated-column engine already turns dependency errors into their messages and a leading `=` is harmless to the tokenizer). The hub gained `globalRowNumber`, `createQuerySnapshot`, `clampRow`, `clampColumn`, `selectionBounds` and `renderSelection`; `clampRow`, `clampColumn`, `selectionBounds` and `renderSelection` left the hub again in 6b and are now direct imports.
   - **6b. Selection. Done.** `grid-selection.js` holds selecting cells, rows and columns, clamping, the selection bounds, painting the selection onto the rendered grid (range edges, headers, active cell, fill handle), scrolling the selection into view, and the count/sum/average summary. It reads the shared state and the rendered grid, so it is unit tested through `test-env.js` with a small fake grid (22 tests); mutation testing caught every injected bug except two equivalent ones (the clamps in the select functions are repeated when the selection is rendered). The hub gained `renderFormattingToolbar` and `currentSelectionReference`, which go away when 6c and the grid core move. Keyboard movement stays with the key handlers and moves in phase 7.
   - **6c. Formatting, clipboard and fill. Done.** `format-toolbar.js` holds the toolbar state and applying or clearing a format on a range, `clipboard-actions.js` holds the text and rich clipboard payloads, formula translation on paste, the paste preview and applying a confirmed paste, and `fill.js` holds series detection, formula translation, the drag preview and applying a fill. They are unit tested through `test-env.js` (51 tests) and a new smoke step covers the toolbar, fill right, drag fill and a formula paste. Mutation testing caught every injected bug except three equivalent ones (the series cache is only an optimisation, the leading `=` is also handled by the typed-input path, and `Automatic` is already capitalised). An unused `copySelection` function was deleted. The hub still has `renderFormattingToolbar` and `currentSelectionReference`, which go away in phase 7.
7. **Grid core.** Split into four steps, each its own change:
   - **7a. Grid rendering. Done.** `grid-render.js` holds drawing the virtualized header and rows, the spacers for rows and columns that are not drawn, the header cell controls (select handle, sort, filter, edit, resize) and how one cell's value is shown. It is unit tested through `test-env.js` with a recording fake DOM (42 tests); mutation testing caught every injected bug (114 mutants).
   - **7b. Paging and query sessions. Done.** `page-loading.js` holds loading a page or a rolling window of pages from the query session, the page cache and prefetching, cancelling stale requests, the loading indicators, resetting the paging, and tracking which page the viewport is on; `connected-table-header.js` holds the strip above the grid. They are unit tested through `test-env.js` with a scripted query-session client and a recording fake DOM (75 tests). Mutation testing (245 injected bugs) leaves 17 survivors, all redundant or equivalent: the same state is also set by `updateVisiblePageFromViewport`, `normalizeColumnLayout` and the real `render`, loops re-check cancellation that is already checked when they start, and the pivot reload needs a configured pivot.
   - **7c. Navigation. Done.** `navigation.js` holds the Go to dialog and jumps to a cell or range (loading the page that holds it), back and forward through earlier locations, and the page up and down buttons. `currentSelectionReference` moved into `grid-selection.js`, so its hub action is gone. 35 unit tests cover it; mutation testing (111 injected bugs) leaves 8 equivalent survivors (state that is also recomputed from the loaded rows, and loop guards that the loader repeats). The hub still has `renderFormattingToolbar`, which goes away when the whole-page `render()` moves in 7d.
   - **7d. Input events.** Scroll, keyboard, mouse and clipboard events on the grid, then the whole-page `render()`.
8. **Cleanup.** `app.js` becomes bootstrap only; delete dead code; update `AGENTS.md` and `CONTRIBUTING.md` with the new layout.

## Done when

- `web/app.js` is under 300 lines and no module under `web/app/` exceeds about 800 lines.
- The smoke test passes against every phase's final commit.
- Every extracted pure module has unit tests, and `scripts/test.ps1` and CI run them.
- No user-visible change: same demo flows, same saved-workbook format, same CSP.

## Risks and how we handle them

- **Silent behavior change while moving code.** Mitigated by moving code verbatim, one area per pull request, with the smoke test and the unit tests green before and after.
- **Load-order bugs.** Listener registration order and module initialization can change behavior (for example keyboard shortcut precedence). Each phase lists the listeners it moves and keeps their relative order.
- **A change in saved-workbook handling.** `loadWorkbook`, `persistWorkbook`, and the per-connection workbook switch in `connection.js` stay untouched until phase 3 and are covered by the smoke test's reload step.
- **Review fatigue.** Large diffs are mostly moves. Each pull request description names the lines moved so reviewers can use a move-aware diff.

## Open questions for the owner

1. Is TypeScript still the long-term goal named in `AGENTS.md`? ES modules make a later move to TypeScript cheaper, but it would add a build step, which conflicts with the no-build constraint above. This plan assumes we stay in plain JavaScript for now.
2. Is Edge or Chrome acceptable as a developer prerequisite for the smoke test? It is optional locally and the script skips itself when no browser is found, but a CI job would need one (the GitHub runners already have it).
