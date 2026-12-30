// "Start Gridline when I sign in to this computer", in Scheduled exports: a
// local Gridline runs schedules only while it runs. Off until the person turns
// it on. A hosted server, and a system it is not supported on, answer 404 and
// the switch stays hidden: what a run needs is said all the same.
import { scopedFetch } from "./connection-scope.js";
import { elements } from "./elements.js";
import { hosting } from "./schedule-hosting.js";
import { changedStartText, offerable, offerText, signInText, runNeeds, startProblem } from "./sign-in-start-model.js";

const path = "/api/v1/sign-in-start";
const offeredKey = "gridline:sign-in-start-offered";
let current = null;
let listed = [];
let say = () => {};

async function send(url, options) {
	const response = await scopedFetch(url, options);
	const body = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(body.error || "This computer did not take the change");
	return body;
}

// loadSignInStart reads how it stands, each time the dialog opens.
export async function loadSignInStart() {
	const body = await send(path).catch(() => null);
	current = typeof body?.on === "boolean" ? body : null;
	render();
}

// showSignInStart says it for the schedules there are now.
export function showSignInStart(schedules) {
	listed = schedules;
	render();
}

function render() {
	const box = elements.signInStart;
	if (!box) return;
	place();
	// A server runs its schedules with nobody's computer on.
	if (elements.signInStartMore) elements.signInStartMore.hidden = hosting().hosted;
	elements.signInStartHint.replaceChildren(...runNeeds(current).map((text) => {
		const line = document.createElement("li");
		line.textContent = text;
		return line;
	}));
	if (elements.signInStartField) elements.signInStartField.hidden = !current;
	if (!current) {
		for (const part of [elements.signInStartProblem, elements.signInStartAccount, elements.signInStartQuit]) part.hidden = true;
		return;
	}
	elements.signInStartOn.checked = current.on;
	const problem = startProblem(current);
	elements.signInStartProblem.textContent = problem;
	elements.signInStartProblem.hidden = !problem;
	const { text, alone } = signInText(current.signIn, listed);
	elements.signInStartAccount.textContent = text;
	elements.signInStartAccount.hidden = !text;
	elements.signInStartAccount.classList.toggle("schedule-warning", !alone);
	elements.signInStartQuit.hidden = !current.canQuit;
}

// place puts it under the schedules there are, or under the form for a first
// one, which comes before it then.
function place() {
	const after = listed.length ? elements.scheduledExportsList : elements.scheduleAnother;
	if (after?.after && after.nextElementSibling !== elements.signInStart) after.after(elements.signInStart);
}

// startOffer is the sentence offered once, after the first schedule is made.
export function startOffer(schedules) {
	if (!offerable(current, schedules)) return "";
	try {
		if (localStorage.getItem(offeredKey)) return "";
		localStorage.setItem(offeredKey, "1");
	} catch { /* offered again another time */ }
	return ` ${offerText}`;
}

async function change() {
	const box = elements.signInStartOn;
	const on = box.checked;
	try {
		current = await send(path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on }) });
		say(changedStartText(current));
	} catch (error) {
		say(`${error.message.charAt(0).toUpperCase()}${error.message.slice(1)}.`, true);
	}
	render();
}

async function quit() {
	try {
		await send("/api/v1/quit", { method: "POST" });
		elements.signInStartQuit.hidden = true;
		say("Gridline has quit. Schedules wait until it starts again; you can close this page.");
	} catch (error) {
		say(`${error.message.charAt(0).toUpperCase()}${error.message.slice(1)}.`, true);
	}
}

// registerSignInStart: `status` says what happened in the dialog's own line.
export function registerSignInStart(status) {
	say = status;
	elements.signInStartOn?.addEventListener("change", change);
	elements.signInStartQuit?.addEventListener("click", quit);
}
