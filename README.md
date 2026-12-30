# Gridline

[![CI](https://github.com/willyg42/Gridline/actions/workflows/ci.yml/badge.svg)](https://github.com/willyg42/Gridline/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

**A spreadsheet for your Snowflake tables, however big they are.** Open a table,
then sort, filter, pivot and chart it the way you would in any spreadsheet.
Snowflake does the heavy lifting, so a table with a billion rows feels like a
small one, and nothing is copied to your computer.

![A billion-row table open in Gridline, with its columns, row count and toolbar](docs/images/grid.png)

## What you can do

- **Find a table by typing** its name, and open it in a familiar grid with
  sorting and filters over the whole table, not just what is on screen, and
  search across its text columns.
- **Work like a spreadsheet:** select ranges, copy and paste, type values and
  formulas, fill down, format numbers and dates, undo and redo, with the
  keyboard shortcuts you already know (press `?` to see them all).
- **Add calculated columns** such as `=ROUND([Net sales] / [Transactions], 2)`,
  computed for every row.
- **Pivot and chart:** build a pivot by ticking fields, see totals for the whole
  table, double-click any number to see the rows behind it, and turn a pivot
  into a bar, line or KPI chart.
- **Save your work** as a `.gridline` workbook file with several worksheets,
  and export what you see, or every row, to CSV, Excel, Parquet and more.
- **Trust the numbers:** see how fresh the data is, roughly what a query cost,
  and the exact SQL Snowflake ran.

![A pivot of net sales by region with a linked bar chart](docs/images/pivot-chart.png)

Your data stays where it is. Gridline runs queries as you, so your Snowflake
roles, row access and masking policies apply. It never changes your tables:
what you type is kept in your workbook. The [user guide](docs/user-guide.md)
covers every feature in detail.

## Try it

1. Download Gridline for Windows, macOS or Linux from the
   [releases page](https://github.com/willyg42/Gridline/releases).
   - **Desktop app** (`gridline-desktop`): opens in its own window. On Windows,
     once it has run, double-clicking a saved `.gridline` file opens it there.
   - **Browser version** (`gridline`): opens in your web browser. It only
     answers the browser it opened, or one that used the link shown in its window.
2. Unzip it and run `gridline.exe` (or `gridline-desktop.exe`) on Windows, or
   the program of the same name elsewhere. To keep using it, put the program in
   a folder of your own that will not move. The macOS downloads can arrive up
   to an hour after the others, when GitHub is short of macOS machines. Builds
   are not signed yet, so Windows or macOS may ask you to confirm the first
   launch (on Windows, **More info**, then **Run anyway**). The browser version
   runs for as long as its console window is open.
3. Choose **Explore the demo data** to look around with a sample table of 1.2
   billion rows (and a small table of monthly sales targets beside it), or
   **Connect to Snowflake** to use your own.

## Connect to your Snowflake account

Click **Connect to Snowflake** and enter your account, user, warehouse and
database. The account can be its name (`myorg-myaccount`) or the full
`https://….snowflakecomputing.com` address you use in a browser.

| Sign-in method | What you provide |
| --- | --- |
| Single sign-on | Nothing extra; your browser opens your company's sign-in page |
| Username and password | Your password, plus a passcode if your account asks for one |
| Key pair | Your private key file (or paste it) and its passphrase if it has one |
| Access token | The token |

Tick **Remember this connection** to reconnect next time. Passwords, tokens and
keys go into your computer's own password store, never into a file.

Scheduled exports and emails run only while Gridline does. On your own computer,
**Start Gridline when I sign in to this computer** (in **File › Scheduled
exports and emails…**) starts it for you; it is off until you tick it.

Gridline only accepts connections from your own computer, so nobody else on the
network can use your sign-in.

## Email yourself a weekly report

1. Open a table, or try the demo data, and build what you want to receive, such
   as a **Pivot** with a **Chart**.
2. Choose **Email…** above the pivot (or **File › Scheduled exports and
   emails…**). It starts as every Monday at 07:00. Type your address in
   **Email to**.
3. Choose **Email settings…** and type your own address under **Send from**. For
   Gmail, Yahoo and iCloud the server is filled in, and you need an **app
   password**, not your usual one (the dialog links to where you make it; Gmail
   asks for 2-Step Verification first). Outlook.com accounts cannot be used to
   send. **Send test email**, then **Save**.
4. Choose **Schedule**, then **Run now** to see the email arrive today.
5. Tick **Start Gridline when I sign in to this computer** so it is running when
   the report is due. The computer must be on, awake and signed in; a run missed
   otherwise happens once when Gridline next starts. With your own Snowflake
   account, tick **Remember this connection** too, and use a key pair, access
   token or password so that it can sign in by itself (single sign-on cannot).

## Updating to a new version

Quit the Gridline that is running first: close its console window or desktop
window, or, if it started by itself at sign-in, use **Quit Gridline** in
**File › Scheduled exports and emails…**. A new version started while the old
one runs only opens the old one. Then replace the old program with the new one
in the same folder. Schedules, email settings, saved connections and saved
`.gridline` files carry over. If you put the new program somewhere else, tick
**Start Gridline when I sign in** again.

## For administrators and developers

- **Run Gridline inside Snowflake** for a team, using Snowpark Container
  Services: see [docs/spcs-deployment.md](docs/spcs-deployment.md). It runs as
  one instance for now and suits controlled internal use.
- **Settings, paging and scale:** [docs/architecture.md](docs/architecture.md)
  covers the fixed-connection mode, provider settings, and how Gridline stays
  bounded at any table size. [docs/current-state.md](docs/current-state.md)
  says exactly what works today and its limits.
- **Build from source** with Go 1.26 or later: `.\scripts\run.ps1` starts the
  browser version on `127.0.0.1:8080`, and `.\scripts\build-desktop.ps1` builds
  the desktop app (or `go build -tags desktop,production -o gridline-desktop .`;
  Linux also needs `libgtk-3-dev`, `libwebkit2gtk-4.1-dev` and the `webkit2_41`
  build tag). `.\scripts\test.ps1` runs every check CI runs.
- **Plans:** [PLANS.md](PLANS.md) says where the project is going and where
  each kind of status is kept.

Contributions are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). Report
security issues privately as described in [SECURITY.md](SECURITY.md). Gridline
is released under the [Apache License 2.0](LICENSE).

Gridline is an independent open-source project and is not affiliated with,
endorsed by, or sponsored by Snowflake Inc. "Snowflake" is a trademark of
Snowflake Inc.
