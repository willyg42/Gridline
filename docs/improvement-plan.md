# Improvement plan

The ordered plan that came out of a full review of the code, UI, documentation,
tests and release state in December 2026. Steps are in the order they should be
done. Each step says why it matters and when it counts as done. Check a step off
in the pull request that completes it.

The order follows four rules:

1. Protect the work first: make local checks match CI, then fix the problems
   that can lose or refuse a user's workbook.
2. Ship what already works: 20 commits since v0.1.3 are not in any download.
3. Make the app look and feel finished before asking people to test it.
4. Then grow: structure, features, and finally multi-user hosting.

Size: **S** is under a day, **M** one to three days, **L** a week or more.

## Phase 1: Protect the work

- [x] **1. Make the local test script run every check CI runs.** *(S)*
  `scripts/test.ps1` skips staticcheck and govulncheck when they are not
  installed, so a change can pass locally and fail CI (it happened with the
  recent-files change). Install both into the project's `.gopath` on first run,
  or fail with the install command instead of skipping.
  *Done when* a fresh clone runs the same checks locally as CI.

- [x] **2. Store workbooks in IndexedDB instead of local storage.** *(M)*
  Local storage holds about 5 MB, but a workbook file may be up to 20 MB. Today a
  workbook between those sizes saves to a file and then cannot be opened, and a
  large workbook stops persisting with only a toast. IndexedDB holds far more and
  is available in every supported browser and in the desktop webview. Migrate the
  existing local-storage workbook once on first load, and keep the "before open"
  copy there too.
  *Done when* a 15 MB workbook file opens, persists across a reload, and the
  migration is covered by tests.

- [x] **3. Finish autosave before the desktop window closes.** *(S)*
  Autosave waits about two seconds after a change, and the save started on
  close is not awaited, so the last edits can be lost. Use the window's
  before-close hook to ask the page to flush, and close once it answers or after
  a short timeout.
  *Done when* an edit made just before closing is in the file.

- [x] **4. Remove the unused aggregate endpoint.** *(S)*
  `POST /api/v1/aggregate` is no longer called by the page. It keeps a second
  set of limits (500 cells) and code paths alive. Remove the route, its handler
  and the `pivotLeaf` flag that exists only to tell the two apart; keep the
  aggregate engine the pivot uses.
  *Done when* the route returns 404, a test asserts it, and nothing else changes.

- [x] **5. Correct the documentation facts that are now wrong.** *(S)*
  The README says pivots allow five values and 500 cells (now eight values and up
  to 5,000 cells). `docs/current-state.md` says workbooks live only in browser
  storage and pivots stop at 500 cells. `docs/code-review.md` still describes
  `app.js` as 4,900 lines. The README does not mention workbook files, Recent,
  autosave, the export formats or matching counts.
  *Done when* every number and capability in these files matches the product.

## Phase 2: Ship

- [x] **6. Release v0.2.0.** *(S)* Released 2026-12-07 for Windows and Linux only: GitHub had no macOS runners free. The next release waits for them.
  Everything since v0.1.3: the pivot redesign (live updates, value settings,
  filters, pivot worksheets, cell limits, Top 10), workbook files with native
  dialogs, Recent and autosave. Move the changelog's Unreleased section under
  v0.2.0 and use it as the release notes.
  *Done when* the release page has Windows, Linux and desktop downloads built
  from the tag.

## Phase 3: Look and feel finished

