const test = require("node:test");
const assert = require("node:assert/strict");
const { connectionId, switchWorkbook, requestBody, workbookKey, activeKey } = require("./connection.js");

function memoryStorage() {
	const data = new Map();
	return {
		getItem: (key) => (data.has(key) ? data.get(key) : null),
		setItem: (key, value) => data.set(key, String(value)),
		removeItem: (key) => data.delete(key),
	};
}

test("connection ids are case-insensitive and demo when disconnected", () => {
	assert.equal(connectionId({ state: "demo" }), "demo");
	assert.equal(connectionId(null), "demo");
	assert.equal(connectionId({ state: "connected", account: "Org-Acct", user: "Ada", database: "SALES" }), "org-acct|ada|sales");
});

test("each connection keeps its own workbook", () => {
	const storage = memoryStorage();
	storage.setItem(workbookKey, "demo-workbook");
	switchWorkbook(storage, "org|ada|sales");
	assert.equal(storage.getItem(workbookKey), null, "a new connection starts with a fresh workbook");
	storage.setItem(workbookKey, "sales-workbook");
	switchWorkbook(storage, "demo");
	assert.equal(storage.getItem(workbookKey), "demo-workbook");
	switchWorkbook(storage, "org|ada|sales");
	assert.equal(storage.getItem(workbookKey), "sales-workbook");
	assert.equal(storage.getItem(activeKey), "org|ada|sales");
});

test("switching to the same connection leaves the workbook alone", () => {
	const storage = memoryStorage();
	storage.setItem(workbookKey, "w");
	switchWorkbook(storage, "demo");
	assert.equal(storage.getItem(workbookKey), "w");
});

const base = {
	account: " org-acct ", user: " ada ", authMethod: "password", password: "pw", passcode: " 123456 ", token: "tok",
	privateKey: "", passphrase: "", warehouse: "WH", role: "", database: "SALES", schema: "", countMode: "exact",
	countCacheTable: "X.Y.Z", name: "", remember: false,
};

test("request bodies carry only the secrets for the chosen method", () => {
	const password = requestBody(base);
	assert.equal(password.password, "pw");
	assert.equal(password.passcode, "123456");
	assert.equal(password.token, undefined);
	assert.equal(password.countCacheTable, "", "cache table is only sent for async counts");

	const pat = requestBody({ ...base, authMethod: "pat" });
	assert.equal(pat.token, "tok");
	assert.equal(pat.password, undefined);

	const sso = requestBody({ ...base, authMethod: "external_browser" });
	assert.equal(sso.password, undefined);
	assert.equal(sso.token, undefined);
});

test("key pair accepts a pasted PEM or a file path", () => {
	const pem = requestBody({ ...base, authMethod: "key_pair", privateKey: "-----BEGIN PRIVATE KEY-----\nabc" });
	assert.ok(pem.privateKey.includes("BEGIN"));
	assert.equal(pem.privateKeyFile, undefined);
	const file = requestBody({ ...base, authMethod: "key_pair", privateKey: "C:\\keys\\rsa_key.p8" });
	assert.equal(file.privateKeyFile, "C:\\keys\\rsa_key.p8");
	assert.equal(file.privateKey, undefined);
});

test("remembering a connection sends its name", () => {
	const body = requestBody({ ...base, remember: true, name: " Prod " });
	assert.equal(body.remember, true);
	assert.equal(body.name, "Prod");
	assert.equal(requestBody(base).remember, undefined);
});

test("async counts send the cache table", () => {
	assert.equal(requestBody({ ...base, countMode: "async" }).countCacheTable, "X.Y.Z");
});
