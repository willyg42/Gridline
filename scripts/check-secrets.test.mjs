// Fake secrets are assembled at run time so this file never contains one.
import assert from "node:assert/strict";
import test from "node:test";
import { forbiddenName, scanForValues, scanText, secretValues } from "./check-secrets.mjs";

const dash = "-----";
const keyBlock = (body) => `${dash}BEGIN PRIVATE KEY${dash}\n${body}\n${dash}END PRIVATE KEY${dash}`;
const body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7".repeat(2);

test("a private key with material is found, a header alone is not", () => {
	assert.deepEqual(scanText(keyBlock(body)).map((f) => f.rule), ["private key block"]);
	assert.deepEqual(scanText(`pem.Decode for ${dash}BEGIN PRIVATE KEY${dash} blocks`), []);
	assert.equal(scanText(`"${dash}BEGIN PRIVATE KEY${dash}\n${body}"`).length, 1);
});

test("account hosts: real ones fail, placeholders pass", () => {
	assert.equal(scanText("https://" + "acme" + "-prod42.snowflakecomputing.com/").length, 1);
	assert.equal(scanText("xy12345.us-east-1.snowflakecomputing.com").length, 0);
	assert.equal(scanText("https://myorg-myacct.snowflakecomputing.com").length, 0);
	assert.equal(scanText("<account>.snowflakecomputing.com").length, 0);
});

test("secret variables: literals fail, placeholders and paths pass", () => {
	assert.equal(scanText("SNOWFLAKE_PASSWORD=" + "hunter2hunter2").length, 1);
	assert.equal(scanText('GRIDLINE_LIVE_PASSPHRASE: "' + 'abcdef123456"').length, 1);
	assert.equal(scanText("SNOWFLAKE_PASSWORD=").length, 0);
	assert.equal(scanText("SNOWFLAKE_PRIVATE_KEY_PASSPHRASE=change-me").length, 0);
	assert.equal(scanText("SNOWFLAKE_PRIVATE_KEY_PASSPHRASE_FILE=/secrets/x.passphrase").length, 0);
	assert.equal(scanText("SNOWFLAKE_TOKEN_FILE=/snowflake/session/token").length, 0);
});

test("tokens and cloud keys fail", () => {
	const part = "abcdefghijklmnopqrstuvwxyz0123456789";
	assert.equal(scanText(`Bearer eyJ${part}.${part}.${part}`).length, 1);
	assert.equal(scanText("AKIA" + "ABCDEFGHIJKLMNOP").length, 1);
});

test("the report names the rule, never the text", () => {
	const findings = scanText("SNOWFLAKE_PASSWORD=" + "hunter2hunter2");
	assert.equal(JSON.stringify(findings).includes("hunter2"), false);
});

test("forbidden file names", () => {
	for (const name of [".env", ".env.local", "a/b/key.p8", "x.pem", "id_rsa", "rsa_key.pub.p12", ".gridline-dev/live.env"]) {
		assert.ok(forbiddenName(name), name);
	}
	for (const name of [".env.example", "README.md", "devtest/setup.sql", "web/app.js"]) assert.equal(forbiddenName(name), null, name);
});

test("literal values from a private settings file are searched for", () => {
	const settings = ["# comment", "GRIDLINE_LIVE_ACCOUNT=acme-lab77", "GRIDLINE_LIVE_USER=svc_lab", "GRIDLINE_LIVE_WAREHOUSE=GRIDLINE_DEV_WH", "GRIDLINE_LIVE_PRIVATE_KEY_FILE=/k.p8", "SNOWFLAKE_PASSWORD=change-me"].join("\n");
	const values = secretValues(settings, () => `${dash}BEGIN PRIVATE KEY${dash}\n${body}\n${dash}END PRIVATE KEY${dash}`);
	const labels = values.map((v) => v.label);
	assert.ok(labels.includes("GRIDLINE_LIVE_ACCOUNT") && labels.includes("GRIDLINE_LIVE_USER") && labels.includes("GRIDLINE_LIVE_PRIVATE_KEY_FILE"));
	assert.ok(!labels.includes("GRIDLINE_LIVE_WAREHOUSE") && !labels.includes("SNOWFLAKE_PASSWORD"));
	assert.deepEqual(scanForValues(Buffer.from("connect to ACME-LAB77 now"), values), ["GRIDLINE_LIVE_ACCOUNT"]);
	assert.deepEqual(scanForValues(Buffer.from("nothing here"), values), []);
	assert.deepEqual(scanForValues(Buffer.from(`x ${body} y`), values), ["GRIDLINE_LIVE_PRIVATE_KEY_FILE"]);
});
