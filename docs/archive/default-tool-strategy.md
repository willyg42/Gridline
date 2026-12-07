# Becoming the default spreadsheet view for Snowflake

This document answers one question: what would it take for Gridline to be the
first thing a person reaches for when they want to look at, slice and share
Snowflake data as a spreadsheet? It is a proposal to argue with, not a
commitment. It builds on `PLANS.md` (which orders features and backend work)
and `docs/current-state.md` (which says what exists). Where it disagrees with
`PLANS.md` it says so.

Evidence comes from two places: a read of the existing plans and code, and a
hands-on session with the demo dataset (no live Snowflake account was
available, so nothing here is measured against real warehouse latency or cost).
Statements about Snowflake product capabilities are marked **verify** where
they should be checked against current Snowflake documentation before anyone
builds on them.

## 1. The thesis

People default to a tool when four things are true at once:

1. **It is already there.** No install, no setup, no request ticket. Opening it
   is a click from where they already are.
2. **It is trusted.** The numbers match what the data team says, nobody has to
   wonder how stale they are, and it cannot leak what the viewer may not see.
3. **It fits how they work.** Spreadsheet muscle memory carries over, and the
   result can be shared, reopened tomorrow, and taken somewhere else.
4. **It is fast enough not to notice.** Large tables feel like small ones.

Gridline today is strongest on (4) and part of (3): bounded paging, deep
navigation, server-side pivots and calculated columns, and good spreadsheet
selection and editing. It is weakest on (1) and (2), and on the half of (3)
that is about sharing and persistence. The biggest gap is not features; it is
that an analysis cannot leave the person's browser.

## 2. What using the app showed

Observed in the demo dataset (1.24 billion simulated rows):

| Area | Observation | Why it matters for adoption |
| --- | --- | --- |
| Navigation | Name box jump to `A1000000` worked in under two seconds, with correct row labels. | The scale contract holds and feels like a spreadsheet. Keep it. |
| Pivot | Region by Status with totals, row ranking from the panel (and now from the Total header), drill-through to a filtered detail worksheet, all in a couple of seconds. | Analytically capable. Drill-through is a standout. |
| Calculated column | `=[NET_SALES] / [TRANSACTIONS]` validated live and then computed across the full dataset. | Powerful, but the column exists only inside this browser's workbook. |
| Search and filter | Results appear, but nothing says how many rows match. The header tile keeps showing the full-table total. | Users cannot answer "how many?", the most common question. |
| Export | "Export view" produced exactly the 250 rows on screen. | Getting a full result out is a primary reason people use a spreadsheet at all. |
| Persistence | The workbook is a 1 KB blob in browser storage. The address bar never changes. | Nothing can be linked to, handed to a colleague, or recovered on another machine. |
| Connecting | A clear dialog (account, user, sign-in method, warehouse). | Fine for an analyst who knows their account identifier; hard for everyone else. |
| Cost | The UI shows query time and warehouse name only. | Nobody can tell what an exploration costs, which is what makes data teams nervous about opening a tool to everyone. |
| Limits | Pivots stop at 500 leaf cells, charts at 30 categories, sorting is one column, there are no date buckets (month, quarter) in pivots or groups that I could find in the code or UI, and no conditional formatting. | Each is a "can't do my normal thing" moment that sends people back to exporting to a desktop spreadsheet. |

The existing roadmap already contains several of these (durable workbooks,
asynchronous exports, writeback). What it does not do is rank them by what
blocks adoption, and it treats distribution (how people find and open the
tool) as out of scope. That is the main change proposed here.

## 3. Who we are building for

- **The business analyst** lives in a spreadsheet, knows the data by name, and
  wants to explore without writing SQL. Today's best fit.
- **The data-team owner** curates tables and views and worries about cost and
  governance. Needs to say "yes, anyone can open this" and see what it costs.
- **The consumer of an analysis** (a manager, a partner team) who is sent a
  view and only needs to open it, filter it and take a number from it. Does not
  exist as a user today, because nothing can be sent.

The default-tool goal is mostly won or lost with the third persona. A tool
becomes the default when the *recipient* of someone's work can open it in one
click, which pulls everyone else in.

## 4. Target architecture

```text
 Browser (spreadsheet UI, TypeScript, installable)
   │  structured definitions only (never SQL), opaque ids
   ▼
 Edge / identity ── verifies the person, maps to a Snowflake identity
   │
   ▼
 Gridline API (stateless, horizontally scalable)
   ├─ Workbook service ──► workbook repository  (versions, shares, comments)
   ├─ Query service    ──► job and session store (durable, shared)
   ├─ Export service   ──► stage + signed downloads
   ├─ Catalog service  ──► datasets, semantic definitions, descriptions
   └─ Governance       ──► limits, cost attribution, audit
   │
   ▼
 Snowflake: executes every query as, or on behalf of, the viewing person
```

