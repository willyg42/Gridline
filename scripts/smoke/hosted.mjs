// Smoke test: a hosted deployment on demo data, with several people: who is
// signed in, the audit log a reviewer reads and others see their part of, and
// a schedule the server runs as its owner and emails (to a mail server here).
// It starts a server of its own (GRIDLINE_DEMO_HOSTED=on).
// Run on its own with: node scripts/smoke/hosted.mjs
import net from "node:net";
import { assert, fresh, helpers, pivotUi, runFeature, step } from "./harness.mjs";

export const name = "hosted";

const events = "[...document.querySelectorAll('#auditList li')].map((item) => item.textContent)";

// mailServer takes messages on this computer and keeps them in memory.
async function mailServer() {
	const messages = [];
	const server = net.createServer((socket) => {
		let pending = "", body = null;
		socket.on("error", () => {});
		socket.write("220 smoke\r\n");
		socket.on("data", (chunk) => {
			pending += chunk.toString("latin1");
			for (let end = pending.indexOf("\r\n"); end >= 0; end = pending.indexOf("\r\n")) {
				const line = pending.slice(0, end);
				pending = pending.slice(end + 2);
				if (body && line === ".") {
					messages.push(body.join("\n"));
					body = null;
					socket.write("250 kept\r\n");
				} else if (body) body.push(line);
				else if (/^DATA/i.test(line)) {
					body = [];
					socket.write("354 go on\r\n");
				} else if (/^QUIT/i.test(line)) socket.end("221 bye\r\n");
				else socket.write("250 ok\r\n");
			}
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return { messages, port: server.address().port, close: () => server.close() };
}

export async function run(page, sharedUrl, startServer) {
	const mail = await mailServer();
	try {
		await hostedSteps(page, startServer, mail);
	} finally {
		mail.close();
	}
}

async function hostedSteps(page, startServer, mail) {
	const baseUrl = await startServer({ GRIDLINE_DEMO_HOSTED: "on", GRIDLINE_MAIL_HOST: "127.0.0.1", GRIDLINE_MAIL_PORT: String(mail.port), GRIDLINE_MAIL_SECURITY: "none", GRIDLINE_MAIL_FROM: "reports@example.com", GRIDLINE_MAIL_ALLOWED_DOMAINS: "example.com" });
	await fresh(page, baseUrl);
	const openLog = async () => {
		await page.until("!$('auditLogButton').hidden", "the Audit log menu item");
		await page.eval("$('auditLogButton').click(); true");
		await page.until("/listed|No events/.test($('auditStatus').textContent)", "the log to be read");
	};
	const become = async (person) => {
		await page.eval(`(() => { window.smokeBefore = true; const select = $('hostedPerson').querySelector('select'); select.value = ${JSON.stringify(person)}; fire(select, 'change'); return true; })()`);
		await page.until(`!window.smokeBefore && !!window.GridlineApi && document.querySelector('#hostedPerson select')?.value === ${JSON.stringify(person)} && document.readyState === 'complete'`, `the page as ${person}`);
		await page.eval(helpers);
	};

	await step("the next person on the same browser sees nothing of the last one's workbook", async () => {
		const typed = "Ana pay note 98765";
		const kept = "GridlineWorkbookStore.getItem('snowflake-spreadsheet:workbook-v2')";
		await page.until("$('hostedPerson').querySelector('select')?.value === 'ANA_RUIZ'", "the person signed in");
		await page.eval(`(async () => { const { state } = await import('/app/state.js'); const { persistWorkbook } = await import('/app/workbook-persistence.js'); state.worksheetName = ${JSON.stringify(typed)}; localStorage.setItem('gridline:recent-sources:demo', '[{"identifier":"A.B.PAY","table":"PAY"}]'); await persistWorkbook(); return true; })()`);
		await page.until("!$('saveServerWorkbookButton').hidden", "the server to keep workbooks");
		await page.eval("$('saveServerWorkbookButton').click(); $('serverSaveName').value = 'HR pack'; $('serverSaveForm').requestSubmit(); true");
		await page.until("/Autosaving to HR pack/.test($('autosaveState').textContent)", "the workbook to be on the server");
		await become("CARLA_DIAZ");
		const seen = await page.eval(`(async () => JSON.stringify({ stored: await ${kept}, page: document.body.textContent, recent: localStorage.getItem('gridline:recent-sources:demo') }))()`);
		assert(!seen.includes(typed) && !seen.includes("A.B.PAY"), "Carla's page and storage hold nothing of Ana's");
		await become("ANA_RUIZ");
		assert((await page.eval(kept)).includes(typed), "Ana's workbook is there when she returns");
		assert(await page.eval("[...document.querySelectorAll('[role=tab]')].some((tab) => tab.textContent.includes('Ana pay note'))"), "and is the one on screen");
		await page.until("/Autosaving to HR pack/.test($('autosaveState').textContent)", "it to go on saving to the server");
	});

	await step("a workbook kept before people had their own is opened only by who says it is theirs", async () => {
		const typed = "Kept before";
		await page.eval(`(async () => { const { workbook } = await import('/app/state.js'); await GridlineSharedWorkbookStore.setItem('snowflake-spreadsheet:workbook-v2', JSON.stringify({ version: 2, activeWorksheetId: 's1', worksheets: [{ id: 's1', name: ${JSON.stringify(typed)}, cells: { A1: 'x' }, objects: [] }] })); return true; })()`);
		await become("BEN_COLE");
		await page.until("$('earlierWorkbookDialog').open", "Ben to be asked");
		assert(!(await page.eval("document.body.textContent")).includes(typed), "the question shows nothing of it");
		await page.eval("$('earlierWorkbookLeave').click(); true");
		await become("CARLA_DIAZ");
		await page.until("$('earlierWorkbookDialog').open", "Carla to be asked");
		await page.eval("window.smokeBefore = true; $('earlierWorkbookOpen').click(); true");
		await page.until("!window.smokeBefore && [...document.querySelectorAll('[role=tab]')].some((tab) => tab.textContent.includes('Kept before'))", "her workbook to open");
		await page.eval(helpers);
		await page.until("window.GridlineSharedWorkbookStore && GridlineSharedWorkbookStore.getItem('snowflake-spreadsheet:workbook-v2').then((kept) => kept === null)", "the shared copy to go");
		await become("ANA_RUIZ");
		assert(!(await page.eval("$('earlierWorkbookDialog').open")), "nobody is asked again");
	});

	await step("the page says who is signed in, and a restriction made is in their own log", async () => {
		await page.until("$('hostedPerson').querySelector('select')?.value === 'ANA_RUIZ'", "the person signed in");
		await page.eval("import('/app/hosted.js').then((hosted) => { hosted.noteRestricted('DEMO.SALES', 'region'); return true; })");
		await openLog();
		const own = await page.eval(events);
		assert(own.length === 1 && /Column restricted/.test(own[0]) && /ANA_RUIZ/.test(own[0]), `Ana sees her event only: ${JSON.stringify(own)}`);
		assert(await page.eval("$('auditPerson').parentElement.hidden"), "someone who is no reviewer is not offered other people");
		await page.eval("$('auditClose').click(); true");
	});

	await step("a schedule runs on the server as its owner, and is only emailed", async () => {
		await page.eval(`(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Region", "Row")}; await wait(50); $('applyPivotButton').click(); return true; })()`);
		await page.until("!$('pivotBanner').hidden && document.querySelectorAll('#gridBody td.pivot-value').length >= 6", "a pivot by region");
		await page.eval("$('scheduledExportsButton').click(); true");
		await page.until("$('scheduledExportsDialog').open && /as you, ANA_RUIZ/.test($('scheduledExportsStatus').textContent + $('scheduleCaveat').textContent)", "whose access it reads with");
		assert(await page.eval("$('scheduledExportsFolder').hidden && $('mailSettingsButton').hidden"), "no folder and no mail settings are offered");
		await page.eval("$('scheduleName').value = 'Regions'; $('scheduleAdd').click(); true");
		await page.until("/at least one person/.test($('scheduledExportsStatus').textContent)", "someone to email is asked for");
		await page.eval("$('scheduleEmailTo').value = 'jo@elsewhere.test'; $('scheduleAdd').click(); true");
		await page.until("/domains allowed are example.com/.test($('scheduledExportsStatus').textContent)", "an address outside is refused");
		await page.eval("$('scheduleEmailTo').value = 'jo@example.com'; $('scheduleAdd').click(); true");
		await page.until("$('scheduledExportsList').children.length === 1", "the schedule in the list");
		const press = (label) => page.eval(`[...$('scheduledExportsList').querySelectorAll('button')].find((b) => b.textContent === '${label}').click(); true`);
		await press("Run now");
		await page.until("/File written.*emailed/.test($('scheduledExportsList').textContent)", "the run to be emailed");
		assert(mail.messages.length === 1 && /To: <jo@example.com>/.test(mail.messages[0]) && /filename=/.test(mail.messages[0]), `one message with its file: ${mail.messages.length}`);
		await press("Pause");
		await page.until("/paused/.test($('scheduledExportsList').textContent) && [...$('scheduledExportsList').querySelectorAll('button')].some((b) => b.textContent === 'Resume')", "the schedule paused");
		await page.eval("$('scheduledExportsClose').click(); true");
		// Made again with no pause, for the reviewer to hold back.
		const response = await page.eval("fetch('/api/v1/export-schedules').then((r) => r.json()).then(({ schedules }) => fetch(`/api/v1/export-schedules/${schedules[0].id}/paused`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{\"paused\":false}' })).then((r) => r.ok)");
		assert(response, 'the schedule resumed');
	});

	await step("a reviewer sees everybody's events and the server's start", async () => {
		await become("CARLA_DIAZ");
		assert(await page.eval("fetch('/api/v1/export-schedules').then((r) => r.json()).then((list) => list.schedules.length === 0)"), "someone else's schedule is not listed");
		await openLog();
		const all = await page.eval(events);
		assert(all.some((text) => /ANA_RUIZ/.test(text)) && all.some((text) => /Server started/.test(text)) && all.some((text) => /jo@example.com/.test(text)), `Carla sees all: ${JSON.stringify(all)}`);
		assert(all.some((text) => /Email refused/.test(text) && /jo@elsewhere.test/.test(text)) && all.some((text) => /Run now\./.test(text)), `a refused address and what started the run: ${JSON.stringify(all)}`);
	});

	await step("a reviewer pauses a schedule from the log, and its owner sees who did", async () => {
		const press = (label) => page.eval(`[...$('auditList').querySelectorAll('button')].find((b) => b.textContent === '${label}').click(); true`);
		await press("Pause schedule…");
		assert(await page.eval("document.activeElement === document.querySelector('.audit-pause-reason input')"), "the reason is asked for first");
		await page.eval("document.querySelector('.audit-pause-reason input').value = 'Sent to <b>a vendor</b> we left'; true");
		await press("Pause");
		await page.until("/^Paused Regions of ANA_RUIZ/.test($('auditStatus').textContent)", "the schedule paused");
		assert(await page.eval("![...$('auditList').querySelectorAll('button')].some((b) => /Pause/.test(b.textContent))"), "it is not offered again");
		await become("ANA_RUIZ");
		await page.eval("$('scheduledExportsButton').click(); true");
		await page.until("/paused by CARLA_DIAZ/.test($('scheduledExportsList').textContent)", "who paused it");
		assert(await page.eval("$('scheduledExportsList').textContent.includes('Sent to <b>a vendor</b> we left') && !$('scheduledExportsList').querySelector('b')"), "and why, as text");
		const own = (label) => page.eval(`[...$('scheduledExportsList').querySelectorAll('button')].find((b) => b.textContent === '${label}').click(); true`);
		await own("Resume");
		await page.until("/CARLA_DIAZ.*paused this schedule, giving this reason.*Resume it\\?/.test($('scheduledExportsList').textContent)", "the question before it runs again");
		await own("Keep paused");
		assert(await page.eval("[...$('scheduledExportsList').querySelectorAll('button')].some((b) => b.textContent === 'Resume')"), "it stays paused");
		// The same pivot to the same address under another name: asked first.
		await page.eval("$('scheduleName').value = 'Regions again'; $('scheduleEmailTo').value = 'jo@example.com'; $('scheduleAdd').click(); true");
		await page.until("$('replaceScheduledDialog').open", "the question about what a reviewer paused");
		assert(await page.eval("/Regions sent RESTAURANT_PERFORMANCE to jo@example.com until CARLA_DIAZ.*a vendor/.test($('replaceScheduledList').textContent) && document.activeElement === $('replaceScheduledCancelButton')"), "who paused what and why, with the safe answer focused");
		await page.eval("$('replaceScheduledCancelButton').click(); true");
		await page.until("/stays paused/.test($('scheduledExportsStatus').textContent)", "nothing scheduled");
		assert(await page.eval("$('scheduledExportsList').children.length === 1"), "no second schedule");
		await own("Resume");
		await own("Resume anyway");
		await page.until("[...$('scheduledExportsList').querySelectorAll('button')].some((b) => b.textContent === 'Pause')", "the schedule resumed");
		await page.eval("$('scheduledExportsClose').click(); true");
		await openLog();
		const ended = await page.eval(events);
		assert(ended.some((text) => /Ended a reviewer's pause: CARLA_DIAZ/.test(text)), `the log says whose pause ended: ${JSON.stringify(ended)}`);
	});

	// What a hosted deployment leaves to its operator answers "not here".
	// The address outside the domains is refused by the server, and recorded; so
	// is a schedule that repeats a paused one, until the person agrees.
	page.problems = page.problems.filter((text) => !/\/api\/v1\/(spend|connections|query-history)|(400|409).*\/api\/v1\/export-schedules$/.test(text));
}

runFeature(import.meta.url, { name, run });
