# Interface design plan

A plan, not a description of what works today (that is
[current-state.md](current-state.md)). It turns research on interface design for
productivity and spreadsheet applications into an ordered set of changes to
Gridline's grid, formula bar, pivots, charts, panels and dialogs. Status:
**proposed**, 2026-12-21. When a step is accepted it moves into
[improvement-plan.md](improvement-plan.md); small gaps go in
[backlog.md](backlog.md).

## What the research says, and how far to trust it

The research drew on published design-system guidance, usability research,
web accessibility standards and their support data, typography and
data-visualization references, and practitioner essays. The full report names
other products, so it is kept outside this repository. What matters for the
plan:

- **Density is value per second, not rows per screen.** Response-time research
  that has held for decades puts direct manipulation under 0.1 s, unbroken
  flow under about 1 s, and lost attention near 10 s. Tools that experts call
  fast are dense *and* instant. Design systems express density as a short
  ladder of row heights (for example 24, 32, 40 px) with headers and toolbars
  that step with it, and warn against shrinking text just to fit more.
- **Calm comes from restraint and systems.** Interfaces described as calm or
  crafted use a neutral palette with one restrained accent, generate colours
  from a few inputs in a perceptual colour space, keep one spacing and type
  scale, and cut chrome so the data is the highest-contrast thing on screen.
  Icons need visible labels; few are universal.
- **State must always be visible.** Usability guidance on data tables asks for
  clear indicators of active filters and hidden columns, a human-readable first
  column, frozen headers, a non-drag way to reorder, and side panels rather
  than modals for deep editing, so the data stays in view.
- **Slow work must be visible, interruptible and labelled.** Show nothing under
  about a second; a local indicator from 1 to 10 s; past 10 s, progress and a
  clear way to stop. Query progress estimates can be off by up to 30 times the
  running time, so elapsed time and observed facts beat a confident estimate.
  A blank cell that might be empty, NULL or not yet loaded misleads; so does a
  count that does not say whether it is loaded, estimated or exact.
- **Keyboard-first means one model and one command list.** The standard grid
  keyboard model (one tab stop, arrows, Enter or F2 to edit, Escape to leave)
  is what experienced users expect. Discoverability of power features rests on
  one command registry feeding the toolbar, context menus and a command
  palette, each showing the same names and shortcuts, with labels correct for
  the operating system.
- **Errors are normal in spreadsheets.** Audits find errors in most operational
  spreadsheets (88 to 94 percent in the studies found), so verification aids
  matter: a small marker on a suspect cell with an explanation on demand, error
  messages that name the problem and the fix and keep the user's input, undo
  instead of confirmation, and a reason for every unavailable command.
- **Accessibility needs testing, not only markup.** Web accessibility standards
  ask for 3:1 contrast on focus and selection, focus that is never hidden by
  frozen headers, a single-pointer alternative to every drag, and status
  messages announced without moving focus. Screen-reader support for very
  large virtualized grids is unreliable: the row-count attribute meets only a
  minority of support expectations across reader and browser pairs.

**Where the evidence is thin, stated plainly:** no study measures the
productivity effect of compact against comfortable rows, how to word estimated
and exact counts or truncation notices, or how much a command palette raises
shortcut use. There is no sourced rule for styling subtotal rows or for side
panel widths. "Calm" and "crafted" rest on practitioner essays, not
experiments. Each step below says whether it is backed by evidence or is
inference.

## What already exists, and what does not

Checked against the code on 2026-12-21.

Already in place: colours defined as custom properties with a dark theme that
follows the system or a manual toggle; reduced-motion and forced-colours
support; visible focus rings; two row densities (30 px compact by default,
43 px comfortable); tabular figures and right alignment for numbers, currency
and percentages; a 2 px active-cell outline, a range fill and highlighted
headers for the selection; light gridlines, a sticky header row, a sticky row
number column and pinned columns; filter chips; counts labelled as estimates
(~N) or exact with their time; a status bar summary labelled "Loaded rows
only"; function suggestions and a signature card in the formula bar;
plain-language explanations of formula errors on hover; a keyboard shortcut
sheet (? or Ctrl+/) with operating-system-correct labels in the File menu; one
undo stack with toasts and no browser confirmation prompts; grand-total and
subtotal switches in pivots; bar charts by default with a zero baseline and a
note when only the first categories are shown.

