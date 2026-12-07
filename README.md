# Gridline

[![CI](https://github.com/willyg42/Gridline/actions/workflows/ci.yml/badge.svg)](https://github.com/willyg42/Gridline/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

A fast, spreadsheet-shaped exploration layer for very large Snowflake datasets. The browser deliberately stays thin: sorting, filtering, paging, access control, and query execution belong on the server and in Snowflake.

See [PLANS.md](PLANS.md) for the single prioritized product and engineering roadmap.

Gridline is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Snowflake Inc. "Snowflake" is a trademark of Snowflake Inc.

## What works now

- Polished spreadsheet grid with click-and-drag ranges, Shift extension, complete row/column selection, Excel-compatible TSV copy and rectangular paste, range clear, bounded drag-to-fill, Fill Down and Fill Right actions, range number/date/text formatting, decimal and alignment controls, live Count/Sum/Average/Min/Max summaries, keyboard navigation, a name box with direct row/cell/range jumps, guided formula authoring, structured calculated columns, Snowflake-side typed column filters, sorting and column projection, search, paging, worksheet creation, renaming and deletion, persisted column layouts, refresh, and current-view CSV export
- Named connected-table objects with visible source and refresh metadata, forming the foundation for multiple worksheet objects, pivots, and charts
- Expiring query-session API that freezes each worksheet query definition and never transfers an unbounded result set to the browser
- A deterministic demo provider representing 1.24B rows without allocating them
- Embedded frontend, one Go binary, health endpoint, and endpoint tests
- A shared provider boundary with deterministic demo and live Snowflake implementations
- Snowflake service-identity modes using RSA key-pair authentication locally or a rotating Snowflake OAuth token in Snowpark Container Services
- Snowflake-executed pivot tables with row-total sorting, Top/Bottom N ranking, numeric value thresholds, per-measure formatting, accurate independent source totals, and drill-through
- A File menu with New workbook, Open, Save and Save as for `.gridline` workbook files (Ctrl+O, Ctrl+S, Ctrl+Shift+S), or drag a file onto the window to open it; in the desktop app, native dialogs, a Recent list, autosave to the chosen file, and Show in folder
- Export the view as CSV, or export all rows as CSV, TSV, JSON Lines, Parquet or Excel from the File menu, streamed from Snowflake, plus an on-request exact count of the rows the current search and filters select
- Pivot-linked bar, line, and KPI chart objects with measure selection, titles, legends, data labels, drill-through, and persisted widths, shown side by side in a dock below the pivot

## Run it

Download a prebuilt binary for Windows, macOS or Linux from the [releases page](https://github.com/willyg42/Gridline/releases) and run it, or build from source (requires Go 1.26 or later). v0.2.0 shipped without macOS binaries; on macOS, use v0.1.3 or build from source until the next release. macOS binaries are not signed yet, so Gatekeeper may ask you to approve the first launch.

```powershell
.\scripts\run.ps1
```

Gridline starts on `127.0.0.1:8080` and opens your browser. With no configuration it shows the built-in demo dataset. Set `PORT` to change the port, or `GRIDLINE_OPEN_BROWSER=false` to skip opening the browser.

### Desktop app

The release page also offers a native-window build (`gridline-desktop`). It runs the same application in its own window and opens no network port at all. On Windows it uses the WebView2 runtime that ships with Windows 11. Build it yourself with:

```powershell
.\scripts\build-desktop.ps1
```

or, on any platform, `go build -tags desktop,production -o gridline-desktop .` (Linux also needs `libgtk-3-dev` and `libwebkit2gtk-4.1-dev`, plus the `webkit2_41` build tag). On Windows, starting the desktop app registers `.gridline` files for your user account, so double-clicking a workbook opens it (in the window that is already open, if there is one). macOS builds are not signed, so Gatekeeper may ask you to approve the first launch. Single sign-on still opens your normal browser for the identity-provider page.

Run tests:

```powershell
.\scripts\test.ps1
```

The scripts keep Go's cache and workspace settings local to this project, which also avoids conflicts with machine-level Go configuration.

## Connect to your Snowflake account

Click **Connect to Snowflake** in the top bar and enter your account, user, warehouse, and database. No `.env` file or service user is needed: Gridline runs queries as you, so Snowflake's own roles, row access policies, and masking policies apply.

| Sign-in method | What you provide |
| --- | --- |
| Single sign-on | Nothing extra; your browser opens to your identity provider |
| Username and password | Password, plus an MFA passcode if your account requires one |
| Key pair | Path to a PKCS#8 private key file (or paste the PEM) and its passphrase if encrypted |
| Programmatic access token | The token |

- The account can be the bare identifier (`myorg-myaccount`) or the full `https://...snowflakecomputing.com` URL.
- **Remember this connection** saves the non-secret settings to `connections.json` in your user config folder and puts passwords, tokens, and keys in your operating system's credential store (Windows Credential Manager, macOS Keychain, or the Secret Service/KWallet on Linux). Where no credential store exists, settings are saved but secrets are not.
- Each connection keeps its own workbooks. Switching to **Use demo data** or another account never opens worksheets against the wrong tables.
- Row counts default to exact queries that only read data. The background count mode writes to a cache table, so it is off unless you name a table you own.
- Local mode listens only on the loopback interface and rejects requests with an unexpected `Host` or a cross-origin `Origin`, so other machines and other websites cannot use your connection. Set `GRIDLINE_ALLOWED_HOSTS` to add host names (for example behind a local reverse proxy).

### Hosted and container deployments

When `APP_DATA_MODE=snowflake`, the connection comes from `SNOWFLAKE_*` environment variables and the browser cannot change it (the connection button shows "hosted"). This is how the Snowpark Container Services deployment works. `SNOWFLAKE_AUTH_MODE` may be `key_pair`, `password`, `pat`, `external_browser`, or `spcs_oauth`.

1. Register the public RSA key on the Snowflake user and grant its role access only to the intended warehouse, database, schema, and view. A starting template is in [docs/snowflake-setup.sql](docs/snowflake-setup.sql).
2. Keep secrets in a deployment secret store or a protected mounted file. Do not put them in this repository.
3. Copy `.env.example` to `.env`, set `APP_DATA_MODE=snowflake`, and start the app with `.\scripts\run.ps1`.

The app pings Snowflake during startup and exits instead of silently falling back to demo data when live configuration or authentication fails. Containers should set `GRIDLINE_LISTEN_ADDR=0.0.0.0:8080` (the provided Dockerfile does).

Each new worksheet starts with a database, schema, table/view, and column selector populated from Snowflake's accessible `INFORMATION_SCHEMA.TABLES` catalog. `SNOWFLAKE_DATABASE` defines the database users may browse; leave `SNOWFLAKE_SCHEMA` blank to expose all accessible non-system schemas in that database or set it to restrict selection. The grid lazily discovers the selected source's columns only after a source is selected.

Worksheet query sessions fetch only the requested page plus one look-ahead row. Tables and views do not need a primary key: the universal path uses an opaque offset cursor. Operators may optionally set `SNOWFLAKE_CURSOR_COLUMNS` to a verified stable, non-null dataset key to enable seek pagination; use a comma-separated composite key when no single column is unique. The older `SNOWFLAKE_CURSOR_COLUMN` variable remains as a single-column alias. `SNOWFLAKE_SEARCH_COLUMNS` is an explicit comma-separated allowlist; search is disabled when none are configured for a source. For large substring-search workloads, configure Snowflake Search Optimization Service on the governed source rather than widening this list indiscriminately.

The browser offers 100, 250, and 500-row pages. Each worksheet query opens an opaque 30-minute server session that freezes the source, projection, filters, sort, and page size. Its bounded LRU page cache and idle prefetches all reuse that session; Refresh clears the cache and opens a new one. Switching sources or worksheets aborts obsolete page, count, and prefetch requests so late responses cannot overwrite the active grid. Server-side cancellation and session expiry propagate to every in-flight page request. When the bounded process-local session store is full, new sessions receive an actionable capacity response instead of evicting another active worksheet. Column filters provide type-aware text, number, and date operators, including list, range, blank, and relative-date conditions. Conditions can be organized into independently removable All/Any groups and edited from their chips. The server compiles the structured definition into validated, parameterized Snowflake predicates; filter changes start a new session while keeping unrelated cached views isolated by query fingerprint. The filter editor retrieves at most 100 matching distinct values from a separate bounded Snowflake query and never downloads a full column to the browser.

The Columns panel supports search, visibility, drag ordering, resizing, pinning, and restoring the discovered default layout. Layouts persist with the worksheet in the browser's IndexedDB store. The API accepts a URL-encoded JSON `columns` array and projects only those visible fields into returned rows; hidden sort and cursor fields are selected internally only when stable pagination requires them. Lightweight `availableColumns` metadata keeps hidden fields manageable without transferring their row values.

`SNOWFLAKE_COUNT_MODE=async` runs the full source-table `COUNT(*)` in a bounded background worker and stores its state, lease, and exact result in `SNOWFLAKE_COUNT_CACHE_TABLE`. Browsing remains available while the count runs, and every browser reuses the durable result until `SNOWFLAKE_COUNT_CACHE_TTL` expires. `exact` retains the synchronous development adapter, while `off` disables exact counting. `SNOWFLAKE_APPROXIMATE_ROWS` can provide a cheaper estimate when exact counting is disabled. Full-source counts never change with worksheet search or filters and are not presented as filtered-result totals.

Sortable scalar columns use server-side ordering. Every page query returns at most 501 rows. Keyless sources use offset paging; sources with a configured dataset key use seek paging. The grid maintains a rolling five-page data window, renders only the visible row band plus overscan, and prefetches two following bounded pages. Scrolling and Arrow Up/Down cross page boundaries without resetting the viewport; distant pages are evicted and restored on demand so DOM and browser memory stay bounded. Range selection, copying, summaries, row numbers, and formulas remain continuous across the loaded window. Previous/Next controls remain available for explicit navigation.

Wide worksheets are bounded horizontally too: the grid renders nearby columns plus an overscan buffer while keeping frozen columns visible. The Columns panel can freeze the first column, freeze through the active column, or unfreeze all columns. At most 12 columns can be frozen at once so the rendered grid remains responsive on very wide sources.

Pivot creates a worksheet beside the data: it inherits the source, layout, calculated columns, search and filters, and the data worksheet is left as it was. Snowflake performs the aggregation against the filtered source and returns at most 500 leaf cells by default (the Pivot panel's Cell limit raises this to 1,000, 2,000 or 5,000) plus accurate totals. Double-click a cell or use its detail action to open the underlying rows in a new worksheet that inherits the source, layout, calculated columns, search, filters and the selected path.

The Pivot panel provides searchable fields, drag-and-drop row and column wells, pivot filters, up to eight Count, Sum, Average, Min, or Max values with custom display and Show as settings, Top 10 on the first row field, automatic updates as fields change, collapsible row hierarchies, CSV export, and persisted worksheet configuration. One bounded Snowflake grouping-sets query builds the row-by-column result and its accurate row, column, and grand totals without transferring raw source rows. Double-clicking a value or total opens its underlying rows in a new bounded detail worksheet. Identical aggregate definitions can reuse a bounded five-minute application cache independently of detail page sessions.

The name box accepts a row number, cell such as `B1000001`, or range such as `A1000248:C1000255`. Press Ctrl/Cmd+G for the Go To dialog. Direct navigation asks the active query session for only the bounded page containing the destination row, then rebuilds the rolling window around it; it never downloads preceding rows. Explicit deep jumps use Snowflake `OFFSET` under the existing query timeout even when normal paging uses a configured seek key, so keyless and keyed sources share the same behavior. The interface warns that deep offsets may take longer, and Back/Forward location buttons retain up to 50 positions independently for each worksheet.

The versioned workbook schema stores sparse worksheet cells separately from typed worksheet objects. Existing version-1 workbooks migrate automatically into a worksheet containing one connected table anchored at `A1`; formulas, values, layouts, filters, sorts, and source selections are preserved. Runtime page caches and undo history are excluded from durable storage and remain isolated per connected table. Worksheet names are used for current-view CSV filenames.

## Spreadsheet formulas

Press `?` (or Ctrl/Cmd+/) or the ? button for a sheet of every keyboard shortcut. Select a cell and type a value, type `=`, or press `F2` to edit it in the formula bar. Typing a function name opens keyboard-navigable suggestions with signatures, examples, and validation; Tab or Enter inserts the selected suggestion. Cell formulas operate only on loaded worksheet cells. The formula set supports cell references, ranges, parentheses, comparisons, `+`, `-`, `*`, `/`, `^`, `&`, aggregates, conditionals, logical functions, text functions, and basic date functions. Press Enter to commit and Escape to cancel. Paste tabular data with Ctrl/Cmd+V; multi-cell changes show a preview and are validated before any cell changes. Delete or Backspace clears a selected range. Drag the selection's lower-right fill handle in any direction to copy values or formulas; two compatible numeric or ISO-date source values extend as a series. Ctrl/Cmd+D fills down and Ctrl/Cmd+R fills right from the selection's first row or column. Ctrl/Cmd+Z or Ctrl/Cmd+Y undoes or redoes the latest range action. A single action is bounded to 10,000 cells and the loaded worksheet window. Calculated and overlaid values participate in range summaries, TSV copy, and current-page CSV export.

Entered values, formulas, and display formats are sparse, read-only workbook overlays and never update Snowflake source data. They persist with each worksheet without storing result pages. When a governed source supplies a verified stable row key, overlays remain attached to that row across query-definition changes. On keyless sources, overlays are scoped to the current structured query definition so a sort, filter, or projection change cannot attach an edit or format to a different source row. Referenced rows must be present in the rolling loaded window and referenced columns must remain visible; otherwise the cell displays `#REF!`.

Select a cell range to apply automatic, number, currency, percentage, date, or plain-text display formatting. The formatting bar also controls decimal places and left, center, right, or source-default alignment, reports mixed selections, and clears formatting back to source-column behavior. Each formatting command is a single undoable action capped at 10,000 loaded cells. Formatting changes display only; they do not change values, query definitions, or Snowflake execution.

Use **+ Add calculated column** at the right edge of the grid to apply one formula to every result row. Typing `=` suggests supported functions; typing `[` searches available source and calculated columns. Structured references such as `=ROUND([Net sales] / [Transactions], 2)` bind to stable column keys, survive source-column renames, and persist with the connected table. Drafts identify incomplete syntax, unknown columns, and unsupported functions before saving. Calculated columns can be renamed, formatted, hidden, reordered, resized, pinned, copied, exported, sorted, and filtered. The warehouse-executed formula set supports comparisons, `&`, arithmetic, `IF`, `AND`, `OR`, `NOT`, `ROUND`, `ABS`, `COALESCE`, `YEAR`, `MONTH`, `DAY`, `UPPER`, `LOWER`, `TRIM`, `LEFT`, `RIGHT`, `LEN`, and `CONCAT`.

Pivot row rules operate on a selected row-total measure. Users can sort smallest or largest first, keep the Top or Bottom 5, 10, or 25 row members, and apply one numeric threshold before ranking. Snowflake filters eligible row members before returning bounded leaf cells. Column and grand totals remain independent totals for the complete filtered source and are labeled accordingly. Each measure can use automatic, number, currency, or percentage display with zero to six decimal places.

The Chart button creates bar, line, or KPI objects from the active pivot. Bar and line charts use pivot row paths as categories, pivot column paths as series, and one selected measure; KPI charts use the independently computed pivot grand total. Titles, legends, data labels, placement, and size persist with the worksheet. Chart results do not persist: every chart reshapes the current bounded pivot response, refreshes when the pivot refreshes, and renders at most 30 categories and 12 series. Clicking a bar, line point, or KPI opens the existing bounded detail-row workflow.

In Snowflake mode, supported calculated columns compile into validated, parameterized Snowflake expressions. Only visible calculated columns and their query predicates are executed, so values, sorting, and filtering apply to the complete result without downloading source rows into the browser. Formula literals remain bound parameters, column references resolve through discovered metadata, circular dependencies are rejected, and division by zero produces a blank value instead of aborting the page query. Demo mode retains bounded browser evaluation as a local fallback.

Prefer `SNOWFLAKE_PRIVATE_KEY_FILE` plus `SNOWFLAKE_PRIVATE_KEY_PASSPHRASE_FILE` for an encrypted key. Inline key and passphrase variables exist for secret managers that inject environment variables, but environment variables can be more broadly observable on some hosts.

## Deploy inside Snowflake

The repository includes a Linux container image, a Snowpark Container Services specification, account bootstrap SQL, and PowerShell deployment helpers. The container uses Snowflake's mounted OAuth token and does not contain an RSA private key. See [docs/spcs-deployment.md](docs/spcs-deployment.md) for prerequisites, SSO-backed Snowflake CLI setup, least-privilege grants, deployment, status, logs, and cost controls.

The hosted deployment is intentionally pinned to one service instance while query-session state remains process-local. It is suitable for controlled internal evaluation, not yet for multi-instance production use.

## Contributing and license

Contributions are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). Report security issues privately as described in [SECURITY.md](SECURITY.md). Gridline is released under the [Apache License 2.0](LICENSE).

## Scaling contract

“One billion rows” is a query-planning constraint, not a browser-rendering target. This app uses bounded, opaque cursor pages. A production Snowflake provider should:

1. Allow only governed datasets and an allowlist of columns/operators.
2. Compile views into parameterized Snowflake SQL.
3. Support bounded keyless paging for arbitrary sources, use seek pagination where a stable key is available, and never materialize an entire source merely to browse it.
4. Push filters, sorts, joins, and aggregations into Snowflake.
5. Stream or stage large exports instead of passing them through the web process.
6. Cache result metadata and small pages by query fingerprint and Snowflake query ID.
7. Use Snowflake roles, row-access policies, masking policies, and query tags for governance.

See [docs/architecture.md](docs/architecture.md) for the target architecture and [docs/current-state.md](docs/current-state.md) for an explicit account of implemented guarantees and remaining production boundaries.

