import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";
import { offerable, signInText, runNeeds, startProblem } from "./sign-in-start-model.js";

const [start, { elements }] = await loadBrowserModules(["./sign-in-start.js", "./elements.js"]);
const on = (connection, more = {}) => ({ connection, ...more });

test("what is still needed is said beside the switch", () => {
	assert.match(runNeeds({}).join(" "), /on and awake at that time, with Gridline running.*missed happens once.*no window opens/);
	assert.match(runNeeds({ window: true }).join(" "), /opens minimized/);
	assert.equal(runNeeds().length, 2, "where it cannot start by itself, what a run needs is said all the same");
});

test("a program that moved, another copy, a temporary one and one turned off are named", () => {
	assert.match(startProblem({ other: "C:\\old\\gridline.exe", missing: true }), /^Gridline has moved: .*C:\\old\\gridline\.exe.*Turn this on/);
	assert.match(startProblem({ on: true, other: "/opt/two/gridline" }), /another copy of Gridline: \/opt\/two\/gridline/);
	assert.match(startProblem({ blocked: "temporary" }), /temporary folder/);
	assert.match(startProblem({ blocked: "system" }), /list of startup apps/);
	assert.equal(startProblem({ on: true }), "");
});

test("it says beforehand whether Gridline can sign in to Snowflake with nobody there", () => {
	const key = { connection: "ACME as ANA", method: "key_pair", alone: true };
	assert.deepEqual(signInText({ alone: false, why: "none" }, [on("demo data")]), { text: "", alone: true }, "the demo needs no sign-in");
	assert.deepEqual(signInText(key, [on("ACME as ana")]), { text: "It signs in to Snowflake by itself, to ACME as ANA with its key pair.", alone: true });
	assert.match(signInText({ ...key, method: "password" }, [on("ACME as ANA")]).text, /asks for a code or an approval, it cannot/);
	const browser = signInText({ connection: "ACME as ANA", method: "external_browser", alone: false, why: "browser" }, [on("ACME as ANA")]);
	assert.equal(browser.alone, false);
	assert.match(browser.text, /signs in on a page in your browser\. After each start, open Gridline and connect; a schedule that is due waits/);
	assert.match(signInText({ connection: "ACME as ANA", method: "pat", alone: false, why: "secret" }, [on("ACME as ANA")]).text, /the access token of ACME as ANA is not saved/);
	assert.match(signInText({ alone: false, why: "none" }, [on("ACME as ANA")]).text, /not saved as the connection to go back to/);
	const other = signInText(key, [on("ACME as ANA"), on("OTHER as BO"), on("THIRD as CY", { paused: true })]);
	assert.equal(other.alone, false);
	assert.match(other.text, /Schedules on OTHER as BO wait until you connect there/, "a paused schedule is left out");
	assert.match(signInText(key, [on("demo data")]).text, /Schedules on demo data wait while it is connected/);
});

test("it is offered with the first schedule only, where it would work", () => {
	assert.equal(offerable({ on: false }, [1]), true);
	for (const [state, schedules] of [[null, [1]], [{ on: true }, [1]], [{ on: false, blocked: "temporary" }, [1]], [{ on: false }, [1, 2]]]) assert.equal(offerable(state, schedules), false);
});

function server(t, answers) {
	const calls = [];
	const before = globalThis.fetch;
	t.after(() => { globalThis.fetch = before; });
	globalThis.fetch = async (path, options = {}) => {
		calls.push([options.method || "GET", path, options.body]);
		const [status, body] = answers(options.method || "GET", path, options.body);
		return { ok: status < 300, status, json: async () => body };
	};
	return calls;
}

test("the switch is hidden where the server does not offer it", async (t) => {
	server(t, () => [404, { error: "no" }]);
	await start.loadSignInStart();
	assert.equal(elements.signInStartField.hidden, true);
	assert.notEqual(elements.signInStart.hidden, true);
	assert.equal(start.startOffer([1]), "");
});

test("turning it on asks the server, and a refusal leaves it off and says why", async (t) => {
	const said = [];
	let change;
	elements.signInStartOn.addEventListener = (_, listener) => { change = listener; };
	start.registerSignInStart((text, error) => said.push([text, Boolean(error)]));
	let refuse = true;
	const calls = server(t, (method, path, body) => {
		if (method === "GET") return [200, { on: false, signIn: { alone: false, why: "none" } }];
		return refuse ? [409, { error: "it runs from a temporary folder" }] : [200, { on: JSON.parse(body).on }];
	});
	await start.loadSignInStart();
	start.showSignInStart([on("demo data")]);
	assert.equal(elements.signInStartField.hidden, false);
	assert.equal(elements.signInStartOn.checked, false, "off until it is turned on");
	elements.signInStartOn.checked = true;
	await change();
	assert.equal(elements.signInStartOn.checked, false);
	assert.deepEqual(said.at(-1), ["It runs from a temporary folder.", true]);
	refuse = false;
	elements.signInStartOn.checked = true;
	await change();
	assert.equal(elements.signInStartOn.checked, true);
	assert.match(said.at(-1)[0], /starts by itself from the next time you sign in/);
	assert.deepEqual(calls.at(-1), ["PUT", "/api/v1/sign-in-start", '{"on":true}'], "no program is named by the page");
	elements.signInStartOn.checked = false;
	await change();
	assert.match(said.at(-1)[0], /no longer starts/);
});
