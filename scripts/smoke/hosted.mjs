// Smoke test: a hosted deployment on demo data, with several people: who is
// signed in, and the audit log a reviewer reads and others see their part of.
// It starts a server of its own (GRIDLINE_DEMO_HOSTED=on).
// Run on its own with: node scripts/smoke/hosted.mjs
import { assert, fresh, helpers, runFeature, step } from "./harness.mjs";

export const name = "hosted";

const events = "[...document.querySelectorAll('#auditList li')].map((item) => item.textContent)";

export async function run(page, sharedUrl, startServer) {
	const baseUrl = await startServer({ GRIDLINE_DEMO_HOSTED: "on" });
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

	await step("the page says who is signed in, and a restriction made is in their own log", async () => {
		await page.until("$('hostedPerson').querySelector('select')?.value === 'ANA_RUIZ'", "the person signed in");
		await page.eval("import('/app/hosted.js').then((hosted) => { hosted.noteRestricted('DEMO.SALES', 'region'); return true; })");
		await openLog();
		const own = await page.eval(events);
		assert(own.length === 1 && /Column restricted/.test(own[0]) && /ANA_RUIZ/.test(own[0]), `Ana sees her event only: ${JSON.stringify(own)}`);
		assert(await page.eval("$('auditPerson').parentElement.hidden"), "someone who is no reviewer is not offered other people");
		await page.eval("$('auditClose').click(); true");
	});

	await step("a reviewer sees everybody's events and the server's start", async () => {
		await become("CARLA_DIAZ");
		await openLog();
		const all = await page.eval(events);
		assert(all.some((text) => /ANA_RUIZ/.test(text)) && all.some((text) => /Server started/.test(text)), `Carla sees all: ${JSON.stringify(all)}`);
	});

	// What a hosted deployment leaves to its operator answers "not here".
	page.problems = page.problems.filter((text) => !/\/api\/v1\/(spend|connections|query-history)/.test(text) && !/\/api\/v1\/export-schedules/.test(text));
}

runFeature(import.meta.url, { name, run });
