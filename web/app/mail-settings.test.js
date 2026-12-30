import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ firstAddress, removeQuestion, openMailSettings, registerMailSettingsEvents }] = await loadBrowserModules(["./mail-settings.js"]);

// firstrun (round 34): the address just typed in Email to had to be typed again.
test("a test email starts with the first address in Email to", () => {
	assert.equal(firstAddress("ana@example.com, ben@example.com"), "ana@example.com");
	assert.equal(firstAddress("  ana@example.com; ben@example.com"), "ana@example.com");
	assert.equal(firstAddress(""), "");
	assert.equal(firstAddress(undefined), "");
});

// firstrun (round 35): Remove deleted the settings at once.
test("Remove asks first, naming the schedules that email through the settings", () => {
	assert.equal(removeQuestion([], false), "Remove these email settings? No schedule emails through them.");
	assert.equal(removeQuestion(["Morning"], true), "Remove these email settings and the saved password? 1 schedule emails through them: Morning. Its files are still written, but it sends nothing until email is set up again.");
	assert.match(removeQuestion(["A", "B", "C", "D", "E"], false), /5 schedules email through them: A, B, C and 2 more\. Their files are still written, but they send nothing/);
});

// A form of plain fields, each keeping its listeners, over the saved settings.
async function dialog(t, saved) {
	const { elements } = await import("./elements.js");
	const names = ["mailSettingsDialog", "mailSettingsForm", "mailSettingsStatus", "mailHost", "mailSecurity", "mailSecurityHint", "mailPort", "mailFrom", "mailUsername", "mailPassword", "mailPasswordNote", "mailProvider", "mailProviderNote", "mailProviderText", "mailProviderLink", "mailSignInHint", "mailRemove", "mailRemoveAsk", "mailRemoveQuestion", "mailRemoveKeep", "mailRemoveConfirm", "mailActions", "mailTest", "mailTestTo", "mailClose", "mailSave", "mailSettingsButton"];
	const before = Object.fromEntries(names.map((name) => [name, elements[name]]));
	const sent = [];
	const fetched = globalThis.fetch;
	t.after(() => { Object.assign(elements, before); globalThis.fetch = fetched; });
	for (const name of names) {
		const heard = {};
		elements[name] = { value: "", dataset: {}, heard, addEventListener: (type, run) => { heard[type] = run; }, focus() {}, showModal() {}, close() {}, setAttribute() {}, removeAttribute() {} };
	}
	globalThis.fetch = async (url, options = {}) => {
		if (options.method) sent.push(JSON.parse(options.body));
		return new Response(JSON.stringify(saved), { status: 200, headers: { "Content-Type": "application/json" } });
	};
	registerMailSettingsEvents();
	await openMailSettings();
	const type = (name, value) => { elements[name].value = value; elements[name].heard.input(); };
	return { elements, sent, type, save: () => elements.mailSettingsForm.heard.submit({ preventDefault() {} }) };
}

const gmail = { configured: true, host: "smtp.gmail.com", port: 587, security: "starttls", from: "ana@gmail.com", username: "ana@gmail.com", passwordSaved: true };

test("another server or user needs its own password", async (t) => {
	const { elements, sent, type, save } = await dialog(t, gmail);
	assert.match(elements.mailPassword.placeholder, /^Saved/);
	type("mailHost", "smtp.example.com");
	assert.equal(elements.mailPassword.placeholder, "Type the password for this server");
	await save();
	assert.equal(sent.length, 0, "nothing is saved without it");
	assert.match(elements.mailSettingsStatus.textContent, /Type the password for smtp\.example\.com/);
	type("mailHost", "smtp.gmail.com");
	assert.match(elements.mailPassword.placeholder, /^Saved/);
	type("mailUsername", "ben@gmail.com");
	assert.equal(elements.mailPassword.placeholder, "Type the password for this server");
});

test("an address that changes the saved server says so, and the user name follows it", async (t) => {
	const { elements, type } = await dialog(t, gmail);
	type("mailFrom", "ana@outlook.com");
	assert.notEqual(elements.mailHost.value, "smtp.gmail.com");
	assert.equal(elements.mailUsername.value, "ana@outlook.com");
	assert.match(elements.mailSettingsStatus.textContent, /server is now .*smtp\.gmail\.com/i);
	// An address of no known provider brings back what was saved.
	type("mailFrom", "ana@acme.example");
	assert.equal(elements.mailHost.value, "smtp.gmail.com");
	assert.equal(elements.mailUsername.value, "ana@acme.example");
	assert.equal(elements.mailSettingsStatus.textContent, "");
});
