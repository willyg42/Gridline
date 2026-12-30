import test from "node:test";
import assert from "node:assert/strict";
import { appPassword, providerOfAddress, providerOfHost } from "./mail-providers.js";

test("a common provider's address gives its server, port and security", () => {
	const settings = (address) => {
		const provider = providerOfAddress(address);
		return provider && [provider.host, provider.port, provider.security];
	};
	assert.deepEqual(settings("ana@gmail.com"), ["smtp.gmail.com", 587, "starttls"]);
	assert.deepEqual(settings(" Ana@Hotmail.com "), ["smtp-mail.outlook.com", 587, "starttls"]);
	assert.deepEqual(settings("ana@yahoo.co.uk"), ["smtp.mail.yahoo.com", 465, "tls"]);
	assert.deepEqual(settings("ana@me.com"), ["smtp.mail.me.com", 587, "starttls"]);
	assert.equal(settings("ana@company.com"), null);
	assert.equal(settings("ana@gmail.com.example.com"), null);
	assert.equal(settings("ana@"), null);
	assert.equal(providerOfHost("SMTP.gmail.com").id, "gmail");
	assert.equal(providerOfHost("smtp.example.com"), null);
});

test("an app password pasted with its spaces is sent without them to Gmail alone", () => {
	assert.equal(appPassword("abcd efgh ijkl mnop", "smtp.gmail.com"), "abcdefghijklmnop");
	assert.equal(appPassword("abcd efgh ijkl mnop", "smtp.example.com"), "abcd efgh ijkl mnop");
	assert.equal(appPassword("a passphrase with spaces", "smtp.gmail.com"), "a passphrase with spaces");
});
