// help-content.js holds the words of Help: the tasks a newcomer asks about
// first, each in a few steps that name the buttons as the screen shows them,
// and the words the app uses that a spreadsheet user may not know.

export const startHere = [
	{
		question: "What is this?",
		steps: [
			"A spreadsheet over a Snowflake table. The grid shows a page of rows at a time; sorting, filtering, totals and pivots run in Snowflake, so the table can have billions of rows.",
			"Nothing you do here changes the table. Your edits, formulas and formats stay in your workbook.",
		],
	},
	{
		question: "How do I look at some data?",
		steps: [
			"On the welcome screen, choose Explore the demo data, or Connect to Snowflake for your own account.",
			"Type part of a table's name, pick it, and choose Open worksheet.",
			"Scroll as in any spreadsheet. The status bar says how many rows the table has and which you are looking at.",
		],
	},
	{
		question: "How do I sort, filter or find rows?",
		steps: [
			"Click a column heading's filter button, or press Alt+Down on a cell of the column, to sort it or keep only some values.",
			"Ctrl+K keeps the rows with a value that contains what you type; the arrow beside the box says which columns it searches and lets you choose others. Ctrl+F finds a value in the rows on screen.",
			"Filter in the toolbar builds conditions such as Net sales greater than 1,000.",
		],
	},
	{
		question: "How do I total by region, month or anything else?",
		steps: [
			"Choose Pivot. A new worksheet opens beside your data.",
			"Tick a text field (Region) for the rows and a number (Net sales) to add up.",
			"For months, add a date field and set its grouping to month. Leave out partial periods drops a month the data covers only part of.",
		],
	},
	{
		question: "How do I share figures about people without showing one person's?",
		steps: [
			"Build the pivot, then in its panel's Layout tick Hide groups of fewer than 5 rows.",
			"Small groups show hidden, as do a few other figures where a total would give one away. Files, emails and other sheets’ formulas hide them too; a formula gets a figure only where the pivot itself shows it.",
			"It hides figures of this pivot only: anyone with access to the table can still open its rows, and two differently filtered views can be set against each other.",
		],
	},
	{
		question: "How do I compare this month with last month?",
		steps: [
			"Build the pivot with the months across the top: on the date field in the Pivot panel, choose ⋯ › Add to Columns by month (or set its grouping to Month and choose Column).",
			"Choose + Compare with the previous month on the date. The pivot keeps the latest two whole months and adds the % change between them. Choose it again to go back.",
			"For the change in every month instead, choose ⋯ on the value, then Add % change from the previous month.",
			"The latest whole month is the last one the data covers in full: the bar above a pivot by month names it when the data stops part way through a month. A filter's Last calendar month is the month before today's, which the data may not reach.",
		],
	},
	{
		question: "How do I make a chart?",
		steps: [
			"On a blank sheet, select headings and the numbers under them, then choose Chart.",
			"On a table's worksheet, select the columns and choose Chart. When all rows are loaded it draws those cells; otherwise it makes a pivot of those columns and draws that.",
			"The chart is added below the grid. Pick its kind (bar, line, pie and more) and settings in the panel; each change shows at once.",
			"Click a bar, or press Enter on it, to see the rows or the cell behind it.",
		],
	},
	{
		question: "How do I send a report every week?",
		steps: [
			"With the view or pivot showing, open File › Scheduled exports and emails…, or choose Email… above a pivot.",
			"Choose Email settings… once to enter your mail server. Your IT team can tell you its name, port and sign-in; Send test email says what to check if it does not work.",
			"Give the schedule a name, a file type and a time, type the addresses in Email to, and choose Schedule. Run now sends one straight away.",
			"On your own computer it runs only while Gridline does: tick Start Gridline when I sign in to this computer, in the same window, so you need not remember to open it.",
		],
	},
	{
		question: "How do I add a calculation?",
		steps: [
			"For a value on every row of the table, choose Add column and write the formula once; Snowflake works it out for every row.",
			"On a blank sheet (+, then Blank sheet), type a formula in any cell: =SUM(E2:E20). On a table's worksheet a formula goes in one of the table's cells, over its value on your sheet; the space beside the table has no cells.",
			"For a rank or a share of a total, a column can read the whole column: =RANK([Net sales]), or =[Net sales] / WITHIN(SUM([Net sales]), [Region]) for each row's share of its region.",
		],
	},
	{
		question: "Where did this number come from?",
		steps: [
			"SQL shows what Snowflake ran for what is on screen.",
			"Query history lists this session's queries with their times and how long each took.",
			"A total that covers only the loaded rows says so; whole-table totals and counts come from Snowflake.",
		],
	},
];

