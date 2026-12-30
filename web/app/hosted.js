// What a hosted deployment says of itself: who the person is, whether it keeps
// a shared audit log, and, in the hosted demo, the people to choose from. A
// local run says none of this, and everything here then stays out of sight.
import { elements } from "./elements.js";
import { showToast } from "./toast.js";

let current = { person: "", audit: false, demoPeople: [] };
export const hosted = () => current;

const json = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const post = (url, body) => fetch(url, json("POST", body));

function renderPerson() {
	const box = elements.hostedPerson;
	if (!box) return;
	box.hidden = !current.person;
	if (!current.person) return;
	if (!current.demoPeople.length) {
		box.textContent = `Signed in as ${current.person}`;
		return;
	}
	const label = document.createElement("label");
	label.title = "The hosted demo: several people share this server. Choose whose screen to see. Signing in decides it in a real deployment.";
	const select = document.createElement("select");
	for (const { name, role } of current.demoPeople) select.append(new Option(`${name} · ${role}`, name, false, name === current.person));
	select.addEventListener("change", async () => {
		try {
			const response = await post("/api/v1/demo-person", { name: select.value });
			if (!response.ok) throw new Error((await response.json()).error);
			location.reload();
		} catch (error) {
			select.value = current.person;
			showToast(error.message || "The person could not be changed");
		}
	});
	label.append("Hosted demo, as ", select);
	box.replaceChildren(label);
}

export async function loadHosted() {
	try {
		const response = await fetch("/api/v1/connection");
		const body = response.ok ? await response.json() : {};
		current = { person: body.person || "", audit: body.audit === true, demoPeople: body.demoPeople || [] };
	} catch { /* a local run, or none to ask */ }
	renderPerson();
	// The log is on the server, for whoever runs it, not on this computer.
	if (elements.openLogFolder) elements.openLogFolder.hidden = Boolean(current.person);
	return current;
}

// noteWorkbook says which of the server's workbooks is open (its ID), "" for
// none: the audit log names it beside a restriction.
let workbook = "";
export function noteWorkbook(id) {
	workbook = id || "";
}

// noteRestricted puts a restriction in the shared audit log. It stands whether
// or not the log answers: the server keeps the entry for another try.
export function noteRestricted(source, key, how = "") {
	if (current.audit) post("/api/v1/audit/restrictions", { source, columns: [key], how, workbook }).catch(() => {});
}

// mayLift asks the server to log a restriction about to be lifted: null where
// there is no shared log, else a promise of whether it may be. When it cannot
// be logged the restriction stays, and the message says why.
export function mayLift(source, key, how = "") {
	if (!current.audit) return null;
	return post("/api/v1/audit/restrictions", { lift: true, source, columns: [key], how, workbook }).then(async (response) => {
		if (response.ok) return true;
		const body = await response.json().catch(() => ({}));
		showToast(body.error || "The restriction stays: lifting it could not be logged.");
		return false;
	}, () => {
		showToast("The restriction stays: the server that logs it did not answer.");
		return false;
	});
}