What changes from today, by layer:

**Identity and execution.** Today a local run connects as the person, and a
hosted run connects as one service identity for everyone. For a shared default
tool the viewer's own Snowflake roles must decide what they see. The design
rule: *a shared workbook stores a query definition, never data, and every open
re-executes under the viewer's identity.* Row-access and masking policies then
apply unchanged, and sharing can never widen access. Hosted mode needs a
verified user identity at the edge (**verify**: how container services expose
the calling user, and whether queries can run with the caller's rights or via
OAuth token exchange) and per-user execution, with the single service identity
kept only for shared, non-sensitive metadata.

**State.** Replace the process-local stores with interfaces that already exist
in spirit (query sessions, aggregate cache, counts) backed by durable shared
storage, so API instances are interchangeable. A Snowflake-backed adapter
keeps the dependency list short; whether low-latency session state wants a
hybrid table or a separate small store is a measurement question
(**verify** availability and latency). The rule from `AGENTS.md` stands:
process-local stores stay only as development adapters.

**Workbooks.** A versioned repository holding definitions only (sources,
filters, sorts, formulas, calculated columns, groups, pivots, charts, formats),
with owner, sharing list (Snowflake users and roles, or a link restricted to
people who can already see the data), optimistic concurrency, and bounded
history. The browser's local storage becomes a draft cache, not the system of
record. Every workbook and view has a stable URL.

**Query service.** Durable jobs with progress, cancellation and query tags
that carry user, workbook and worksheet so cost can be attributed. Reuse
Snowflake's own result caching where possible instead of building another
cache. Add an explicit, cancellable "count matching rows" (see section 5) and
as-of reads using time travel so a shared view can say "as of 9:14".

**Export service.** Asynchronous, staged exports (CSV first, then a native
spreadsheet format) with row limits per role, expiry, signed downloads and an
audit record. This is the one place bulk data leaves Snowflake, so it carries
the governance weight.

**Catalog and semantics.** A home screen listing datasets the person can open,
with owners, descriptions, freshness and sample questions. Calculated columns
and pivot measures that prove useful should be promotable into shared,
governed definitions (**verify**: whether Snowflake's semantic views or
metric definitions are the right home) so "average ticket" means one thing.

**Writeback (later).** The spreadsheet is where people type. Controlled
annotations and input columns go to separate writeback tables keyed to the
source, with validation, history and approval, never into governed source
tables (already a roadmap principle).

**Frontend.** The browser code is now small tested modules, which was the
precondition. For a default tool it also needs: TypeScript at the module
boundaries, an accessibility pass (keyboard, screen reader, contrast), a
browser matrix, an offline-tolerant draft cache, and performance budgets
enforced in CI.

**Distribution.** Package for how Snowflake customers actually install things:
a Snowflake-native application (container-service based) that an account admin
installs once and then every permitted user opens from Snowflake, with the
local and desktop builds kept for power users and evaluation (**verify**:
packaging, review and listing requirements). Without this, adoption is limited
by "who can get a container service approved".

## 5. The gaps, ranked by what blocks adoption

1. **Share a view by link.** Durable workbooks with run-as-viewer links
   (section 4). Blocks the recipient persona entirely.
2. **Answer "how many".** (Built: the Matching rows tile and `POST /api/v1/matching-count`.) A matching-row count for the current search and
   filters, on demand and cancellable, shown next to the full-table count.
   This does not violate the bounded-browser rule (it is one server-side
   `COUNT`), and the roadmap already separates it from the unfiltered count.
3. **Get the data out.** (Built, synchronous and capped: "Export all rows" streams the filtered result as CSV; staged asynchronous exports and native spreadsheet files remain.) Full filtered result export, asynchronous and
   governed, plus "copy to a desktop spreadsheet" for what is on screen.
4. **Install and sign-in without ceremony.** Native-app packaging, SSO, a
   dataset home screen, and saved connections.
5. **Show cost and freshness.** (Built as estimates: the Data freshness and Compute tiles. Per-workbook budgets, per-role limits and billed figures remain.) Per-query and per-workbook credit estimates,
   a data-freshness stamp, and per-role limits. This is what lets data teams
   say yes.
6. **Close the "can't do my normal thing" gaps.** Date buckets in pivots and
   groups, multi-column sort, in-grid find, conditional formatting, more pivot and
   chart headroom, larger formula catalog. Rank by what users actually
   reach for first (instrument it, see section 9).
7. **Reusable definitions.** Promote calculated columns and measures to shared
   definitions.
8. **Collaboration and writeback.** Comments, annotations, controlled input
   columns, approvals.

Items 1 to 5 are the core of "default". Items 6 to 8 deepen it.

