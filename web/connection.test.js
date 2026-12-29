const test = require("node:test");
const assert = require("node:assert/strict");
const Connection = require("./connection.js");
const { connectionId, switchWorkbook, requestBody, workbookKey, activeKey } = Connection;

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

test("each connection keeps its own workbook", async () => {
	const storage = memoryStorage();
	storage.setItem(workbookKey, "demo-workbook");
	await switchWorkbook(storage, "org|ada|sales");
	assert.equal(storage.getItem(workbookKey), null, "a new connection starts with a fresh workbook");
	storage.setItem(workbookKey, "sales-workbook");
	await switchWorkbook(storage, "demo");
	assert.equal(storage.getItem(workbookKey), "demo-workbook");
	await switchWorkbook(storage, "org|ada|sales");
	assert.equal(storage.getItem(workbookKey), "sales-workbook");
	assert.equal(storage.getItem(activeKey), "org|ada|sales");
});

test("switching to the same connection leaves the workbook alone", async () => {
	const storage = memoryStorage();
	storage.setItem(workbookKey, "w");
	await switchWorkbook(storage, "demo");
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

const { welcomeModel } = require("./connection.js");
const saved = [{ name: "Prod", account: "org-acct", user: "ada", authMethod: "external_browser" }, { name: "Batch", account: "org-b", authMethod: "key_pair" }];

test("the welcome card is the first screen when no worksheet has a table", () => {
	const model = welcomeModel({ current: { state: "demo" }, profiles: [], dismissed: false, pickerOpen: true });
	assert.deepEqual({ visible: model.visible, mode: model.mode, cards: model.cards.length }, { visible: true, mode: "first", cards: 0 });
});

test("saved connections become one-click cards with who and how", () => {
	const model = welcomeModel({ current: { state: "demo" }, profiles: saved, dismissed: false, pickerOpen: true });
	assert.deepEqual(model.cards[0], { name: "Prod", title: "Prod", detail: "ada @ org-acct", method: "Single sign-on", last: false });
	assert.deepEqual(model.cards[1], { name: "Batch", title: "Batch", detail: "org-b", method: "Key pair", last: false });
});

test("with saved connections but a worksheet open, it is a slim reconnect card", () => {
	assert.equal(welcomeModel({ current: { state: "demo" }, profiles: saved, dismissed: false, pickerOpen: false }).mode, "banner");
});

test("it stays away when connected, managed, dismissed, or with nothing to offer", () => {
	for (const input of [
		{ current: { state: "connected" }, profiles: saved, dismissed: false, pickerOpen: true },
		{ current: { state: "demo", managed: true }, profiles: saved, dismissed: false, pickerOpen: true },
		{ current: { state: "demo" }, profiles: saved, dismissed: true, pickerOpen: true },
		{ current: { state: "demo" }, profiles: [], dismissed: false, pickerOpen: false },
		{ current: null, profiles: saved, dismissed: false, pickerOpen: true },
	]) assert.equal(welcomeModel(input).visible, false, JSON.stringify(input));
});

const { reconnectPlan } = require("./connection.js");
const mixed = [
	{ name: "Prod SSO", account: "org-a", user: "ada", authMethod: "external_browser" },
	{ name: "Batch", account: "org-b", user: "svc", authMethod: "key_pair" },
	{ name: "Token", account: "org-c", user: "bot", authMethod: "pat" },
	{ name: "Legacy", account: "org-d", user: "old", authMethod: "password" },
];
const demo = { state: "demo" };

test("the last used connection leads the welcome cards and is marked", () => {
	const model = welcomeModel({ current: demo, profiles: mixed, lastProfile: "Token", dismissed: false, pickerOpen: false });
	assert.equal(model.cards[0].name, "Token");
	assert.equal(model.cards[0].last, true);
	assert.deepEqual(model.cards.slice(1).map((card) => card.name), ["Prod SSO", "Batch", "Legacy"]);
});

test("only silent sign-in methods reconnect on launch", () => {
	for (const [name, want] of [["Batch", "Batch"], ["Token", "Token"], ["Prod SSO", null], ["Legacy", null]]) {
		assert.equal(reconnectPlan({ current: demo, profiles: mixed, lastProfile: name, dismissed: false, attempted: false }), want, name);
	}
});

test("reconnecting is skipped when connected, managed, dismissed, already tried, or nothing was used", () => {
	const base = { current: demo, profiles: mixed, lastProfile: "Batch", dismissed: false, attempted: false };
	assert.equal(reconnectPlan(base), "Batch");
	for (const change of [{ current: { state: "connected" } }, { current: { state: "demo", managed: true } }, { dismissed: true }, { attempted: true }, { lastProfile: "" }, { lastProfile: "Gone" }, { current: null }]) {
		assert.equal(reconnectPlan({ ...base, ...change }), null, JSON.stringify(change));
	}
});

const { sentence } = require("./connection.js");
test("server messages read as sentences", () => {
	assert.equal(sentence("set a private key"), "Set a private key.");
	assert.equal(sentence("Account not found."), "Account not found.");
	assert.equal(sentence("  is it up? "), "Is it up?");
	assert.equal(sentence(""), "");
});

test("a pasted address resolves to the account it names", () => {
	const { accountFromInput, accountHint } = Connection;
	assert.equal(accountFromInput("https://app.snowflake.com/myorg/myacct/#/homepage"), "myorg-myacct");
	assert.equal(accountFromInput("app.snowflake.com/us-east-2.aws/xy12345/worksheets"), "xy12345.us-east-2.aws");
	assert.equal(accountFromInput(" https://myorg-myacct.snowflakecomputing.com/console#/ "), "myorg-myacct");
	assert.equal(accountFromInput("xy12345.us-east-1.snowflakecomputing.com"), "xy12345.us-east-1");
	assert.equal(accountHint("myorg-myacct"), "");
	assert.equal(accountHint(""), "");
	assert.equal(accountHint("https://myorg-myacct.snowflakecomputing.com"), "Will connect to account myorg-myacct");
	assert.match(accountHint("my company account"), /Paste your account identifier/);
});

test("an added connection is remembered when asked, like the main one", () => {
	const values = {
		account: " org-east ", user: "ANA", authMethod: "password", password: "pw", passcode: "", token: "", privateKey: "", passphrase: "",
		warehouse: "WH", role: "", database: "", schema: "", countMode: "exact", countCacheTable: "", remember: true, name: "Prod",
	};
	const body = Connection.addRequestBody(values);
	assert.equal(body.account, "org-east");
	assert.equal(body.remember, true);
	assert.equal(body.name, "Prod");
	assert.equal("remember" in Connection.addRequestBody({ ...values, remember: false }), false, "not remembered unless ticked");
});

test("a table's label finds the saved connection it was made on", () => {
	const profiles = [
		{ name: "ben@org-west ANALYST", account: "org-west", user: "ben", role: "ANALYST" },
		{ name: "ben@org-west ADMIN", account: "org-west", user: "ben", role: "ADMIN" },
		{ name: "main", account: "org-main", user: "ada" },
	];
	assert.equal(Connection.savedProfileFor(profiles, "ben @ org-west · ADMIN").name, "ben@org-west ADMIN");
	assert.equal(Connection.savedProfileFor(profiles, "BEN @ ORG-WEST · analyst").name, "ben@org-west ANALYST");
	assert.equal(Connection.savedProfileFor(profiles, "ada @ org-main").name, "main");
	assert.equal(Connection.savedProfileFor(profiles, "ben @ org-west"), null, "a role must match");
	assert.equal(Connection.savedProfileFor(profiles, ""), null);
	assert.equal(Connection.savedProfileFor([], "ada @ org-main"), null);
});

test("the dialog and the request scope name a connection the same way", async () => {
	const { connectionLabel } = await import("./app/connection-scope.js");
	for (const info of [
		{ state: "connected", account: "org-east", user: "ANA", role: "READER" },
		{ state: "connected", account: "org-west", user: "ANA" },
		{ state: "connected", account: "org-west" },
		{ state: "demo" },
		null,
	]) assert.equal(Connection.extraLabel(info), connectionLabel(info));
});

test("a remembered label gives back who, where and which role", () => {
	for (const info of [
		{ state: "connected", account: "org-east", user: "ANA", role: "READER" },
		{ state: "connected", account: "org-west", user: "ANA" },
		{ state: "connected", account: "org-west" },
	]) {
		const parsed = Connection.parseLabel(Connection.extraLabel(info));
		assert.deepEqual(parsed, { user: info.user || "", account: info.account, role: info.role || "" });
	}
	assert.deepEqual(Connection.parseLabel(""), { user: "", account: "", role: "" });
});

test("the note under the sign-in says what is kept for the method chosen", () => {
	const { secretNote } = Connection;
	assert.match(secretNote("external_browser", false), /never sees your password/);
	assert.doesNotMatch(secretNote("external_browser", true), /password store|keychain|key\b/);
	assert.match(secretNote("pat", false), /^Not remembered: your access token is held in Gridline's memory only/);
	assert.match(secretNote("pat", true), /^Your access token goes to this computer's password store, not to a file\.$/);
	assert.match(secretNote("password", false), /your password is held/);
	assert.match(secretNote("key_pair", true), /passphrase, and a key you paste, go/);
});

// firstrun (round 34): the browser's own bubble covered the help on finding an account.
test("a box left empty is named in the form's own words, account first", () => {
	const { missingField } = Connection;
	assert.equal(missingField({ account: " ", user: "" }).field, "account");
	assert.deepEqual(missingField({ account: "myorg-myacct", user: "" }), { field: "user", message: "Type the name you sign in to Snowflake with." });
	assert.equal(missingField({ account: "myorg-myacct", user: "ANA" }), null);
});

test("a page opened while Gridline reconnects by itself says so", () => {
	const { reconnectingText } = require("./connection.js");
	assert.equal(reconnectingText({ profile: "Batch", trying: true }), "Reconnecting to Batch…");
	assert.match(reconnectingText({ profile: "Batch", trying: false }), /cannot be reached yet\. Gridline tries Batch again by itself/);
});
