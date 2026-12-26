# Contributing to Gridline

Thanks for helping. Gridline is a spreadsheet-style interface for exploring very large Snowflake tables; the browser stays thin and Snowflake does the work.

## Getting started

You need Go 1.26 or later and Node.js 24 or later (Node is only used to run the frontend tests).

```powershell
.\scripts\run.ps1     # run locally; opens the browser on http://127.0.0.1:8080
.\scripts\test.ps1    # go test, go vet, and the JavaScript tests
```

On macOS or Linux the equivalent commands are:

```sh
go run .
go vet ./... && go test ./... && for f in web/*.js web/app/*.js; do node --check "$f"; done && node --test --test-isolation=none web/*.test.js web/app/*.test.js
```

`scripts/test.ps1` also runs a browser smoke test (`scripts/smoke.mjs`) that drives the real UI in headless Edge or Chrome against the demo data: it opens a worksheet, sorts, filters, searches, groups, pivots, charts, edits with undo and redo, pastes, manages worksheets, and checks the workbook survives a reload. It skips itself when no browser is installed; run it directly with `node scripts/smoke.mjs` (add `--headed` to watch, or `--browser PATH` to choose one). When a step fails it prints what was on screen and saves a screenshot.

The smoke test is split by feature into `scripts/smoke/<feature>.mjs`, and each feature starts from the same known state: an empty browser profile with the demo table open (`fresh()` in `scripts/smoke/harness.mjs`). Run one feature with `node scripts/smoke/pivots.mjs`, or several with `node scripts/smoke.mjs pivots charts`. Put a new step in the feature it tests; if it needs data that earlier steps would have made, set it up in that feature rather than relying on the order features run in.

The smoke server limits exports to 2,000 rows (`GRIDLINE_EXPORT_MAX_ROWS`, set in the harness), so a test can download every file type without scanning the billion-row demo table; `export-formats` checks Excel, JSON Lines and TSV (the CSV and Parquet checks are in `counts-exports`), and `appearance` checks dark mode and the keyboard-only path.

