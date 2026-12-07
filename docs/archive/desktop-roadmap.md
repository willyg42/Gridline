# Desktop roadmap: the default spreadsheet for Snowflake users

Ideas, ranked, from the [desktop audit](desktop-audit.md). Nothing here is
built unless marked. Finding ids (I1, C2, G3...) refer to the audit.

## The bet

People who work in Snowflake and think in spreadsheets should open Gridline
instead of exporting to a desktop spreadsheet. That needs four things in order:

1. **Zero friction.** Install without a warning, connect in under a minute,
   find the table by typing.
2. **A grid that owns the screen** and does the things people expect of a
   spreadsheet, at any scale.
3. **Trust.** Every number can be traced to the SQL and the freshness behind it.
4. **A way out and a way to share.** Save, open, export, hand a colleague a file.

Success measures (from the strategy): time from download to first real table
under 3 minutes; share of sessions that end in an export to another
spreadsheet falling; weekly returning users.

## Design rules that keep hosting possible later

The same code must run inside Snowflake without a rewrite.

- **One handler, two shells.** The desktop window and a hosted container both
  serve the same HTTP handler. Never put product logic in the desktop shell;
  the shell only supplies windows, dialogs, files and updates.
- **Identity behind an interface.** Desktop signs in as the person; hosted uses
  the caller's token. Everything above the provider uses `Principal`.
- **Workbooks are documents behind a repository interface.** Desktop stores
  files and local storage; hosted stores them in a Snowflake table or stage.
  The workbook format is the same file either way.
- **Anything a desktop feature needs from the OS goes through a small
  capability interface** (save file, open file, notify, reveal in folder) with
  a browser fallback.

## Tier 1: remove the reasons not to try it

Ranked by impact on adoption.

1. **Connect by pasting what you have** (C2, C3, C4). Accept an account URL,
   locator or `org-account` (the server already normalizes a URL; the form
   should say so and show the result). Warehouse and role become pickers
   filled after connecting, never prefilled guesses. A "Test" step explains
   failures in plain language (account not found, no warehouse, role cannot
   use the warehouse, SSO window closed).
2. **A real start screen** (C1, C5). *Started: a welcome card with saved
   connections as one-click cards, "Connect", and "Explore the demo data".*
   *Also done: the last connection is remembered and reopened on launch when
   it signs in silently (key pair, access token); single sign-on and password
   connections show as a "last used" card.* Recent tables are listed in the picker once connected (the welcome card only shows before connecting, so it does not list them).
3. **Find data by typing** (D1, D2, D3). One search box over every database,
   schema, table and column the person can see, with recents, favorites,
   row-count and last-changed hints, and a column preview with sample values.
   Cache the catalog and refresh in the background. *Started: one search box over
   every table and view in every database, plus recently opened tables.* Next:
   columns in the search, favorites, row-count hints, column preview, cached catalog.
4. **A grid that owns the screen** (G1, Q2). *Started: the status tiles are one
   thin line by default, with a Details toggle (10 to 12 visible rows at 900
   px).* *Done: compact 30 px rows by default with a toggle.* Next: merge the connected-table strip and the
   formatting bar into one toolbar, and target 25 visible rows at 900 px.
5. **Signed installers and updates** (I1, I2, I3). Windows installer (MSI or
   MSIX) with signing, macOS notarized dmg, Linux AppImage or deb; winget,
   Homebrew cask and scoop manifests. Update check against the release feed
   with a visible "Update available" and a one-click restart. This is the
   single biggest gate for company laptops; it needs signing certificates the
   maintainer must obtain.
6. **Real files** (S3, S4, S6). *Done: native save and open dialogs (desktop) with a browser fallback, and `.gridline` workbook files with drag-and-drop open; the native dialogs compile and are covered by Go file tests but have not been exercised in a running window.* *Also done: a Recent menu, autosave to the chosen workbook file, and Show in folder for it (untested in a live window).* Still to do: drag a CSV
   onto the window; "Show in folder" after an export.

## Tier 2: make the grid something people prefer

7. **Date buckets and richer grouping** (G3). Day, week, month, quarter, year
   in groups and pivots, executed as `DATE_TRUNC` in Snowflake. *Done for groups and pivots (picker, drill-through).*
