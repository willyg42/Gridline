# Architecture

## Product architecture

```text
Browser spreadsheet grid
        │ immutable query definition
        ▼
Go API / policy and session boundary
        │ bounded query + opaque cursor
        ▼
Snowflake virtual warehouse
```

The grid is a projection of a query, not an in-memory workbook. That distinction keeps interaction familiar while preserving warehouse-scale execution.

Every connected table opens an opaque, expiring query session. The session freezes its source, projection, filters, sort, and page size. All page and prefetch requests reuse that session ID, so the browser cannot silently alter the definition midway through traversal. Refresh explicitly starts a new query session. Worksheet persistence stores only the query definition; result pages and session IDs remain transient.

Snowflake pages with bounded queries. Arbitrary tables and views use an opaque offset cursor and do not need a primary key. Sorted, filtered and searched offset pages add the configured key, or a hash of every source column, as the last sort term: each page is its own query, and without it Snowflake places tied or filtered rows differently from one to the next. Unfiltered, unsorted pages are not ordered, because that would sort the whole table for every page. When an application operator has verified a stable dataset key, the provider can instead use range predicates and seek cursors as a performance optimization. Each request transfers only the requested page plus one look-ahead row. Direct row navigation is an explicit bounded offset query within the immutable session definition and existing query timeout; it rebuilds the client window around the returned page instead of walking or materializing preceding pages. The application must not materialize a billion-row result merely to support navigation. Where snapshot consistency is required, prefer an as-of source strategy that preserves bounded page queries.

## Code layout

| Package | Holds | Imports |
| --- | --- | --- |
| `main` (repository root) | Startup only: reads the environment, picks the provider, starts the web server or the desktop window. | everything below |
| `internal/model` | Query definitions, their validation, and the interfaces a provider implements. | nothing from Gridline |
| `internal/snowflake` | The Snowflake provider: SQL generation, paging, pivots, exports, counts. | `model` |
| `internal/demo` | The in-memory sample provider. | `model` |
| `internal/server` | The HTTP API, query sessions, connections and saved profiles, and the embedded page. | `model`, `snowflake`, `demo`, `web` |
| `internal/desktop` | The native window, file dialogs, recent files and the file association. | `server` |
| `internal/fakesql` | A scripted database driver used by tests. | nothing from Gridline |
| `web` | The browser application, embedded in the binary. | — |

`server` reaches providers only through the `model` interfaces, except in
`connections.go`, which opens a Snowflake connection from the connection form and
returns to the demo data on disconnect.

## Snowflake provider

The provider uses the official Snowflake Go driver. Local and conventional server deployments use an RSA key-pair service identity whose credentials stay in the deployment secret store. Snowpark Container Services deployments use the short-lived OAuth token mounted and rotated by Snowflake, so no private key is shipped in the image. The provider validates catalog-selected sources and columns, uses server-side projection, applies query timeouts, and generates opaque offset or seek cursors. It never accepts SQL from the browser. Snowflake query IDs are returned to the UI and request logs retain detailed provider errors while clients receive sanitized failures.

Structured calculated columns are also definitions, never client-authored SQL. The API parses an allowlisted formula grammar, resolves structured references against discovered source metadata or other calculated columns, rejects circular dependencies, and compiles the resulting expression tree to parameterized Snowflake SQL. Visible calculations are projected by Snowflake; calculated sorts and filters reuse the same compiled expression, so they operate over the complete result while each response remains bounded.

The browser formula assistant is a discovery and early-validation layer, not a security boundary. Its mode-aware catalog distinguishes loaded-cell formulas from Snowflake-executed calculated columns, suggests only documented functions and structured columns, and reports incomplete syntax before submission. The server still reparses and validates every calculated expression against its own allowlist before generating SQL.

Filters are structured conditions grouped by an explicit All/Any connective. The server validates operators against discovered column types, binds every user value as a parameter, combines conditions inside each group with `AND` or `OR`, and combines groups with `AND`. The filter editor's value suggestions use a separate structured endpoint that applies the current query predicates and returns at most 100 distinct values with counts. Suggestion queries are cancellable and do not alter or populate the detail-page cache.