- [ ] **7. Run the desktop file features in a real window.** *(S, needs a person)*
  Native save and open dialogs, Recent, autosave and Show in folder are tested
  only with a stubbed bridge. Walk through them on Windows and fix what breaks.
  *Done when* each works in `gridline-desktop.exe`, with results recorded below.

  Checklist (Windows, `dist\gridline-desktop.exe` built from main, demo data):

  | Check | Expected | Result |
  | --- | --- | --- |
  | Save, first time | Native save dialog; file written; "Autosaving to NAME.gridline" appears and the File menu offers Show in folder | Pass |
  | Save again | No dialog; toast "Saved NAME.gridline" | Pass |
  | Autosave | An edit reaches the file about 2 s later (file time changes) | Pass (about 2 s) |
  | Close right after an edit | The edit is in the file after the window closes; closing takes at most 3 s | Pass (closed in under 1 s) |
  | Recent | The File menu lists the file under Recent | Pass |
  | Show in folder | File Explorer opens with the file selected | Pass |
  | Reopen from Recent | Asks before replacing; workbook loads; autosave continues to that file | Pass |
  | Open dialog | Native open dialog filtered to `.gridline`; same as above | Pass |
  | Cancel an open | Workbook unchanged; autosave still goes to the original file | Pass |
  | Save as | Opens in the current file's folder; autosave moves to the new file | Pass |
  | Second launch with a file | One process; the window comes forward (also from minimized) and loads the file, bound for autosave | Pass |
  | Double-click in Explorer | Opens the file in Gridline | **Fail**: Windows shows "Select an app to open this .gridline file" and Gridline is not in the list |

  Run 2026-12-07 on Windows 11 (build 26300) with `dist\gridline-desktop.exe`
  built from b04cbfa and the demo data. Adding `.gridline\OpenWithProgids`, an
  `Applications\gridline-desktop.exe` key with `SupportedTypes`, a
  `RegisteredApplications` capability entry, a copy under
  `%LOCALAPPDATA%\Programs` and a Start menu shortcut, added one after another,
  did not add Gridline to the picker, nor did the first two after restarting
  Explorer; this build seems to list only installed programs. Until step 16 adds an installer, the
  workaround is "Choose an app on your PC" in the picker, then Always. Other
  findings:
  - Before replacing the workbook, New workbook, Recent and Open use the
    browser's confirm box, titled "wails.localhost says". They also ask when the
    current workbook is already autosaved to a file, while a second launch with
    a file does not ask. Fixed: Gridline's own "Save changes?" dialog (Save…,
    Don't save, Cancel), asked only when the workbook has changes in no file,
    also after a restart.
  - The Open dialog always starts in Documents, not in the current file's folder.
    Fixed: Open and Save start in the current file's folder, else the most
    recent file's.
  - Typing on a selected cell did nothing; editing needed a double-click, F2 or
    the formula bar. Fixed: typing starts editing, and Enter and Tab in the
    formula bar commit and move on.

- [x] **8. Put file actions in one File menu.** *(M)* Done 2026-12-07: New workbook, Open…, Recent, Save, Save as…, Show in folder and the exports (one item per file type) are in one File menu, with Ctrl+O, Ctrl+S and Ctrl+Shift+S and arrow-key navigation. Smoke tests use the menu. Also fixed: opening a file within two seconds of an edit could write the old workbook into the new file.
  The top bar has Open, Save, Recent, Export view, Export all rows and a format
  picker side by side. Group them in a File menu (New, Open, Recent, Save, Save
  as, Export view, Export all rows…), with the usual keyboard shortcuts
  (Ctrl+O, Ctrl+S, Ctrl+Shift+S).
  *Done when* the top bar shows one File menu and the connection button, and
  smoke tests use the menu.

- [x] **9. Reduce the rows of controls above the grid.** *(M)* Done 2026-12-07: the first data row moved from 280 px to 198 px at 1440 × 900 (82 px). The table name is the page title (rename it there) with its source beside it; the format controls and refresh time joined the main toolbar, which wraps on narrow windows; the duplicate table header row and its Configure button (which only opened Columns) are gone; the formula bar and spacing are tighter. The status strip was already one line.
  Five rows (title, status strip, toolbar, table header with format controls,
  formula bar) take about 250 px of a 900 px window. Merge the format controls
  into the main toolbar, show the table name once, and let the status strip
  collapse to one line of text.
  *Done when* the first data row starts at least 80 px higher at 1440 × 900.