8. **Show the SQL** (T1). A "Query" drawer: the exact parameterized SQL, the
   query id with a copy link to Snowflake's history, timing, bytes scanned,
   and "copy as SQL". *Started: a SQL button shows the statement, query ID, timing and warehouse with Copy; bytes scanned and a link to Snowflake history are not done.* Honors the invariant that the browser never sends SQL;
   this is read-only display of what the server built.
9. **Pivot redesign** (G3, G8). One pivot instead of Group and Pivot, rows-only pivots,
   a field list with auto-placement, live update, Filters well, show values as,
   totals toggles, header sorting, Top N, and a pivot worksheet beside the data.
   Plan and phases in [pivot-redesign.md](pivot-redesign.md); phases 1 (rows-only and columns-only pivots) 2 (Group folded into Pivot) 3 (field checkboxes and a Values settings dialog) 4 (show values as, total switches, label sort) 5 (live update) 6 (pivot filters) 7 (pivot worksheets) and most of 8 (limits and Top N) are done.
10. **Multi-column sort, header menus, column stats** (G2, G4). Sort stack,
   right-click header menu (sort, filter, group, hide, freeze, format), a
   quick profile on a column (distinct, nulls, min/max, top values) computed
   in Snowflake on demand.
11. **Conditional formatting and number-format presets** (G4). Color scales,
    data bars, threshold rules; currency, percent, compact, date presets.
12. **Keyboard and command palette** (G5, G6). `Ctrl+Shift+P` palette for every
    action, a shortcut sheet, find-next in results, Excel-compatible keys.
13. **Raise and explain limits** (G8, T3). Configurable pivot size with a cost
    preview; every truncated result states why and offers the full path
    (export, narrower filter).

## Tier 3: trust, cost and safety

14. **Cost guardrails** (T2). Daily and per-workbook estimates; a confirmation
    before an action expected to scan a very large table; a visible warehouse
    suspend state; optional per-person limits when hosted.
15. **Snapshots and freshness controls.** "Pin this result" (as-of time travel
    where the source supports it), refresh on open, refresh schedule, and a
    diff against the last refresh.
16. **Edits that survive** (G7). Treat grid edits and typed formulas as a
    workbook overlay saved in the file, exported as a separate sheet, and
    promote translatable formula columns to warehouse calculated columns.
    Writeback to a governed table remains an explicit, separate workflow.
17. **Support bundle** (S7). One button collects version, redacted logs and
    environment (never credentials), with a visible log folder.

## Tier 4: power and reach

18. **Natural-language to definition.** "Show West region orders over $1,000
    by month" produces a structured filter and group (never raw SQL from the
    browser), shown for review before it runs. Can use Snowflake's own AI
    functions so data stays in the account.
19. **Multiple windows and connections** (S5). Open a second window on another
    table or account; drag a column between them; compare two result sets.
20. **Charts that match what people paste into decks.** More chart types,
    PNG and SVG export, theme-aware.
21. **Dark mode and accessibility** (S8, Q3). Follow the system theme,
    high-contrast mode, full keyboard operation, screen-reader pass.
22. **Large-export path.** Staged warehouse exports to Parquet or compressed
    CSV with signed download links for results beyond a few million rows
    (see `docs/backlog.md`).

## Hosting inside Snowflake (later)

Same product, packaged differently:

- A Snowflake Native App or container service running the same handler, with
  the caller's identity (see `docs/hosted-identity-spike.md`; the probe is
  deferred until a team needs shared workbooks).
- Workbook repository in a Snowflake table or stage, with sharing by role.
- Central admin view of usage and cost, per-role limits, audit.
- Scheduled refresh and notification to Slack or email.

Desktop stays the default for individual exploration; hosted adds sharing and
governance. Neither path forks the product.

## Order of work

1. This change: audit and roadmap, README command fix, one-line status strip.
2. Done: welcome card with saved connections, thin status bar, compact rows.
   Done: reconnect on launch. Done: table search, recent tables, one-row table and format toolbar. Done: show-the-SQL (basic), date buckets in groups and pivots. Next: the pivot redesign (see below).
3. Catalog search (3) continues with columns, favorites and previews.
4. Pivot redesign phases 1 to 4, then files and native dialogs (6), then installers and updates (5) as soon as a
   signing certificate is available.
5. Everything else by measured demand.
