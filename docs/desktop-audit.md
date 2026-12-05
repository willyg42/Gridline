# Desktop app audit

Audit date: 2026-12-04, against `main` at v0.1.3. The goal is to make the
desktop app the default spreadsheet for Snowflake users, with a hosted build
inside Snowflake later from the same code.

## Method and limits

- Read the desktop shell (`desktop.go`, `launch.go`), the connection and
  profile code, and the frontend entry points.
- Ran the browser build locally and walked first run, the demo worksheet, and
  the connection dialog at 1440x900 and at a narrow width.
- **Not verified:** the native desktop window itself (I did not launch the
  Wails build), macOS and Linux builds, and anything needing a real Snowflake
  account beyond what the live tests cover. Items marked *unverified* below
  are inferred from code and should be confirmed on a real desktop build.

## What is already strong

- **Per-person identity for free.** The desktop app signs in as the person
  using it (single sign-on, password, key pair, token), so Snowflake roles,
  row policies and masking apply with no server to run.
- **Nothing listens on the network.** The window serves the app in-process.
- **The scale contract holds.** Bounded pages, server-side filtering, sorting,
  grouping and pivots, exact counts on request, cancellation.
- **Trust signals now exist.** Matching counts, freshness and an estimated cost
  per query and session.
- **Take-away.** Full filtered exports in five formats, streamed to disk.
- **Safety.** Secrets stay out of the profile file, logs and API responses;
  secret scanning guards the repository and releases.

## Findings

Severity: **High** blocks the "default tool" goal for a typical business user;
**Medium** causes friction or doubt; **Low** is polish.

### Install and update

| # | Finding | Severity |
| - | --- | --- |
| I1 | Binaries are unsigned. Windows shows an unknown-publisher warning and macOS Gatekeeper blocks first launch (the README says so). Many companies will not allow either. | High |
| I2 | There is no installer: a zip or tar.gz with a bare executable, no Start menu entry, no file association, no uninstall. | High |
| I3 | No update check or notification. People will stay on old versions and never see fixes. | High |
| I4 | macOS and Linux desktop builds have never been run by a maintainer (`docs/backlog.md`). | Medium |
| I5 | The Windows desktop build needs the WebView2 runtime. Windows 11 has it; older Windows may not and there is no friendly message. *Unverified.* | Medium |

### Desktop shell

| # | Finding | Severity |
| - | --- | --- |
| S1 | The shell is a bare window: no menu bar, no native shortcuts (new window, open, save, quit), no About box, no way to see the version. | Medium |
| S2 | Window size and position are not remembered. *Unverified.* | Low |
| S3 | Downloads (exports, CSV of the view) use browser-style anchor downloads. In a desktop window the person should get a native save dialog with a remembered folder and an "open file / show in folder" affordance after. *Unverified how the window handles them.* | High |
| S4 | Workbooks live in the webview's local storage only. There is no "Save as file", "Open file", recent files, or copy-to-another-machine. Clearing app data loses work. | High |
| S5 | Only one window and one connection at a time. Analysts commonly compare two accounts or two tables side by side. | Medium |
| S6 | No drag-and-drop of a CSV or workbook file, no `gridline://` links, no "open with" association. | Medium |
| S7 | No crash or error report path and no visible log location for support. | Medium |
| S8 | No dark mode, and the UI does not follow the operating system theme. | Medium |

### First run and connecting

| # | Finding | Severity |
| - | --- | --- |
| C1 | *Addressed: a welcome card now leads first run.* First run landed on a demo worksheet picker ("Choose data for this worksheet" for a demo table) with empty status tiles. The first screen does not say what to do or invite connecting. | High |
| C2 | The server already normalizes a pasted account URL (`normalizeAccountIdentifier`), but the form's placeholder only shows `myorg-myaccount`, does not say a URL works, and does not show the normalized value back. Locators with a region (`xy12345.us-east-1`) are passed through unchecked. | Medium |
| C3 | The warehouse field is prefilled with `COMPUTE_WH`, which may not exist for this person. Role is optional but blank, so the default role decides what they see and nothing explains that. | Medium |
| C4 | No "Test connection" with a human-readable diagnosis (wrong account, no warehouse, role lacks usage, SSO popup blocked). Errors surface after Connect. | Medium |
| C5 | *Partly addressed: saved connections are now one-click cards on the welcome card.* Recently opened tables are now listed in the picker; recent worksheets are not. The last connection is now remembered and reopened on launch when it signs in silently. | High |
| C6 | Single sign-on opens the system browser and the person must come back. There is no status ("waiting for your browser…") with a cancel and retry. *Unverified.* | Medium |