- [x] **10. Replace placeholders and misleading labels.** *(S)* Done 2026-12-07: before a table is chosen the title reads "No table chosen" (and cannot be renamed), the status strip is hidden, and the footer is empty instead of showing the previous worksheet's figures; while the first page is read the strip says "Reading the table…". The label beside the title says "Saved in this browser", "Not saved to a file" in a desktop window without a file, "Not saved" in red if storing fails, and gives way to the autosave status once a file is chosen. The left rail is gone. A smoke step checks the empty worksheet and the labels.
  Before a table is chosen the header reads "DATABASE / SCHEMA" and "TABLE" and
  the status tiles show dashes; say "No table chosen" instead. "Saved" means
  saved in browser storage, not in a file; in the desktop window show the
  autosave status there instead. Remove the left rail's single inactive icon or
  give the rail a purpose.
  *Done when* no placeholder text is visible in any state.

- [x] **11. Size columns to their headers.** *(S)* Done 2026-12-07: the first time a column is drawn it widens, if needed, to fit its name (with room for the sort arrow) and the values drawn with it, up to 360 px; columns scrolled into view later are fitted when they first appear. Widths set by dragging always win, and a column whose dragged width is reset is fitted then. Fitted widths are not saved in the workbook. A smoke step checks that no demo column name is cut off at 1440 px.
  Default widths cut off names such as "Business d…" and "Transac…". Size each
  column to fit its header and its first page of values, within a maximum.
  *Done when* the demo table shows every header in full at 1440 px wide.

- [x] **12. Add a keyboard shortcut sheet.** *(S)* Done 2026-12-07: `?`, Ctrl+/ (Command+/ on a Mac) and a ? button in the top bar open a sheet grouped into Move around, Edit, File, and Help and panels. The list is data in `web/app/shortcuts.js`; tests press every letter, digit and symbol with and without Ctrl and Shift, plus the navigation and function keys, through the real grid, page and File handlers and require the keys they act on to equal the keys listed. The probe found shortcuts that also fired with an extra Shift (Ctrl+Shift+D filled down, Ctrl+Shift+K focused search, and others); those now act only on the plain chord. Shift+Enter now moves up, as is usual, instead of down.
  Show it with `?` or Ctrl+/ and from a help button: navigation, selection,
  editing, fill, undo, Go to, File menu shortcuts.
  *Done when* every shortcut the app handles is listed and the list is tested
  against the handlers.

- [ ] **13. Run the usability sessions.** *(needs people)*
  Use `docs/pivot-usability-test.md` with five spreadsheet users, now that the
  interface is cleaned up. Record results in that file.
  *Done when* all five sessions are written up and the decisions list is
  settled; any task fewer than three people finished becomes the next step.

## Phase 4: Desktop app

- [x] **14. Open `.gridline` files from the system.** *(M)*
  Double-clicking a workbook file should open it in Gridline. Register the file
  type in the Windows build, read a file path passed at launch, and if the app is
  already running, hand the file to the open window instead of starting another.
  *Done when* double-clicking a file opens it, bound for autosave.
  *Done:* the Windows desktop build registers `.gridline` for the current user
  when it starts (the copy launched last owns it; temporary builds never
  register). A workbook path on the command line is opened and bound for
  autosave; a second launch brings the open window forward and hands it the file.
  The page asks before replacing only when the current workbook is neither saved
  to a file nor empty. CI starts the window with a workbook file and checks it
  opens, autosaves to it and that the file type is registered. Tested by hand
  2026-12-07 (see step 7): the second-launch hand-over works, but a real
  double-click in Explorer shows the Windows app picker without Gridline in it.

- [x] **15. Launch the desktop window in CI.** *(M)*
  Build the desktop binary in CI on Windows, start it, check that the page loads
  and the file bridge answers, and close it.
  *Done when* a broken desktop build fails CI.
  *Done:* `GRIDLINE_DESKTOP_SELF_TEST=1` makes a desktop build open its window
  with throwaway page storage, choose the demo data from the welcome card, open
  the demo table, wait for rows, call the file bridge, check the page shows the
  desktop file controls, and exit 0 or 1 with the steps it reached. CI runs it on
  Windows and `scripts/test.ps1` runs it locally (about two seconds). The native
  dialogs are still not exercised: they need a person or desktop automation.

