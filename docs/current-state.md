# Current Product State

This document separates implemented behavior from production-scale work that remains planned. It should be updated whenever an architectural chunk changes either boundary.

## Implemented now

- The browser receives bounded detail pages of 100, 250, or 500 rows and keeps at most five adjacent pages in its rolling window.
- Detail-grid row and column virtualization bound the rendered DOM. Frozen columns are capped at 12. Group trees are separately bounded by the 500-leaf response limit.
- Keyless Snowflake tables use bounded offset paging. A governed source may opt into seek paging with a verified stable composite key.
- Projection, grouped type-aware filters, sorting, configured search, structured calculated columns, and grouping execute in Snowflake. Filters support editable All/Any groups, text/list/range/blank/relative-date operators, and a separately bounded distinct-value suggestion query.
- Grouped responses contain at most 500 leaf groups. Parent Count, Sum, Min, and Max values are derived only when the leaf response is complete; truncated trees suppress parent summaries rather than presenting partial values as totals.
- Group drill-through creates an independent detail worksheet with inherited structured filters and opens it through the bounded query-session API.
- Pivot definitions persist per worksheet. The Pivot panel supports searchable and draggable fields, collapsible row hierarchies, up to five measures, row-total sorting, Top/Bottom N ranking, numeric value thresholds, per-measure display formatting, bounded CSV export, and drill-through from values and totals.
- The pivot API accepts structured row fields, column fields, measures, and an optional validated row rule. One Snowflake grouping-sets query computes the aggregates and restricts leaf cells to eligible ranked row members before transfer. Independently bounded column and grand totals continue to describe the complete filtered source.
- Worksheets can contain bar, line, and KPI chart objects linked to the active pivot, shown side by side in a dock below the pivot and resizable in width. Chart definitions persist, aggregate results do not, and each render is independently capped at 30 categories and 12 series. Titles, legends, labels, measure selection, editing, deletion, refresh linkage, and mark drill-through are implemented.
- While a search or filter applies, a Matching rows tile counts the rows the current definition selects on request. One exact `COUNT` runs in Snowflake over the same validated search, filters, and calculated columns the grid uses (`POST /api/v1/matching-count`; it refuses a request with no search or filter, which is the full-table count's job). The number is remembered with the definition it counted and discarded when that changes, is shown as a share of the table when the table count is known, gives the filtered result its page total, and never replaces the full-table count. It reuses the per-person aggregate cache.
- Aggregate responses use a bounded five-minute process-local cache independent of detail query sessions.
- Query sessions expire after 30 minutes. Cancellation and expiry stop their active page requests. A full process-local session store rejects new work instead of silently terminating another worksheet. Page caches, prefetches, counts, grouping requests, and stale worksheet requests are bounded or cancellable.
- Workbook state persists in browser storage. Runtime pages, query-session IDs, request controllers, and caches are excluded from serialization.
- Sparse value, formula, and display-format overlays persist per worksheet without modifying the source table. Rectangular paste has an explicit multi-cell preview and atomic validation; range clear, cut, fill, formatting, undo, and redo share a bounded 10,000-cell action model.
- Selected ranges support automatic, number, currency, percentage, date, and plain-text display formats, decimal controls, alignment, mixed-state reporting, and clear formatting. Formats affect only loaded cells and never trigger additional source reads or warehouse execution.
- Cell selections expose a pointer fill handle in all four directions. Formulas translate relative references, compatible numeric and ISO-date pairs extend as a series, and Fill Down/Right shortcuts use the same atomic action history. Fills remain within the loaded bounded window.
- Cell formulas and calculated columns have mode-aware autocomplete, keyboard insertion, signatures, examples, and draft diagnostics. Calculated-column structured references search available columns and continue to compile through the server allowlist; cell formula help explicitly describes its loaded-window boundary.
- Overlays use stable provider row IDs when available. Keyless overlays are scoped to the structured query definition so sorting, filtering, or projection changes cannot reattach them to different rows.
- Snowflake credentials remain server-side. Browser requests contain structured definitions rather than SQL.
- Local deployments support RSA key-pair authentication. Snowpark Container Services deployments instead use the rotating OAuth token mounted by Snowflake; no private key is included in the container image or service specification.
- Browser responses include content-type, framing, permissions, referrer, and content-security headers suitable for the current same-origin application.

## Current deployment boundaries

- Query-session metadata remains process-local. A server restart invalidates query sessions, and multiple API instances do not yet share session state.
- Workbooks are browser-local and do not yet have server-side ownership, sharing, backup, or version history.
- Local runs connect as the person using them (single sign-on, password, key pair, or access token), so Snowflake roles and policies apply directly. A hosted deployment uses one Snowflake service identity for all users, with no end-user authentication or application authorization layer yet.
- The included Snowpark Container Services deployment runs one instance because query sessions and aggregate caches are process-local. `GRIDLINE_APP_ROLE` owns the service and its governed-data access, `SNOWPARK_APP_DEPLOYER` publishes and operates it, and `GRIDLINE_PILOT_USER` grants approved users public-endpoint access through Snowflake authentication.
- Group queries are synchronous and bounded by the server query timeout. Snowflake performs the full aggregate work even though the response is limited; warehouse sizing, clustering, governed aggregate tables, and Snowflake result-cache reuse determine latency.
- The aggregate cache is process-local, has no cross-instance invalidation, and is discarded when the server restarts.
- Hosted exact full-table counts run in one bounded background worker per service instance and persist state, leases, results, failures, and expiry in Snowflake. A short process-local hot cache coalesces status polling, while browsers reveal exact page totals when the durable result is ready. Counts intentionally do not change with worksheet filters, and the current cache has no automatic source-change invalidation before its configured expiry.
- Deep offset navigation on a keyless source is bounded in transfer size but may still require substantial Snowflake work.
- A Data freshness tile shows how old the page on screen is and when the table last changed (INFORMATION_SCHEMA `LAST_ALTERED`, tables only), flagged when it changed after the read. The Compute tile shows the warehouse size and an estimated credit cost for the last query and this session, computed in the browser from query time and the size's published hourly rate (`GET /api/v1/source-info` supplies the size and change time). It counts warehouse time from page loads, groups, pivots, distinct values and counts, excluding cached answers. It is an estimate, not a bill; per-query billing figures from account usage views are not used.
- Export all rows streams the full filtered result as CSV, TSV, JSON Lines, Parquet or Excel (a file-type picker; Parquet writes number columns as DOUBLE and the rest as text, one bounded row group in memory at a time; a workbook is limited to one sheet of 1,048,575 rows) (`POST /api/v1/exports` returns a single-use, two-minute, per-person link; `GET /api/v1/exports/{id}/download` runs the query as that person and streams it). It uses the grid's own definition (source, search, filters, visible columns, calculated columns, sort; a default sort on the first cursor column keeps files reproducible), is capped at 1,000,000 rows and 15 minutes by default (`GRIDLINE_EXPORT_MAX_ROWS` up to 50,000,000 and `GRIDLINE_EXPORT_MAX_MINUTES` change that; results beyond a few million rows need staged warehouse exports, not built), allows one export per person and four overall, and neutralizes formula-like text. It cannot tell the browser a file was truncated after the headers are sent, so truncation is logged; edits typed into the grid are not included. Tickets are process-local.
- Current-view CSV export is browser-generated and therefore limited to the bounded detail window or bounded grouped leaf result. Large exports require an asynchronous staged-export workflow.
- The frontend remains a dependency-free JavaScript application. Its pure formula, workbook, navigation, virtualization, grouping, pivot, and query-session client modules are tested, but the UI coordinator should be migrated incrementally to TypeScript as interaction complexity grows.

## Required before multi-user production

1. Durable shared query-session and workbook repositories.
2. Enterprise identity, authorization, governed dataset policies, and audit events.
3. Per-user and global concurrency limits, queueing, backpressure, and operational metrics.
4. Query tags, workload policies, representative latency budgets, and load tests against production-shaped data.
5. Server-side asynchronous exports and lifecycle cleanup.
6. Automated accessibility, browser, integration, cancellation, and failure-injection coverage.
7. A security review covering authorization, SQL compilation, secrets, exports, browser storage, and dependency maintenance.