Missing or partial:

- A NULL, an empty text and a cell not yet loaded all render as a blank cell.
- Loading covers the whole grid with an overlay; it has no Cancel button and
  shows elapsed time only after the query finishes. Escape cancels only a
  Go to jump.
- A query returning no rows says "No rows" without listing the filters that
  caused it or offering to clear them.
- Sorting shows only as arrows in the header; hidden columns show only as an
  "N of M columns" count, with no marker where they were.
- Headers of number columns stay left-aligned over right-aligned values.
- There is no command palette or command registry, and toolbar tooltips do not
  show shortcuts. Two toolbar buttons are icons only, one without an
  accessible name.
- About 65 places disable a control without saying why.
- (Closed by steps 5 and 8 and the v0.101.0 spacing scale.) Colour tokens
  were named after their hex values rather than their role, a few literal
  colours remained in rules, the chart palette was hard-coded, there was no
  spacing scale, and grid text was 11 px.
- (Closed by step 6, apart from the screen-reader pass.) The grid was a plain
  table without grid roles; its row-count attribute was the loaded rows, its
  row index was relative to the page, and the active cell was not exposed.
- (Closed by step 10.) The scrollbar spanned only the rolling window of loaded
  pages, so its thumb did not show where the user was in the whole table, and
  Ctrl+End went to the last loaded row.
- References in a formula are not coloured; error cells have no corner marker.
- (Closed by step 8.) Pivots offered no compact or tabular layout choice and no top or bottom
  subtotals; moving a field between areas needed a drag or a tick.
- (Closed by step 8.) Charts had no "view as table" alternative.
- (Closed by step 9.) About twenty dialogs were modal, including chart,
  calculated column and pivot value settings, which hid the data they describe.

## Principles for this work

1. Nothing here may weaken the invariants in [AGENTS.md](../AGENTS.md): the
   browser stays bounded, work runs in Snowflake, and no change may fetch more
   rows than the screen needs.
2. Split the interface into two layers. The **instant layer** (selection,
   navigation, editing, formatting of loaded values) answers within 100 ms and
   never shows a loading state. The **warehouse layer** (pages, counts,
   calculated columns, pivots, charts) may be pending, stale, estimated or
   truncated, and always says which.
3. Every state has its own look and words: loaded, pending, stale, NULL,
   empty, estimated, exact, truncated and sampled are never merged.
4. One system, not screen-by-screen polish: one set of role-named colour and
   spacing tokens, one command registry, one undo stack, one vocabulary of
   state labels.
5. Keyboard and pointer reach everything; every drag has a menu path.
6. Familiar conventions win over novelty: where experienced spreadsheet users
   have a strong expectation, match it.

## Order of work

### Step 1: honest states *(M, evidence for the rules, inference for the wording)* *(built, v0.93.0: a NULL reads "null", the status keeps the rows in view with elapsed time and Cancel or Escape, and an empty result lists its search and filters. Cells not yet loaded are never drawn: the grid loads by whole pages with a loading row at the edge, so no placeholder band was needed. The step name of the long wait is not shown yet.)*

1. Render NULL as a muted "null" marker (or an empty-set symbol, decided in
   the step), an empty text as blank, and a cell not yet loaded as a muted
   placeholder band, so the three never look alike. Copy and export keep their
   current values.
2. Replace the whole-grid overlay with a local indicator: keep the current page
   visible and marked stale for the first second, then a non-blocking bar over
   the grid with the elapsed time ticking and a **Cancel** button bound to
   Escape. After ten seconds the bar names the step ("Counting rows",
   "Building pivot") and the rows received so far. No percentage unless the
   warehouse reports one.
3. A query with no rows lists the active filters and search with **Clear all**
   and per-filter remove buttons.