- [ ] **16. Signed installers and automatic updates.** *(L, needs signing certificates)*
  An installer per platform, signed so the system does not warn on first launch,
  and an update check against the release page. The Windows installer must
  register Gridline as an installed program so it appears in the system's
  "open with" picker for `.gridline` files (see step 7).
  *Done when* a signed v0.2.x installer updates itself to the next release.

- [ ] **17. Verify the macOS and Linux desktop builds.** *(S, needs those machines)*
  Neither has been run by a person.
  *Done when* both open, connect and save a file, with notes in the backlog.

## Phase 5: Documentation and project hygiene

- [x] **18. Consolidate the planning documents.** *(M)*
  Status is spread over `PLANS.md` (491 lines), `docs/backlog.md`,
  `docs/desktop-roadmap.md`, `docs/desktop-audit.md`, `docs/pivot-redesign.md`,
  `docs/default-tool-strategy.md`, `docs/code-review.md` and this file, which is
  how stale numbers crept in. Keep `PLANS.md` short (outcome, current phase,
  next steps), keep one backlog, and move finished design documents to
  `docs/archive/`.
  *Done when* each piece of status lives in exactly one place.
  *Done:* `PLANS.md` went from 494 lines to about 120: outcome, priorities,
  current phase, later milestones, and a table saying where each kind of status
  lives (current state, this plan, the backlog, the change log, the
  architecture). The backlog is the one list of open small items, gathered from
  the old backlog, the open leftovers of every completed chunk, the code review
  and the desktop roadmap, without repeating anything that is a step here. The
  build log and the finished pivot, modularization, review, audit, roadmap,
  strategy and identity-spike documents are in `docs/archive/`, marked as not
  kept up to date.

- [x] **19. Rewrite the README for business users.** *(M)*
  Lead with what you can do, with screenshots, then how to download and connect.
  Move paging, cursors and session details to `docs/architecture.md`.
  *Done when* the README's first screen answers "what is this and how do I try
  it" without technical terms.
  *Done:* the README opens with one sentence and a screenshot, then what you can
  do, a pivot-and-chart screenshot, how to try it and how to connect, with
  administrator and developer links last (about 100 lines, from 144 dense ones).
  Feature detail moved to a new `docs/user-guide.md`; managed mode, provider
  settings, saved connections and the scaling contract moved to
  `docs/architecture.md`. `scripts/screenshots.mjs` regenerates the images
  from the demo data with the smoke test's browser driver.

## Phase 6: Code structure

- [x] **20. Split `snowflake.go`.** *(M)*
  It is 1,717 lines. Separate connection setup, page queries (offset and seek),
  filter and search compilation, and metadata discovery into their own files.
  *Done when* no Go file is over about 600 lines and tests are unchanged.
  *Done:* `snowflake.go` keeps the provider type and exact counts; connection
  setup is in `snowflake_connect.go`, catalog and column discovery in
  `snowflake_metadata.go`, offset and seek paging in `snowflake_pages.go`, and
  projections, calculations and filters in `snowflake_filters.go`. The
  Snowflake and demo aggregate queries moved out of `aggregates.go` into
  `snowflake_aggregate.go` and `demo_aggregate.go`. The largest Go file is now
  541 lines. Declarations moved unchanged; no test changed.

- [x] **21. Move the Go code into internal packages.** *(L)*
  Everything is one `package main` of about 13,600 lines. Suggested seams: the
  query model and validation, the Snowflake provider, the demo provider, HTTP
  handlers, and the desktop shell.
  *Done when* `main` only wires packages together and each package has its own
  tests.
  *Done:* `internal/model`, `internal/snowflake`, `internal/demo`,
  `internal/server` and `internal/desktop`, plus `internal/fakesql` (the test
  database driver) and `web` (the embedded page). The root keeps only startup:
  reading the environment, choosing the provider and starting the server or the
  window. Providers import only `model`, so there are no cycles; the table is
  in `docs/architecture.md`. Tests moved with the code they test, and tests
  that spanned layers were split (for example the databases endpoint now uses a
  stub catalog, and the Snowflake listing has its own test). The desktop bridge
  is now `window.go.desktop.DesktopFiles`.

