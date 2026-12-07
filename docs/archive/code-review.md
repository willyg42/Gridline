# Code review findings

A review of the codebase for correctness, simplification, performance, and developer tooling. Each item has a status; the ones marked done link to the change that completed them.

## Already done (PR #7)

- [x] Fix vulnerable dependencies (`govulncheck` clean).
- [x] Live-reload dev mode (`GRIDLINE_WEB_DIR`, `scripts/dev.ps1`).
- [x] `staticcheck` in CI and `scripts/test.ps1`; weekly `govulncheck` workflow; `.editorconfig`.

## Open items

### 1. Search and filter wildcards are not escaped (correctness)

`ILIKE` is used for the search box and for the "contains", "starts with", and "ends with" filters, but user text is bound as the pattern without escaping `%` and `_`. Searching for `50%` or `a_b` matches more than the user typed. The same predicate string is also copy-pasted about ten times across `snowflake.go`, `aggregates.go`, `pivot_snowflake.go`, and `distinct_values.go`.

- [x] Add one helper that escapes `%`, `_`, and the escape character, and one that builds the multi-column search predicate.
- [x] Use an `ESCAPE` character that needs no backslash handling in Snowflake string literals.
- [x] Replace every copy with the helpers and add SQL-plan tests for special characters.

Also fixed along the way: the distinct-values query bound its placeholders in a different order than they appear in the SQL when a calculated column had parameters.

### 2. The seek-pagination query cannot be unit-tested (maintainability)

`queryCurrent` in `snowflake.go` is about 170 lines that build SQL and scan rows together, and it re-scans the key columns for every row. The offset path already separates a tested plan builder from execution.

- [x] Extract `buildSeekQueryPlan` so SQL and arguments can be tested without Snowflake.
- [x] Precompute column-index lookups once instead of nested per-row loops.
- [x] Share the row-scanning code between the seek and offset paths.

### 3. Test coverage is 59.6% (confidence)

Untested: the Snowflake pivot, aggregate, and distinct-values execution paths, the exact-count repository (claim, complete, fail), and saved-connection storage handlers.

- [x] Add a small fake `database/sql` driver so executor paths run in tests without Snowflake.
- [x] Cover the pivot, aggregate, distinct-values, and exact-count repository paths with it.
- [x] Cover the connection-profile and database-list handlers.

Statement coverage went from 59.6% to 71.6%. What remains uncovered is mostly operating-system code (the keychain, opening a browser, `main`).

### 4. Everything is one flat package (structure)

`main.go` was 957 lines (now 131: startup only; `types.go`, `demo.go`, `handlers.go`, and `filters.go` hold the rest) and mixes the demo provider, shared types, HTTP handlers, filter validation, and `main`.

- [x] Move the shared types and provider interfaces to `types.go`.
- [x] Move the demo provider to `demo.go`.
- [x] Move HTTP handlers and request parsing to `handlers.go`, leaving `main.go` as startup only.
- [ ] Later: split into `internal/` packages once the seams are clear.

### 5. Frontend plumbing (frontend)

`web/app.js` was about 4,900 lines (now startup wiring only; feature code is in ES modules under `web/app/`). Its nine `fetch` calls repeat the same error handling, and `index.html` carries 15 hand-maintained `?v=` cache-busting tags.

- [x] Add one `api` helper (`web/api-client.js`, tested) for fetch, status check, and error extraction; it also copes with non-JSON error bodies the old code crashed on.
- [x] Generate cache-busting from content hashes at serve time and drop the manual tags (`webassets.go`; assets are now cached immutably).
- [x] Syntax-check every script in `web/`, not just `app.js`.
- [x] Split `app.js` into ES modules and test the UI coordinator. Planned in [frontend-modularization.md](frontend-modularization.md).

### 6. Unused legacy endpoint (simplification)

`GET /api/v1/query` is not used by the frontend; query sessions replaced it.

- [x] Removed the handler, its route, and the `parseFilters` / `parseRequestedColumns` helpers (which duplicated the filter checks in `validateQuerySpec`). The tests that used it now go through query sessions, and one test asserts the endpoint is gone.

## Not planned

- Replacing the Snowflake-pushdown design with a local engine. See the DuckDB discussion: local-file support behind a build tag is the only part worth considering, and it needs a SQL dialect layer first.
