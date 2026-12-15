# Review and roadmap

Reviewed 2026-12-14 at `cd6a7b3`: the Go server, the browser code, the UI on
demo data, and the documentation. It was a targeted review, not a line-by-line
audit. Each finding says how it was established.

## Verdict

The foundation is good: bounded pages, structured queries with no SQL from the
browser, Snowflake doing the work, a sound local security guard, broad tests.

It is not yet safe to trust as a spreadsheet for very large data. Three things
can give a person a wrong answer without saying so. Fix those before adding
anything.

## Fix first: wrong or misleading answers

### 1. Pages of a table without a configured key have no guaranteed order

`buildOffsetQueryPlan` (`internal/snowflake/snowflake_pages.go`) runs
`LIMIT ? OFFSET ?` with no `ORDER BY` when the sheet is unsorted, and with no
tie-breaker when it is sorted on a column with repeated values. Snowflake does
not guarantee row order in either case, so rows can repeat or go missing between
pages. This is the default for every table opened from the browser, because a
key can only be set with `SNOWFLAKE_CURSOR_COLUMNS` at startup.

It also undermines edits. Without a key, a row's identity is its position
(`offset:N`). The user guide says a change "can never move an edit onto a
different row"; if order shifts between two queries, it can.

*Established from the code and Snowflake's documented behavior. Not reproduced
on a warehouse.*

Options, in the order I would try them on a real warehouse:

1. Find a key automatically (declared primary or unique keys, verified once for
   uniqueness) and let the person pick one when none is declared.
2. Add `HASH(*)` as the final sort term. Identical rows stay interchangeable;
   the cost on a billion rows must be measured.
3. Serve browsing from one bounded, numbered result (for example the first
   million rows of the current definition), and ask for a sort or filter beyond
   it.

Until then, do not attach typed values to keyless rows, and say on screen that
the order is not fixed.

### 2. Selecting a column totals only the loaded rows, unlabelled

Selecting **Net sales** on the 1,248,395,172-row demo table shows
"Count 250 · Sum 7,360,887.5 · Average 29,443.55". Nothing says these cover 250
rows. A person will read them as the column's totals.

*Reproduced in the running app.*

Ask Snowflake for whole-column figures (column statistics already does most of
this) and show them as "All 1.2B rows". Label anything computed from loaded rows
as such. The same applies to cell formulas, filling, conditional formatting and
top or bottom ranking, which all work on loaded rows only.

### 3. Decimals are rounded to three places by default

`formatNumericValue` uses the browser's default, so `0.00001234` shows as `0`
and `1234.56789` as `1,234.568`. Columns with scale 0 are not affected. Currency
is fixed to US dollars and `en-US`.

*Reproduced with the same formatter in Node.*

Default to the column's declared scale, show the exact value in the formula bar,
and make currency and locale a setting.

## Other findings

### Code and operations

| Finding | Why it matters |
| --- | --- |
| Tests use a fake SQL driver; `devtest/` has not been run against an account | Three bugs reached a real account: dates shown as timestamps, a pivot by month that Snowflake rejected, and a hidden search message |
| The local server has no access token; requests without browser headers are accepted | Another program or user on the same computer could query through a signed-in session (from the code, not tried) |
| Eight Snowflake connections per provider | Pivots, counts and exports can queue behind each other (from the code, not measured) |
| No `QUERY_TAG` on queries | Administrators cannot attribute cost or queries to Gridline or to a sheet |
| The query timeout is a fixed 60 s | A large sort on a small warehouse fails with no way to wait longer |
| Untyped JavaScript with one shared mutable state object | Cross-module changes are only caught by tests; type checking is already on the backlog |
| Some large files (`workbooks.go` 969 lines, `pivot-panel.js` 604) | Split when next touched; not urgent |
| macOS CI jobs are often cancelled with no runner | Slows every merge |

Strengths worth keeping: about as much test code as product code for the browser,
parameterized SQL built from validated names, a loopback guard against DNS
rebinding and cross-site requests, request size limits, and a strict content
security policy.

### UI and design

The grid is clean and calm, and pivot, charts and the trust strip (freshness,
cost, SQL) are real assets. Against what spreadsheet users expect:

| Finding | Established by |
| --- | --- |
| No right-click menu on cells, rows or headers | No `contextmenu` handler in the code |
| Below 920 px the page is cut off | `min-width` in CSS; seen at 800 px |
| No dark mode | No `prefers-color-scheme` rule |
| Most text is 11 px, some 9 to 10 px | Measured in the page |
| The grid has no `grid` role and cells are not focusable | Inspected in the page; screen readers were not tested |
| The pivot builder is a dialog over the data with a separate Update step | Seen; a side panel would show the result while building it |
| Chart text is very small and axis steps are uneven (122.9M, 245.8M) | Seen on demo data |
| The status strip shows internals ("Query demo-fa") and pushes the grid down | Seen at 1366 × 768, where about 17 rows fit |

### Documentation

- `README.md` says double-clicking a `.gridline` file opens it on Windows. The
  project's own desktop checklist records this as **failing**. Fix now.
- "Search over the whole table" now means the first eight text columns locally,
  and search is off in hosted deployments until configured.
- The latest release, v0.2.0, is 49 commits behind `main`, so downloads lack the
  date, export, search and pivot fixes.
- The user guide is clear. `current-state.md` and the changelog have grown into
  long paragraphs that are hard to scan.
- There is no short page on cost, limits and what "all rows" means, which is
  what a data owner asks before allowing the tool.

## Roadmap

Sizes are relative: S, M, L.

### 1. Trustworthy (before anything else)

| Work | Size | Done when |
| --- | --- | --- |
| Stable order and row identity (finding 1) | L | Paging a 100M-row keyless table twice gives identical rows with no repeats or gaps |
| Whole-column totals and honest labels (finding 2) | M | No figure can be mistaken for the whole table |
| Exact number display (finding 3) | S | Displayed values match Snowflake's to the declared scale |
| Tests against a real warehouse on every release | M | A scripted run covers each column type, paging, pivot, export and search |
| Query tag, configurable timeout, progress and cancel | S | Every query is attributable; long ones can be waited for or stopped |
| Correct the README and publish a release | S | Downloads match `main` |

### 2. Feels like a spreadsheet

| Work | Size |
| --- | --- |
| Right-click and header menus: sort, filter, hide, freeze, insert calculated column, statistics | M |
| Filter by ticking values, with counts, from the column header | M |
| Multi-column sort and find next | M |
| Pivot as a docked side panel with a live result | M |
| Readable type scale, narrow-window layout, dark mode, keyboard and screen-reader pass | M |

### 3. Built for big data

This is where Gridline can be better than any grid that loads data.

| Work | Size |
| --- | --- |
| Whole-column formulas computed in Snowflake, such as `=SUM([Net sales])`, in a totals row that follows filters | L |
| Lookups between tables, compiled to joins, with a warning when a key repeats | L |
| A profile strip under each header: blanks, range, distribution | M |
| Row and cost estimate before a heavy query, with a per-session budget | M |
| Choose search columns per table; use search optimization where present | S |
| Saved views shared as links that reopen the same definition | M |

### 4. Teams and governed use

| Work | Size |
| --- | --- |
| Finish per-person identity in hosted mode and verify it with two people under row access and masking policies | L |
| Shared workbooks verified on a real account | M |
| Scheduled refresh and snapshots ("as of month end") | M |
| Annotations and write-back to separate controlled tables | L |
| Use semantic views where a team has defined them, so measures mean the same everywhere | L |
| Questions in plain language that produce an editable pivot, never raw SQL | L |

### 5. Easy to get

| Work | Size |
| --- | --- |
| Signed installers and automatic updates (needs certificates) | L |
| One-command hosted install, then a Snowflake Marketplace app | L |
| Connect by pasting the account URL, with pickers for warehouse, role and database | M |

## What I would not do yet

Real-time co-editing, a large function library or more chart types. None matters
while a page or a total can be wrong.

## Suggested next step

Take findings 2 and 3 and the README fix together: they are small and remove the
easiest ways to be misled. In the same round, measure the three paging options
on a real 100M-row table and pick one. Run the five usability sessions after
phase 1, not before.