## 6. Where this changes `PLANS.md`

- Move *durable team workbooks* and *asynchronous delivery* ahead of further
  editing depth, and split "filtered counts" out as a small first step.
- Add a *distribution and identity* workstream, which the current roadmap
  leaves out. The roadmap's reason for deferring multi-user infrastructure
  (small-team deployments) stops being true once the goal is "everyone".
- Add *cost and freshness visibility* as a first-class feature, not an
  operational afterthought.
- Keep the scale contract and the "structured definitions, never SQL" rules
  exactly as they are. Nothing here needs them relaxed.

## 7. Sequencing

Each stage has one exit test that a real person can perform.

**Stage 0: trust and take-away (weeks).** Matching-row counts. Full filtered
export (even synchronous and capped at first). Cost and freshness stamps on
the header. Exit: an analyst filters a table, reads how many rows match, and
downloads all of them, without leaving the tool.

**Stage 1: shareable (one to two months).** Verified identity in hosted mode,
a workbook repository interface with a Snowflake adapter, save, reopen,
duplicate, read-only share by link, run-as-viewer execution, conflict
handling. Exit: person A shares a pivot with person B, who has different
access; B opens it in one click and sees only what B is allowed to see.

**Stage 2: installable (one to two months, parallel with 1).** Native-app
packaging, a dataset home screen, saved connections, SSO. Exit: an account
admin installs it and a user who has never heard of it opens a dataset in
under two minutes.

**Stage 3: durable at scale (one to two months).** Shared durable session and
cache stores, multiple API instances, per-user concurrency limits and
backpressure, query tags and cost attribution, load tests on production-shaped
data. Exit: kill an instance mid-session and the user's grid recovers without
a visible error.

**Stage 4: fluent (continuous, driven by usage data).** The "normal thing"
gaps in section 5, picked by measured demand. Exit: the top ten requested
actions each take no more steps than in a desktop spreadsheet.

**Stage 5: collaborative (after the above).** Comments, annotations,
writeback, reusable definitions. Exit: a team keeps a living input column next
to governed data with a history of who changed what.

Stages 0 to 2 are the minimum to test the thesis with real teams.

## 8. Decisions that need an owner

- **Execution identity in hosted mode.** Per-user execution (preferred,
  inherits governance) versus service identity plus an authorization layer
  (simpler, but duplicates policy). Decide before Stage 1 and verify what the
  platform supports.
- **Where workbook state lives.** Inside the customer's Snowflake account
  (governance-friendly, no new infrastructure to trust) versus a separate
  store. The proposal assumes inside the account.
- **Telemetry.** Usage data is needed to rank stage 4 work but must stay in the
  customer's account and be opt-in; nothing leaves by default.
- **Pricing and support model** if this is more than an open-source project.
  Out of scope here, but it determines how much operational surface is
  acceptable.

## 9. How we will know it is working

- **Adoption:** weekly active people per installed account, and the share who
  open a workbook someone else made (the recipient persona).
- **Retention of work:** saved workbooks reopened a week later.
- **Time to first grid:** from install to a person viewing a dataset, with a
  target of two minutes for someone who has never seen the tool.
- **Trust:** zero known cases of a shared view showing data the viewer could
  not already query; support tickets that say "the numbers don't match".
- **Cost:** median credits per session, and the share of sessions that hit a
  limit.
- **Performance:** p50 and p95 for page, filter, sort, pivot and jump actions
  on representative sources, tracked in CI against a budget.
- **Escape rate:** how often people export to a desktop spreadsheet and why.
  A falling rate in the top reasons is the clearest sign the tool is becoming
  the default.

## 10. Risks

- **Identity is harder than it looks.** If per-user execution is not available
  in the hosted environment, the fallback (service identity plus our own
  policy layer) is a security surface we would own. Spike this first.
- **Cost surprises.** Open exploration on large warehouses can be expensive.
  Without per-user limits and visible cost, data teams will not roll it out.
- **Distribution friction.** The native-app route has review and packaging
  requirements that can dominate the schedule. Start the paperwork early.
- **Scope pull toward a full desktop spreadsheet.** The scale contract is the
  product. Every fluency feature should be justified by usage data, and the
  "deliberately later" list in `PLANS.md` should stay.
- **Single maintainer.** The plan assumes a small team. Stages 0 to 2 are
  sized for that; stages 3 and 5 are where more people are needed.

## 11. Immediate next steps

1. Spike hosted identity and per-user execution (one to two days of reading
   and a throwaway prototype). Everything in Stage 1 depends on the answer.
2. Build matching-row counts (small, high value, no new infrastructure).
3. Design the workbook repository interface and the sharing model in a
   written proposal before code.
4. Sit with three analysts and watch them try a real task. Rank the stage 4
   list from what they stumble on, not from this document.