4. Done when: a smoke step tells NULL, empty and pending cells apart; a slow
   query can be cancelled by button and by Escape with the previous page left
   intact; the zero-row state clears filters in one click.

### Step 2: visible state *(S, evidence-backed)* *(built, v0.94.0: sort chips that reverse or remove a key, a hidden-column notch that names and restores them, a hidden count, and right-aligned number headings)*

1. Sorts appear as chips next to the filter chips (field, direction, order),
   removable one at a time.
2. A hidden column leaves a thin marker between its neighbours' headers that
   shows the hidden names on hover and unhides on click; the toolbar count
   reads "3 hidden".
3. Number, currency and percent headers align right over their values.
4. Done when: a smoke step finds each indicator, and clicking it reverses the
   state it shows.

### Step 3: one command registry and a command palette *(L, practitioner consensus)* *(built in v0.97.0 on Ctrl+Shift+P, which a real key press reaches in a Chromium-based browser; the registry drives the palette, the shortcut cross-check and tooltip shortcuts, but menus and toolbars are not yet generated from it)*

1. A registry of every user action (id, name, synonyms, shortcut, when it is
   available and why not), used by the toolbar, menus, context menus and the
   shortcut sheet, so names and shortcuts cannot drift.
2. A command palette that searches the registry with forgiving matching and
   recent commands first, shows each shortcut, and returns focus to where the
   user was. Its shortcut is a decision below.
3. Toolbar tooltips show the shortcut; icon-only buttons get visible or
   accessible names; single-key shortcuts stay off while typing.
4. Done when: every command in menus and toolbars comes from the registry, a
   test fails if a shortcut listed in the sheet has no command, and the palette
   runs any command by keyboard alone.

### Step 4: say why a control is unavailable *(S, evidence-backed)* *(built, v0.95.0, before the registry of Step 3: every disabled site sets a reason through one helper)*

Unavailable controls stay focusable (`aria-disabled`) and show their reason
in a tooltip and on activation, for example "Connect to Snowflake to open a
worksheet". The registry from Step 3 supplies the reasons; this step can start
earlier for the most-used controls. Done when no control is disabled without
a reason.

### Step 5: design tokens and density *(M, evidence for the system, inference for the values)* *(built in v0.96.0, with the 4 px spacing scale following in v0.101.0, except toolbar heights stepping with density; colour tokens are named by role where one fits and otherwise by hue and lightness; Standard, 28 px rows with 12 px text, was chosen as the default after comparing it with the old 30 px and 11 px)*

1. Rename colour tokens by role (surface, text, muted text, line, accent,
   selection, focus, positive, negative, warning) for both themes, remove the
   remaining literal colours, and draw the chart palette from tokens with
   colour-blind-safe series that differ in lightness.
2. A spacing scale on a 4 px base for padding and gaps.
3. A three-step density ladder (for example 24, 28 and 32 px rows, with header
   and toolbar heights stepping with them) and grid text at 12 to 13 px, then
   compared side by side with today's 30 px and 11 px before choosing the
   default.
4. Check every text colour at 4.5:1 and every selection, focus and state cue at
   3:1 in both themes, with an automated contrast test over the tokens.
5. Done when: no literal colour remains outside the token block, the contrast
   test passes, and the default density is chosen from the comparison
   screenshots.

### Step 6: an accessible grid *(L, standards-backed, needs assistive-technology testing)* *(built in v0.102.0 and checked through the browser's accessibility tree; the pass with a real screen reader is still to do)*