Grouped views are rows-only pivots; the former grouping endpoint (`/api/v1/aggregate`) has been removed. The pivot endpoint validates fields, functions, measure columns, filters, and the cell limit before compiling Snowflake SQL. Pivot responses contain at most the requested cell limit (500 by default, up to 25,000, or 100,000 with one or two values) and remain independent from detail-page sessions and caches. The browser may build a collapsible hierarchy from those bounded groups, but it never aggregates unbounded source rows locally.

Pivot drill-through creates another connected-table worksheet rather than expanding raw rows inside the aggregate response. The worksheet inherits the governed source and query definition, adds equality or blank predicates for the selected group path, clears grouping, and opens a normal bounded detail query session. No aggregate response is treated as a raw-row cache.

Pivot requests use a separate structured contract containing row fields, column fields, aggregate measures, and an optional row-total rule. The server compiles leaf cells, row totals, column totals, and the grand total into one validated Snowflake grouping-sets query. When a rule is present, an eligible-row CTE applies an allowlisted numeric threshold, orders one selected measure, and bounds Top/Bottom membership before leaf cells leave Snowflake. Column and grand totals remain independent totals over the complete filtered source. Each grouping level is independently bounded before the response is split into the pivot result contract. The browser reshapes only this bounded response into a matrix, applies display-only measure formats, and persists the definition rather than the result. Value drill-through combines the row and column paths into structured filters for a new detail worksheet. Chart objects reference the connected table by stable ID and reshape the same transient pivot response; they never own raw rows or aggregate result pages. Chart rendering adds an independent 30-category and 12-series bound, while mark drill-through reuses the pivot path workflow. Aggregate results use a bounded five-minute process-local cache that is separate from detail query sessions; ranked results currently bypass that cache to prevent rule collisions. A durable shared cache remains a deployment concern.

This shared identity is an initial deployment boundary. A later end-user SSO layer can map people and groups to governed datasets without changing the grid protocol. Snowflake row-access and masking policies should still be attached to the service role's governed views.

The initial Snowpark Container Services package runs one service instance behind a public Snowflake-authenticated endpoint. `GRIDLINE_APP_ROLE` creates and owns the service because service ownership cannot be transferred; its least-privilege grants define the governed catalog and the SQL execution boundary. `SNOWPARK_APP_DEPLOYER` can publish images and operate or upgrade the service without receiving governed-data access. `GRIDLINE_PILOT_USER` grants approved users endpoint access without deployment or runtime privileges. Multi-instance service deployment is deferred until query sessions and caches use durable shared repositories.

Example optimized seek-pagination shape for a source with a verified key:

```sql
SELECT order_id, business_date, region, restaurant, net_sales
FROM governed.analytics.restaurant_performance
WHERE (business_date, order_id) < (?, ?)
ORDER BY business_date DESC, order_id DESC
LIMIT ?;
```

For arbitrary sorting that cannot use an efficient access path, keep the query cancellable and surface progress, but do not materialize an unbounded result merely to enable paging. Governed datasets should define optimized default orderings, and the UI should identify expensive sorts before running them. Exact full-source counts run independently in a bounded background worker. A Snowflake cache table persists queued, running, ready, and failed states with expiring leases and exact results, allowing browsers and future service instances to reuse the result without blocking first paint. A short process-local status cache collapses concurrent browser polls for the same source without becoming the durable record. Filtered-result counts remain a separate concern. Free-text search is configuration-gated and should be backed by Snowflake Search Optimization Service where substring search is required at scale.

Each browser worksheet is a versioned container for sparse local cells and typed objects. A connected-table object owns its Snowflake source, anchor, layout, query view, sparse value, formula, and display-format overlays, calculated-column definitions, and transient runtime cache. Chart objects store only their source-object reference, presentation configuration, and card width (older saved positions are ignored); their pivot matrix remains transient. Paste, clear, fill, formatting, undo, and redo operate as atomic actions capped at 10,000 cells; action history is runtime-only. Formatting is evaluated only for the loaded selection and never requests source rows or changes warehouse execution. Pointer fill is restricted to the loaded bounded window, translates relative formula references, and derives numeric or ISO-date series from a bounded source range. Existing workbooks migrate into this model with one connected table anchored at `A1`, while runtime query and chart results are deliberately excluded from browser storage.