`keyboard-menus` sends real key presses with `page.press` (the browser's own Tab order and default actions apply, unlike the synthetic `pressKey` helper) to check menus, panels and dialogs.

The demo data cannot show how the app behaves when a table refuses something, so `scripts/smoke/load-failure.mjs` injects a refused search into the page and checks the grid explains it and recovers. Add a failure case there when you add a way for loading to fail.

`node scripts/live-check.mjs` is a separate, read-only check against a real Snowflake test table (counts, deep jumps, row order across sessions, pivot totals, a filtered export, a refused search, reading as of an earlier time). It needs a private connection file on the owner's machine, so it is not part of `scripts/test.ps1` or CI; it skips itself when the file is missing. Run it before a release; [docs/manual-testing.md](docs/manual-testing.md) says where the connection lives and what it may touch.

On Windows, `scripts/test.ps1` and CI also build the desktop window and run its self-check (`GRIDLINE_DESKTOP_SELF_TEST=1`): the window opens for about two seconds with throwaway storage, opens the demo table, calls the file bridge and closes; it runs again with a `.gridline` file argument and checks the window opened that file and autosaves to it; exiting non-zero with the steps it reached if anything fails. Set `GRIDLINE_SKIP_DESKTOP=1` to skip it.

After a visible change, `node scripts/screenshots.mjs` regenerates the README images in `docs/images` from the demo data, using the same browser driver as the smoke test.

`scripts/test.ps1` and CI also run `scripts/check-secrets.mjs`, which fails on credentials, private keys, real Snowflake account hosts and forbidden file names (it never prints the text it matched). Enable the commit hook once with `git config core.hooksPath .githooks`. To test against a real Snowflake account, see `devtest/README.md`: the account, keys and settings stay in your home folder, outside the repository.

When you move code between frontend files, run `node scripts/check-names.mjs web/app.js --against <the file before your change>` (for example `git show main:web/app.js > /tmp/before.js`). It reports any function or constant that is still used but is no longer defined or imported, which otherwise only fails at runtime on the path that uses it.

For frontend work use `.\scripts\dev.ps1` (or `GRIDLINE_WEB_DIR=web go run .`). It serves `web/` straight from disk, so edits to JavaScript, CSS, and HTML show up on a browser refresh without rebuilding. Go changes still need a restart.

With no configuration Gridline serves a built-in demo dataset, so you can work on most of the grid, formulas, pivots, and charts without a Snowflake account. Use the **Connect to Snowflake** button to test against a real account.

## Before you open a pull request

- Run the full test suite and `gofmt -l *.go` (it should print nothing).
- Add or update tests for behavior you change. Frontend logic lives in small modules under `web/` with a matching `*.test.js`. New code goes in `web/app/` as native ES modules (no bundler); `web/app.js` is only startup wiring. The "Frontend layout" section of [AGENTS.md](AGENTS.md) says where each kind of code goes; [docs/archive/frontend-modularization.md](docs/archive/frontend-modularization.md) records how the split was done.
- After a visible change, exercise it in the browser; [docs/manual-testing.md](docs/manual-testing.md) lists what to check and how we judge a feature or a workflow.
- Keep pull requests focused. For anything large, open an issue first so we can agree on the approach.
- Read [AGENTS.md](AGENTS.md); it lists the architecture invariants every change must respect. The important ones:
  - The browser sends structured query definitions, never SQL.
  - The server validates every identifier, operator, and limit before building parameterized SQL.
  - Nothing may download or retain an unbounded result set in the browser or server process.
  - Secrets never appear in logs, API responses, browser storage, or repository files.
- Do not commit credentials, private keys, account identifiers, or customer data, including in tests and fixtures. Use obviously fake values.

## Releases

Pull requests merge to `main` once CI passes, and `main` is kept usable. A release is published about once a week, collecting everything merged since the last one: `node scripts/changelog.mjs --fold` moves the files in [changes/](changes/README.md) under `## Unreleased` in [CHANGELOG.md](CHANGELOG.md), that section is dated, `main` is tagged `vX.Y.0`, and the release builds attach the binaries. A security fix or a broken release gets a patch release (`vX.Y.1`) sooner. Every version keeps its tag and changelog entry; only recent releases keep a page with downloads. Pull requests are tested on Linux and Windows; macOS is tested by each release before it builds, or by running the CI workflow by hand.

### Version numbers

Versions are `MAJOR.MINOR.PATCH`. Gridline is before 1.0: each weekly release raises MINOR (`0.114.0`, `0.115.0`), and a fix between them raises PATCH (`0.114.1`). Before 1.0 a release may change how something works; the changelog lists such changes under **Changed**, with anything a user has to do.

What users keep across versions is what a version number promises:

- **Workbook files** (`.gridline`) and workbooks saved in the browser or in Snowflake. A newer Gridline opens every older file; an older one refuses a newer file with a message.
- **Settings and configuration**: environment variables, command-line flags, the profile file and saved credentials.
- **Formulas, calculated columns and features** people rely on in their workbooks.

The HTTP API between the browser and the server is not part of the promise: both ship in the same binary and change together.

### Version 1.0

1.0 is cut when Gridline can make that promise and keep it. All of these must hold:

- **Stable files.** The workbook file format has not needed a breaking change for four weekly releases, and tests open a file of every earlier format version.
- **Settled configuration.** Every environment variable and flag is documented, and none has been renamed or removed for four weekly releases.
- **Signed builds.** Windows and macOS downloads are signed, so they open without a security warning.
- **No known correctness bugs.** No open issue where Gridline shows, counts, exports or saves wrong data.
- **Documented.** The user guide covers everything in `docs/current-state.md`, and the manual test checklist passes on Windows, macOS and Linux for the release candidate.

The release that meets them is published as `1.0.0` instead of the next `0.x.0`, with a changelog section that summarises what 1.0 covers.

### After 1.0

- **MAJOR** (`2.0.0`): a change that breaks the promise above, such as a workbook file older versions cannot open, a removed feature, or a renamed setting. It is announced at least one release ahead, in the changelog, and comes with a way to move over (a migration, or the old name still read).
- **MINOR** (`1.1.0`): the weekly release of new features and improvements, compatible with everything before it.
- **PATCH** (`1.1.1`): fixes only, published when needed.

Security fixes go to the latest release. After a new MAJOR, the last release of the previous one also receives security fixes for three months.

## Reporting bugs and requesting features

Open a GitHub issue with what you expected, what happened, and your OS and Gridline version (`gridline --version`). For security problems, follow [SECURITY.md](SECURITY.md) instead of filing a public issue.

## License

By contributing you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).
