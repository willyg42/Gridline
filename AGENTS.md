# Agent Instructions

## Product mission

Build a spreadsheet-first web application for business users exploring very large Snowflake datasets. Familiar grid interaction is the product surface; Snowflake remains the execution engine. Design for governed datasets and billion-row scale without loading complete datasets into the browser or application process.

Do not mention, compare with, or embed the names of other products in source code, documentation, UI copy, tests, commits, or metadata.

## Run modes

- Local-first (default): the binary listens on loopback only and the browser connects to any Snowflake account at runtime, running queries as the signed-in user. Credentials are typed into the local UI, held in server memory, and optionally saved to the operating-system credential store; they are never written to the profile file, logs, or API responses.
- Managed (`APP_DATA_MODE=snowflake`): the connection comes from the environment and cannot be changed from the browser. Hosted deployments use this mode.

## Product principles

- Prioritize spreadsheet interaction: selection, formulas, calculated columns, sorting, filtering, grouping, pivots, charts, and keyboard workflows.
- Keep the browser bounded. It may cache and render small pages, but it must never download or retain an unbounded result set.
- Push projection, predicates, ordering, aggregation, and supported formula evaluation into Snowflake.
- Treat every connected table as an immutable query definition plus an expiring server session. Refresh creates a new session.
- Do not require business users to understand or select technical row keys.
- Preserve worksheet state independently from transient query sessions and page caches.
- Prefer progressive results, visible loading states, cancellation, and actionable errors over a blocked interface.
- Keep governed source tables read-only. Future annotations or writeback must use separate controlled tables and explicit workflows.

## Architecture invariants

- Browser requests contain structured query definitions, never arbitrary SQL.
- The server validates sources, columns, operators, formulas, limits, and identifiers before producing parameterized Snowflake SQL.
- Secrets stay server-side and out of logs, browser storage, repository files, and API responses.
- Query-session IDs, cursors, and query IDs are opaque to the UI.
- Prefer reproducible as-of pages where the governed source supports them, but never obtain snapshot semantics by materializing an unbounded source result.
- Hidden source columns are excluded from the Snowflake projection unless required by a visible calculated expression or internal execution metadata.
- Exact full-table counts are explicit and independently cached; never present the current page or filtered subset as the full table count.
- Runtime query results, session IDs, abort controllers, and caches are not durable workbook data.
- Provider-specific behavior belongs behind interfaces; the grid API must not depend on Snowflake driver internals.

## Implementation guidance

- Use Go for the API and warehouse orchestration. Keep concurrency bounded and propagate request cancellation.
- Keep frontend state scoped to the active connected-table object. Abort stale page, count, and prefetch work on worksheet or query-definition changes.
- Prefer semantic, versioned API types and explicit state transitions over loosely coupled flags.
- Every source must support bounded keyless browsing without requiring a primary key. Use offset paging as the universal compatibility path and optional seek cursors only when an operator has verified a stable dataset key.
- Keep offset requests shallow through bounded caches, prefetching, jump policies, and reusable Snowflake results. Never materialize an unbounded source merely to make paging possible.
- Add lifecycle cleanup for every server-side resource. Expired, cancelled, failed, and evicted sessions must release associated resources.
- Make multi-instance deployment possible: process-local stores are acceptable only as replaceable development adapters, not as the final contract.
- Preserve compatibility only where it does not compromise the target architecture. Clearly label temporary adapters and remove them once their replacement is verified.

## Backend layout

- The repository root is `package main` and holds startup only: environment settings, choosing the provider, and starting the web server or the desktop window.
- `internal/model` has the query definitions, validation and provider interfaces and imports nothing else from Gridline. `internal/snowflake` and `internal/demo` implement those interfaces and import only `model`. `internal/server` is the HTTP API; `internal/desktop` is the native window. The table in `docs/architecture.md` lists what each package holds.
- Keep a test in the package of the code it tests. Tests that need a scripted database use `internal/fakesql`.

## Frontend layout

- `web/app.js` is startup wiring only: it registers the shared actions, calls each module's `register…Events()` and loads the first page. Keep it under 300 lines.
- Feature code lives in native ES modules under `web/app/` (no bundler), each with a matching `*.test.js`. Pure logic and DOM code are separate modules where practical. Input handling is in `grid-events.js` and `toolbar-events.js`; rendering in `grid-render.js` and `page-render.js`; paging and query sessions in `page-loading.js`.
- `web/app/state.js` holds the single state object and `web/app/elements.js` the DOM registry. Classic scripts in `web/*.js` are re-exported by `web/app/globals.js`.
- Modules that would otherwise import each other in a cycle call through `web/app/actions.js`; do not add to it when a direct import works. When moving code, run `node scripts/check-names.mjs` as described in `CONTRIBUTING.md`.

## Working rules

- Read `PLANS.md` and the relevant code before changing architecture.
- Keep status in its one place (the table at the top of `PLANS.md`): check steps off in `docs/improvement-plan.md`, update `docs/current-state.md` when what works changes, add or delete `docs/backlog.md` items, and add a changelog entry as a file in `changes/` (see `changes/README.md`), not an edit to `CHANGELOG.md`. Update `PLANS.md` only when the phase or direction changes.
- Use `rg` for repository search and `apply_patch` for manual file edits.
- Preserve unrelated user changes and never rewrite history or discard work without explicit permission.
- Keep documentation factual about what works now versus what is planned.
- Use concise, user-facing errors; retain detailed provider diagnostics in server logs without leaking credentials or private key material.
- Do not add dependencies unless they materially improve the target architecture and their operational cost is understood.

## Verification and delivery

Before committing a completed chunk:

1. Run `gofmt` on changed Go files.
2. Run `.\scripts\test.ps1`.
3. Run `go vet ./...`.
4. Run `node --check web\app.js` when frontend JavaScript changes.
5. Run `git diff --check` and inspect the final diff.
6. Exercise the affected browser workflow when UI or API behavior changes. `docs/manual-testing.md` says how to test by hand, what to look for, and how features and usability are judged. It also says how to sign in to the standing real-account test connection on the owner's machine (no password needed; read-only; never copy its files into the repository).

Commit each completed, tested chunk and push it to `origin/main`, unless the user asks for a different branch or explicitly says not to push. Use an outcome-focused commit message. Never commit `.env`, private keys, passphrases, credentials, generated caches, or local runtime data.