- [x] **22. Restructure the browser smoke test.** *(M)*
  `scripts/smoke.mjs` is 1,961 lines and its steps depend on running in order.
  Split it into files by feature, each starting from a known workbook state.
  *Done when* any single feature file can run on its own and pass.
  *Done:* twelve feature files in `scripts/smoke/` (start, layout,
  sort-filter, formulas, columns, counts-exports, pivots, charts, editing,
  worksheets, files, connection) share `harness.mjs`. Each begins with
  `fresh()`, which wipes the site's browser storage and opens the demo table;
  the worksheet and file features also make the two edits they check are kept.
  Each feature also checks it caused no console errors. `scripts/smoke.mjs`
  runs all of them, or the ones named on its command line. Every file was run
  on its own and passed.

## Phase 7: Features

- [x] **23. Column statistics.** *(M)*
  Distinct count, blank count, minimum, maximum and a small histogram per
  column, computed in Snowflake on request.
  Done: select a column by its letter and press Column statistics in the
  footer. `POST /api/v1/column-statistics` runs two queries over the
  worksheet's search, filters and calculated columns: one for rows, blanks,
  `APPROX_COUNT_DISTINCT`, minimum and maximum, then either ten equal-width
  buckets (numbers, and dates by epoch seconds) or the ten most common text
  values. The panel withdraws its numbers when the column or definition
  changes and offers Compute instead. Run on 2026-12-09 against a real account
  on a 100,000,000-row table: all six column types answered in 1.5 to 7.5
  seconds, and a date column's range was wrong until the same day's fix (it
  showed a time).

- [x] **24. Conditional formatting.** *(M)*
  Rules per column (greater than, between, text contains, top N, color scale)
  applied to loaded cells only, saved with the worksheet.
  Done: a Conditional formatting button in the format bar opens a panel to
  add, edit, reorder and delete up to 20 rules per worksheet (also less than,
  equal to, blank, not blank and bottom N). The first matching rule colors a
  cell; top/bottom N and color scales rank the loaded rows. Rules are saved in
  the workbook and its files and carried into drill-through worksheets. No
  warehouse query is involved.

- [x] **25. More chart types.** *(M)*
  Pie or donut, scatter and stacked bar, from the same bounded pivot results.

- [ ] **26. Pivot follow-ups.** *(M each)*
  - [x] Top N on any row field.
  - [x] Export the full pivot result rather than only the cells shown.
  - [x] Time five and six combined fields on a real warehouse and raise the
    field limits if it is fast enough. On 2026-12-09, a 5,000,000-row table on
    an X-Small warehouse: four fields took 0.9 to 4.5 s (the first was cold),
    five took 1.5 to 1.8 s, six took 1.8 to 3.5 s (day-level buckets the
    slowest), each with a count, a sum and totals. The 5,000-cell cap, not the
    field count, was what truncated them. Limits raised to four rows, three
    columns and six combined.
  - [x] Show an estimated cost beside the cell limit: the last pivot's
    warehouse time on this table × the warehouse size's credits per hour,
    shown as a guide (nothing is shown for another table or an unseen size).

- [x] **27. Custom value names and dragging fields into Values.** *(S)*
  Left over from the pivot redesign.

## Phase 8: Multi-user hosting

These matter once teams share one hosted deployment; until then the single
instance is acceptable.

- [ ] **28. Per-person identity in hosted mode.** *(L)*
  Run the caller's-rights probe, then wire the per-person connection source and
  resolver already built (see `docs/principal-and-caches-design.md`).
  - [x] The hosted resolver and connector behind `GRIDLINE_IDENTITY=caller`
    (off by default), tested against a fake Snowflake.
  - [ ] Run the probe in a real service *(needs a Snowflake account with
    container services)*.
  - [x] Key the `async` count table by person, and run each background count
    on a connection opened during the person's request so it outlives the
    120-second caller token.
  - [ ] Two people on policy-restricted data see different rows and counts
    *(manual, needs a real account)*.

