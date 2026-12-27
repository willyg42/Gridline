// Smoke test: the connection dialog.
// Run on its own with: node scripts/smoke/connection.mjs
import { assert, fresh, runFeature, step } from "./harness.mjs";

export const name = "connection";

export async function run(page, baseUrl) {
	await fresh(page, baseUrl);

	await step("opens the connection dialog and switches sign-in methods", async () => {
		await page.eval("$('connectionButton').click(); true");
		await page.until("$('connectionDialog').open", "the connection dialog");
		await page.eval("$('conn_authMethod').value = 'pat'; fire($('conn_authMethod'), 'change'); true");
		await page.until("!document.querySelector('[data-auth=pat]').hidden && document.querySelector('[data-auth=password]').hidden", "the token field to appear");
		const status = await page.eval("$('connectionStatus').textContent");
		assert(/demo/i.test(status), `the dialog should say the demo data is showing, got: ${status}`);
		// firstrun (round 32): nothing said that queries on an account cost credits.
		assert(await page.eval("/^Queries on your own account use Snowflake credits\\./.test($('conn_creditsNote').textContent) && $('conn_creditsNote').offsetParent !== null"), "the form says queries use credits");
		await page.eval("$('connectionCancel').click(); true");
	});
}

runFeature(import.meta.url, { name, run });
