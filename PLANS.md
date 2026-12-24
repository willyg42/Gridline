# Plans

Where Gridline is going and what comes next. Each kind of status lives in one
place:

| What | Where |
|---|---|
| What works today, and its limits | [docs/current-state.md](docs/current-state.md) |
| The ordered next steps, checked off as they land | [docs/improvement-plan.md](docs/improvement-plan.md) |
| Small known gaps, rough edges and ideas | [docs/backlog.md](docs/backlog.md) |
| Proposed features for finance users and spreadsheet power users, with the evidence behind them | [docs/finance-features-plan.md](docs/finance-features-plan.md) |
| Proposed interface design changes, with the evidence behind them | [docs/ui-design-plan.md](docs/ui-design-plan.md) |
| What changed in each release | [CHANGELOG.md](CHANGELOG.md) |
| How it is built | [docs/architecture.md](docs/architecture.md) |
| Finished designs, audits and the old build log | [docs/archive/](docs/archive/) |

## Product outcome

Gridline should become the default spreadsheet surface for business users
exploring governed Snowflake data. It should feel familiar for everyday
analysis while staying responsive, bounded and trustworthy on datasets that
cannot fit in browser or application memory.

The grid is a projection of structured query and workbook definitions.
Snowflake remains the execution engine. No plan may achieve a spreadsheet
interaction by downloading or materializing an unbounded source result.

## How work is prioritized

Rank candidate work by:

1. How often it helps a business user complete a real analysis.
2. Whether it turns one-time exploration into repeatable team usage.
3. Whether it materially improves trust, speed, or spreadsheet familiarity.
4. Whether it removes a blocker to safe multi-user rollout.
5. Whether it creates a reusable platform for several later capabilities.

Prefer the smallest complete workflow that can be measured with users. Do not
build general infrastructure without a named step that needs it.

Current deployments serve small teams. Until adoption or operational evidence
changes that, spreadsheet capability, analytical depth and interaction quality
come before multi-user platform work. Reliability work still moves forward when
it protects data correctness, bounded execution, or an active user workflow.

## Current phase and next steps

Work follows the phases in [docs/improvement-plan.md](docs/improvement-plan.md)
in order. Phases 1 to 3 (protect the work, ship it, look finished) and the parts
of phase 4 (desktop) that need no outside help are done. Phase 5, documentation
and project hygiene, is under way. Steps that wait on something outside the
code are listed there with what they need: a person at the desktop window (7),
usability sessions (13), signing certificates (16) and macOS and Linux machines
(17).

After phase 5 come code structure (phase 6), features (phase 7) and multi-user
hosting (phase 8).

## Later milestones

Larger directions beyond the improvement plan. None is started; each becomes
improvement-plan steps when it is next.

- **Formulas and reusable calculations.** More Snowflake-executed functions,
  chosen from real workflows; a versioned formula syntax tree with stronger type
  inference, date handling, null rules and complexity budgets; named
  calculations reused across worksheets; lineage for calculated columns;
  cross-worksheet references once workbooks have stable server-side identity.
  Browser-authored formulas never become arbitrary SQL.
- **Pivot and chart workspace.** Reusable pivot layouts, slicers that filter
  linked pivots and charts, more chart types and image export.
- **Durable team workbooks.** A server-verified identity (never a
  browser-supplied user id), a versioned workbook repository with a Snowflake
  adapter, autosave, optimistic version checks so concurrent edits conflict
  instead of overwriting, read-only sharing first, and version history. Result
  pages, session ids and caches stay transient.
- **Fast query workflow for teams.** Durable query jobs with queued, running and
  cancelled states; per-person and global concurrency limits with fair
  queueing; a governed dataset registry (default ordering, verified keys, search
  fields, freshness, warehouse policy); durable shared session metadata so
  several instances can run; latency budgets measured on representative
  sources.
- **Governed multi-source analysis.** Approved relationships between datasets, a
  validated join definition with cardinality and cost warnings, and lookup
  expressions that compile to governed joins. Under way: a pivot can be compared
  with a second table (targets, budget). Each table is summarized by its own
  bounded pivot query and the results are matched by field values in the
  browser, with no warehouse join. Approved relationships and governed joins
  are still to come.
- **Asynchronous delivery.** Staged exports written by Snowflake to a controlled
  stage, with progress, expiry, per-person download authorization and audit.
  Under way: on a local run, scheduled exports write a view or pivot, or an
  Excel pack of several (each pivot laid out with its totals, as shown), to a
  folder at a time of day. Delivery to people from a hosted deployment (mail,
  a shared stage) needs its own authorization and is still to come.
- **Controlled writeback.** Annotations and proposed changes in separate
  controlled tables with validation, approvals, concurrency checks and history.
  Ordinary cell edits never change a governed source table.

Work that has no milestone of its own (identity and authorization, query tags
and cost attribution, metrics and traces, accessibility and load tests, security
review, lifecycle cleanup, versioned migrations) goes into the milestone that
first needs it.

### Before multi-user production

1. Durable shared query-session and workbook repositories.
2. Enterprise identity, authorization, governed dataset policies and audit events.
3. Per-person and global concurrency limits, queueing, backpressure and operational metrics.
4. Query tags, workload policies, latency budgets and load tests on production-shaped data.
5. Server-side asynchronous exports and lifecycle cleanup.
6. Automated accessibility, integration, cancellation and failure-injection coverage.
7. A security review covering authorization, SQL compilation, secrets, exports, browser storage and dependencies.

## Success measures

- People answer a recurring business question without rebuilding the workbook.
- A saved workbook opens to a usable grid quickly, with background work visible and cancellable.
- Page, filter, sort, pivot and formula interactions meet agreed latency budgets on representative sources.
- Browser memory and transferred rows stay bounded whatever the table size.
- Shared workbooks never widen a viewer's authorized data.
- Failed or cancelled work leaves no orphaned Snowflake queries, sessions, leases or staged files.
- People increasingly choose Gridline for governed large-data exploration.

## Deliberately later

- Arbitrary source-table editing.
- Macros or general-purpose scripting.
- Unrestricted browser-authored SQL.
- Offline copies of complete Snowflake datasets.
- Feature breadth that does not improve the spreadsheet analysis loop.