- [ ] **29. Shared query sessions and caches.** *(L)*
  Move query sessions and the aggregate cache out of process so more than one
  instance can run. Design: `docs/shared-state-design.md` (the aggregate cache
  stays local on purpose).
  - [x] Query sessions as records in a shared repository, with a Snowflake
    table behind `GRIDLINE_SESSION_TABLE`.
  - [x] Export download tickets in the same kind of repository, with a
    Snowflake table behind `GRIDLINE_EXPORT_TABLE`.
  - [ ] Run two instances against a real account *(needs the account)*.

- [ ] **30. Server-side workbooks.** *(L)*
  Save, share read-only, and keep versions of workbooks on the server, with
  autosave. Hosted deployments with caller identity only. Design:
  `docs/workbook-repository-design.md`.
  - [x] Repository and API: create, open, list, save with conflict checks,
    delete to the trash, with a Snowflake table behind
    `GRIDLINE_WORKBOOK_TABLE`.
  - [x] Open from and save to the server in the browser, with autosave and the
    conflict bar.
  - [x] Read-only sharing by name, view-only mode and Save a copy.
  - [x] Version history with restore, and the trash.
  - [ ] Two people share a workbook against a real account *(needs the
    account)*.

- [ ] **31. Staged exports for very large results.** *(L)*
  Snowflake writes files to a controlled stage and the server hands out
  download links, for results beyond a few million rows. Design:
  `docs/staged-exports-design.md` (files go to a stage only the identity that
  ran the query can read).
  - [x] Jobs and API: `COPY INTO` per format, async submit, status, cancel and
    the sweeper, tested against a fake Snowflake.
  - [x] Download from the stage as the running identity, and cleanup.
  - [x] Browser: "Prepare in Snowflake" and the Exports list.
  - [ ] Stage checks and a 100-million-row export against a real account
    *(needs the account)*.
    - Done on 2026-12-09, local mode with a key-pair user and a 5,000,000-row
      table: CSV and Parquet exports (5,000,000 rows each, in 16 and 19
      seconds), downloaded in full with the right size; both exactly in the
      sorted order; cancel (`SYSTEM$CANCEL_QUERY`, then `REMOVE`) and delete;
      all statements ran as the signed-in user.
    - Also on 2026-12-09, a 100,000,000-row table on an X-Small warehouse,
      sorted by the first column, CSV and Parquet started together: the
      result was cut at the 50,000,000-row limit and shown as cut. Both were
      ready about 7 minutes after starting (the two sorted queries took about
      5 minutes in parallel, then the copies took 57 and 113 seconds). The
      CSV was 3.7 GB in one file; the Parquet file was 796 MB in 48 row
      groups, downloaded in 46 seconds, and read back with exactly 50,000,000
      rows in order. Delete removed both.
    - Same table, same day: TSV was cut at 50,000,000 rows and ready in about
      3 minutes (3.7 GB, one file). JSON Lines of 50,000,000 rows failed
      because one file may hold at most 5 GB (Snowflake error 100083) and the
      job showed the plain message that says so and suggests Parquet, fewer
      columns or a filter. A filtered Parquet export (`REGION = 'Central'`)
      had 24,998,278 rows, equal to Snowflake's own count, was not marked as
      cut and was ready in about 90 seconds. Cancelling a CSV export 15
      seconds in, while it was still sorting, removed the job.
    - With the cap raised to 100,000,000 (`GRIDLINE_EXPORT_STAGED_MAX_ROWS`,
      which may now be set up to 1,000,000,000 for large exports only), the
      whole table exported as one 1.59 GB Parquet file in 96 row groups, ready
      about 8 minutes after starting and downloaded in 69 seconds; reading it
      back found all 100,000,000 order ids present, in exact sequence, with
      none missing.
    - Still open: the hosted caller's-rights case (the user stage of a caller,
      and that the service's own role cannot read it).