Each connected table owns an isolated bounded page cache, query session, and request generation. Source, filter, sort, projection, or worksheet changes invalidate the session and abort obsolete requests; an idle task prefetches subsequent pages through the same session. Refresh clears the bounded cache and opens a new session. The browser may retain a rolling window of up to five bounded pages, while row and column virtualization render only the visible bands plus overscan. Delegated grid events avoid one listener per cell. Overlay records bind to column keys and stable row IDs when the provider supplies a verified key. On the universal keyless path, offset-position identities include the structured query-definition fingerprint; changing the definition isolates old overlays rather than risking their display on different rows.

Query sessions are records (owner, definition, lifetime, cancelled or not) in a `model.QuerySessionRepository`: in the server process by default, or a Snowflake table when `GRIDLINE_SESSION_TABLE` is set, so any instance can serve any session's pages with the requester's own provider. Only the page requests running in an instance are local to it. The in-memory store rejects new sessions at its bounded capacity instead of evicting active work, and cancellation, close or expiry stops active page requests (on another instance, within the two-second read cache). See `docs/shared-state-design.md`. Leases, per-user concurrency controls, aggregate cache, identity layer, and server-owned workbooks listed under "Before multi-user production" in `PLANS.md` remain required for multi-user production. See `docs/current-state.md` for the maintained boundary between current guarantees and planned infrastructure.

## Running with a fixed connection (managed mode)

By default Gridline is local-first: it listens on the loopback interface only,
and each person connects to their own Snowflake account from the browser. It
rejects requests with an unexpected `Host` or a cross-origin `Origin`, so other
machines and websites cannot use that connection; `GRIDLINE_ALLOWED_HOSTS` adds
host names (for example behind a local reverse proxy). `PORT` changes the port
and `GRIDLINE_OPEN_BROWSER=false` skips opening a browser. One local server runs
per configuration folder; `-background` starts it without a browser, and
`GRIDLINE_SIGN_IN_FOLDER` has a test server write its start-at-sign-in entry to
that folder instead of the system's place.

With `APP_DATA_MODE=snowflake` the connection comes from `SNOWFLAKE_*`
environment variables and the browser cannot change it (the connection button
shows "hosted"). This is how the Snowpark Container Services deployment works
(see [spcs-deployment.md](spcs-deployment.md)). `SNOWFLAKE_AUTH_MODE` may be
`key_pair`, `password`, `pat`, `external_browser` or `spcs_oauth`.

1. Register the public RSA key on the Snowflake user and grant its role access
   only to the intended warehouse, database, schema and view. A starting
   template is in [snowflake-setup.sql](snowflake-setup.sql).
2. Keep secrets in a deployment secret store or a protected mounted file, never
   in the repository. Prefer `SNOWFLAKE_PRIVATE_KEY_FILE` with
   `SNOWFLAKE_PRIVATE_KEY_PASSPHRASE_FILE` for an encrypted key; the inline key
   and passphrase variables exist for secret managers that inject environment
   variables, which can be more widely observable on some hosts.
3. Copy `.env.example` to `.env`, set `APP_DATA_MODE=snowflake`, and start the
   app with `.scripts
un.ps1`.

The app pings Snowflake at startup and exits rather than silently falling back
to demo data when configuration or authentication fails. Containers set
`GRIDLINE_LISTEN_ADDR=0.0.0.0:8080` (the Dockerfile does).

### Provider settings

- `SNOWFLAKE_DATABASE` is the database people may browse. Leave
  `SNOWFLAKE_SCHEMA` blank to expose every accessible non-system schema in it,
  or set it to restrict the choice. Columns are discovered only once a source is
  chosen.
- `SNOWFLAKE_CURSOR_COLUMNS` names a verified stable, non-null dataset key
  (comma-separated when composite) to switch from offset paging to seek paging.
  `SNOWFLAKE_CURSOR_COLUMN` remains as a single-column alias.
- `SNOWFLAKE_SEARCH_COLUMNS` is the allowlist of searchable columns; search is
  off for a source with none. `auto` searches the table's text columns, at
  most eight. A connection typed into the local UI uses `auto`; a hosted
  deployment keeps search off until an operator sets the list. A request may
  name its own `searchColumns` (up to 16, from the table's searchable columns;
  unknown or unsearchable names are ignored, and none means the default list).
  The choice never widens search on a source where it is off. For substring search at scale, use Snowflake
  Search Optimization Service on the governed source rather than widening the
  list.