export const glossary = [
	{ term: "Account", meaning: "Your organization's Snowflake. Its name is the start of the web address you sign in at: myorg-myaccount in myorg-myaccount.snowflakecomputing.com. At app.snowflake.com/myorg/myaccount it is the two parts after the first slash, joined by a hyphen." },
	{ term: "Better / worse", meaning: "Beside a difference, whether it moved the way you want: better (favourable) or worse (unfavourable). A value's settings choose whether higher, lower or neither is better, and can leave the words out." },
	{ term: "Calculated column", meaning: "A column you add with a formula. Snowflake works it out for every row; the table itself is not changed." },
	{ term: "Credits", meaning: "What Snowflake charges for the time a warehouse runs. The Compute tile estimates what your queries cost; File › Daily credit alert… shows a message once today's estimate passes a figure you set. The demo data costs nothing." },
	{ term: "Key pair", meaning: "A way to sign in to Snowflake without a password: a private key file you keep, and a public key your Snowflake admin adds to your user. The key may have a passphrase of its own." },
	{ term: "Keyless", meaning: "A table with no column that tells its rows apart. It still browses, sorts and filters; jumping deep into it can take longer." },
	{ term: "Last calendar month", meaning: "In a filter, the month before today's, by the calendar. If the data ends earlier, it can be empty." },
	{ term: "Latest whole month", meaning: "In a pivot, the last month the data covers in full, wherever the data ends. The same goes for weeks, quarters and years." },
	{ term: "MFA passcode", meaning: "The one-time code from your authenticator app, when Snowflake asks for a second step after your password. Leave it empty if you approve sign-ins on your phone or have no second step." },
	{ term: "Partial period", meaning: "A month, quarter or year the data covers only part of, such as a month that is not over yet. Pivots mark it, and can leave it out." },
	{ term: "Password store", meaning: "Where your computer keeps saved passwords, encrypted, for your own user account. Gridline puts the passwords you ask it to remember there, never in a file." },
	{ term: "Pivot cells", meaning: "What Snowflake works out for a pivot: one per pair of a row and a column that has data. The status bar counts the values shown instead, without the totals. Snowflake returns up to the pivot's cell limit, with exact totals." },
	{ term: "Programmatic access token", meaning: "A long secret text made in Snowflake that signs you in instead of a password, until it expires. You make one in Snowflake under your user's settings, or your admin gives you one." },
	{ term: "Query", meaning: "A request Gridline sends to Snowflake: a page of rows, a total, a pivot. Each one appears in Query history." },
	{ term: "Query details", meaning: "Under Query time: what Snowflake ran for what is on screen (its SQL) and the query's ID, which your Snowflake admin can look up." },
	{ term: "Role", meaning: "What you are allowed to see and do in Snowflake. Your admin grants it; with none chosen, Gridline uses your default role." },
	{ term: "Schema", meaning: "A folder of tables inside a Snowflake database. A table's full name is database.schema.table." },
	{ term: "Single sign-on", meaning: "Signing in to Snowflake with your company account, on your company's own sign-in page in the browser. Gridline never sees your password." },
	{ term: "Snapshot", meaning: "A table read as of a fixed time (see Snapshot all tables at this moment), so a refresh does not change its numbers." },
	{ term: "Snapshot all tables at this moment", meaning: "File › Snapshot all tables at this moment reads every table in the workbook as it is now and keeps reading it that way, so numbers stop moving while you work." },
	{ term: "STARTTLS", meaning: "In Email settings, a kind of security: the connection starts plain and is encrypted before your sign-in or any mail is sent, usually on port 587. TLS is encrypted from the start, usually on port 465. IT can tell you which one to choose." },
	{ term: "Warehouse", meaning: "The Snowflake compute that runs your queries. It starts when a query needs it, and its running time costs credits. Its size, such as X-Small, sets its speed and its cost per hour." },
	{ term: "Workbook", meaning: "Your worksheets, typed values, formulas, formats, pivots and charts, saved as a file. It keeps how to read each table, not the table's rows." },
];