### Finding data

| # | Finding | Severity |
| - | --- | --- |
| D1 | *Addressed in part: a search box over every table and view, with recents.* Table selection is three dropdowns (database, schema, table). There is no search across everything the person can see, no favorites, no recents, no description or row count preview. | High |
| D2 | Large catalogs are capped at 1,000 tables per database (`SourcesIn` limit) with no indication when truncated; the new search reports when databases were not covered. | Medium |
| D3 | Column pickers show names and types only: no sample values, no null rate, no distinct count. | Medium |

### Working in the grid

| # | Finding | Severity |
| - | --- | --- |
| G1 | Vertical space: the header, five status tiles, toolbar, connected-table strip and formatting bar left about ten visible rows at 900 px high, and rows are 43 px tall. The grid is the product and should own the screen. *Status tiles are now a single line and rows default to 30 px (about 18 rows at 900 px); the connected-table strip and formatting bar now share one row on wide windows (about 20 rows at 900 px).* | High |
| G2 | Sorting is one column. There is no multi-column sort and no sort from the header menu with a clear indicator of the active sort across columns. | Medium |
| G3 | *Addressed for groups; pivots pending in the UI.* No date bucketing (day, week, month, quarter, year) in groups and pivots, the most common spreadsheet analysis on business data. | High |
| G4 | No conditional formatting, no number-format presets beyond a few, no column statistics bar. | Medium |
| G5 | No find-in-results and no go-to-next-match. The search box filters rows rather than finding a value. | Low |
| G6 | No keyboard shortcut reference and no command palette. Discoverability depends on knowing spreadsheet habits. | Medium |
| G7 | Edits and cell formulas live in the browser only and are not exported or saved with a shareable file (see S4). | High |
| G8 | The pivot is capped at 500 leaf cells and charts at 30 categories, with no way to raise or explain it beyond a banner. | Medium |

### Trust and cost

| # | Finding | Severity |
| - | --- | --- |
| T1 | *Addressed in part: a SQL button shows the statement and query ID.* There was no "show me the SQL" view or query inspector. Data people trust a tool they can verify, and they use the SQL to reproduce results elsewhere. | High |
| T2 | Cost is shown as an estimate per query and session but not per workbook or per day, and there is no warning before an expensive action (a pivot over a billion rows). | Medium |
| T3 | No explanation when a result is a prefix (export row cap, 500-group cap) beyond a toast. | Medium |

### Quality and fit

| # | Finding | Severity |
| - | --- | --- |
| Q1 | The README contained corrupted run and test commands (`.\scripts` followed by a control character). Fixed in this change. | Medium |
| Q2 | Narrow windows (about 800 px) wrap the status tiles into three rows and push the grid off-screen. The desktop minimum width is 980 px, but split-screen use is common. | Medium |
| Q3 | Accessibility has not been audited: screen-reader roles exist but focus order, contrast, reduced motion and high-contrast mode are untested. | Medium |
| Q4 | No automated test drives the real desktop window; the smoke test uses headless Edge or Chrome. | Medium |

## Summary

The engine is ahead of the shell. The product wins when a person can install it
without a warning, connect in under a minute, find their table by typing, work
in a grid that fills the screen, verify what was run, and save or share the
result. Nearly every **High** finding above is shell, onboarding, or workflow
rather than query engine work.

The ranked plan is in [desktop-roadmap.md](desktop-roadmap.md).