- `SNOWFLAKE_COUNT_MODE`: `exact` (default) runs a read-only `COUNT(*)` of the
  table; `async` runs it in a bounded background worker and keeps its state,
  lease and result in `SNOWFLAKE_COUNT_CACHE_TABLE` (a table you own) until
  `SNOWFLAKE_COUNT_CACHE_TTL`; `off` disables exact counts, and
  `SNOWFLAKE_APPROXIMATE_ROWS` can supply an estimate instead. Full-table counts
  never change with search or filters.
- `GRIDLINE_QUERY_TIMEOUT_SECONDS` sets how long a page, count, pivot or
  statistic query may run before it is cancelled (60 by default; 10 to 1,800).
  A large sort on a small warehouse may need more.
- `GRIDLINE_STATEMENT_TIMEOUT_SECONDS` is the longest Snowflake itself lets
  any one Gridline statement run (an hour by default, or the export limit
  plus a minute if `GRIDLINE_EXPORT_MAX_MINUTES` is longer; 60 to 172,800).
  It is a backstop on warehouse spend: Snowflake stops the statement even if
  Gridline has gone away. Snowflake keeps the lower of this and the
  warehouse's own limit. Every statement is also tagged `gridline`
  (`QUERY_TAG`), so its queries and their cost can be found in the
  account's query history.
- `GRIDLINE_SORTED_RESULT_REUSE=off` stops a sorted query session from saving
  one numbered Snowflake result on its first deep read (on by default; see
  [deep-jump-design.md](deep-jump-design.md)).
- `GRIDLINE_EXPORT_MAX_ROWS` and `GRIDLINE_EXPORT_MAX_MINUTES` raise the
  export limits (1,000,000 rows and 15 minutes by default).
- `GRIDLINE_EXPORT_STAGED=on` turns on large exports that Snowflake writes in
  the background (off by default; see `docs/staged-exports-design.md`).
  `GRIDLINE_EXPORT_STAGED_MAX_ROWS` (default 50,000,000, most 1,000,000,000) and
  `GRIDLINE_EXPORT_STAGED_MAX_MINUTES` (default 60) limit them. Jobs are kept
  in memory, or in `<GRIDLINE_EXPORT_TABLE>_JOBS` when that table is set.
  Downloads pass through a temporary copy under the system's temporary
  folder (`gridline-downloads`), so each instance needs disk space for up to
  four files of at most 5 GB at once.

### Saved connections

In local mode, **Remember this connection** saves the non-secret settings to
`connections.json` in the user config folder and puts passwords, tokens and
keys in the operating system's password store (Windows Credential Manager,
macOS Keychain, or the Secret Service or KWallet on Linux). Where none exists,
settings are saved but secrets are not.

## Scaling contract

"One billion rows" is a query-planning constraint, not a browser-rendering
target. A production provider should:

1. Allow only governed datasets and an allowlist of columns and operators.
2. Compile views into parameterized Snowflake SQL.
3. Support bounded keyless paging for any source, use seek pagination where a
   stable key exists, and never materialize a whole source merely to browse it.
4. Push filters, sorts, joins and aggregations into Snowflake.
5. Stream or stage large exports instead of passing them through the web process.
6. Cache result metadata and small pages by query fingerprint and Snowflake query ID.
7. Use Snowflake roles, row-access policies, masking policies and query tags for governance.

## Scale stages

### Stage 1 — read-only exploration

- Governed dataset catalog
- Server-side filter/sort/group
- Saved views and shareable query definitions
- SSO, RBAC, query cancellation, audit tags
- Virtualized columns and rows in the browser

### Stage 2 — analysis

- Pivot/group summaries computed in Snowflake
- Formula columns compiled to a safe expression AST
- Charts over aggregated result sets
- Async exports to a Snowflake stage or object storage

### Stage 3 — controlled writeback

- Separate draft/annotation tables keyed by stable row IDs
- Optimistic concurrency and approval workflows
- Never mutate governed source tables from arbitrary grid edits

## Technology direction

Go is a good API layer here because it provides predictable memory use, strong concurrency, straightforward streaming, and simple deployment. The dependency-free MVP client keeps the initial surface small. When grid behavior outgrows it, migrate the client to TypeScript with a virtualized grid engine while preserving the same API contract.