1. Grid roles on the table, roving focus on the active cell (the virtualizer
   never reuses the focused row's element), a row count set from the exact
   count and otherwise marked unknown, and row indexes counted from the start
   of the table rather than the page.
2. A polite live region for loading, filtering and recalculation results, and
   a "Go to row" command that announces where it landed.
3. Frozen headers never cover the focused cell (scroll padding).
4. Done when: the keyboard model passes a smoke step, and a manual test with at
   least one screen reader on Windows is recorded in
   [manual-testing.md](manual-testing.md).

### Step 7: formula and error aids *(M, convention-backed)* *(built in v0.98.0 for the cell formula bar; calculated-column references followed in v0.100.0)*

1. Column references in the formula bar take a colour each, and the referenced
   column headers carry the same colour while editing.
2. Error cells get a small corner marker; the explanation already shown on
   hover also appears when the cell is selected, in the formula bar.
3. A formula error names the token or position, suggests the nearest valid
   name, and keeps the typed text.
4. Done when: a smoke step sees matching colours, and every error kind shows a
   marker and an explanation.

### Step 8: pivots and charts *(M, partly inference)* *(built in v0.99.0)*

1. Pivot layout: compact (one indented label column, the default) or tabular
   (one column per row field, for copying and export); subtotals at the top or
   bottom of each group.
2. Every field-list move has a menu path: Add to Rows, Columns, Values or
   Filters; Move up or down; Remove.
3. Totals are marked by weight and a rule, never by colour alone.
4. Charts: a **View as table** switch; the default chart follows the data (a
   date with a value gives a line, a category gives a sorted bar, two values a
   scatter); series colours from the Step 5 tokens.
5. Done when: smoke steps cover both layouts, keyboard-only field moves, and the
   chart table view.

### Step 9: panels instead of modal dialogs *(M, evidence-backed)* *(built in v0.100.0)*

Chart settings, calculated columns, pivot value settings and the as-of and
row-comparison choices move into docked side panels or anchored popovers, so
the data stays visible while they change. Modal dialogs remain for
connecting, irreversible actions (naming what will happen, with buttons that
say the outcome), paste preview and the shortcut sheet. Focus returns to the
cell or button that opened a panel. Done when no settings dialog hides the
grid it configures.

### Step 10: a scrollbar for the whole table *(M, evidence-backed constraint, inference for the design)* *(built in v0.100.0)*

A position rail beside the grid that represents the whole table (by the exact
count when known, else the estimate, and labelled so) shows where the loaded
window sits and jumps there with the existing deep jump when dragged or
clicked, with a row-position label while the jump loads. A native scrollbar
over the full range is not possible past about half a million to a million
rows, because browsers cap an element's height near 17.5 to 33.5 million
pixels; a rail mapped onto a capped height avoids that limit. Ctrl+End seeks
the table's true last row. Done when the 5-million-row table and the
billion-row demo can be crossed end to end from the rail in Chromium-based
browsers and Firefox and land on the right rows.

## Deliberately not built

A canvas-drawn grid (faster scrolling at an accessibility cost; revisit only if
measurements show the DOM cannot keep up); animated transitions in the data
area; a ribbon toolbar; onboarding tours. A pie chart stays available but is
never the default.

## How each step is verified

- A smoke feature per user-visible step, run in Edge, including keyboard use.
- Screenshots in both themes and densities attached to the pull request for
  Steps 1, 2, 5 and 8.
- An automated contrast check over the colour tokens (Step 5).
- A recorded manual screen-reader pass for Step 6.
- Documentation changes in the same pull request:
  [current-state.md](current-state.md), the user guide, the changelog and this
  plan's status.

## Decisions for the product owner

1. Which shortcut opens the command palette? Ctrl+K already searches rows, and
   the usual alternatives collide with a browser somewhere (Ctrl+Shift+P opens
   a private window in one browser, Ctrl+Shift+K a developer console in
   another). (Recommended: Ctrl+Shift+P, as the app already takes Ctrl+O and Ctrl+S
   from the browser, once a check shows each supported browser lets a page
   handle it; the palette is also a toolbar button whatever the key.)
2. Default density after the Step 5 comparison: keep 30 px rows and 11 px text,
   or move to 28 px rows with 12 to 13 px text? (Recommended: decide from the
   comparison screenshots.)
3. How should NULL look: a muted "null" word or a muted symbol? (Recommended:
   the word, since it needs no learning.)
4. Order: Steps 1 and 2 are small and address the clearest trust gaps.
   (Recommended: do them first, then Step 4 and Step 5, then the rest.)
