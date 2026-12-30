// File › Audit log: what people did on a hosted deployment that a steward
// answers for. A reviewer the operator named sees everybody's events, anyone
// else their own; the server decides which, whatever this page asks. A page of
// events is read at a time.
import { elements } from "./elements.js";
import { number } from "./format.js";
import { hosted } from "./hosted.js";
import { setLiveText } from "./live-text.js";
import { whileBusy } from "./busy-button.js";
import { auditActionName, auditFilterProblem, auditLines, auditQuery, fileTakenText, pausable } from "./audit-log-model.js";

let next = "";
// asked numbers the readings, so a slow answer to earlier filters is dropped.
let asked = 0;
// The filters the list shows, for Show more: not those typed since.
let applied = {};
// The schedules met in the list so far, newest event first.
let met = new Set();

const filters = () => ({ person: elements.auditPerson.value, action: elements.auditAction.value, source: elements.auditSource.value, from: elements.auditFrom.value, to: elements.auditTo.value, restricted: elements.auditRestricted.checked });

function setStatus(text, error = false) {
	setLiveText(elements.auditStatus, text);
	elements.auditStatus.dataset.error = String(error);
}

function when(iso) {
	const at = new Date(iso);
	return Number.isNaN(at.getTime()) ? "" : at.toLocaleString([], { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
}

// pauseAction offers to hold back the schedule an event is of. It asks in the
// row first; whose schedule it is can resume it.
function pauseAction(event) {
	const row = document.createElement("span");
	row.className = "audit-pause";
	const button = (text, run, name = text) => {
		const made = document.createElement("button");
		made.type = "button";
		made.className = "row-action";
		made.textContent = text;
		made.setAttribute("aria-label", name);
		made.addEventListener("click", run);
		return made;
	};
	const ask = button("Pause schedule…", () => {
		const question = document.createElement("span");
		question.textContent = `Pause ${event.subject} of ${event.person}? It sends nothing until they resume it, and they see that you paused it.`;
		// Optional: the owner sees it on the schedule, and the log keeps it.
		const label = document.createElement("label");
		label.className = "audit-pause-reason";
		const reason = document.createElement("input");
		reason.type = "text";
		reason.maxLength = 300;
		reason.autocomplete = "off";
		label.append("Reason, for them and the log (optional) ", reason);
		const keep = button("Keep", () => {
			row.replaceChildren(ask);
			ask.focus();
		}, `Keep ${event.subject} running`);
		const yes = button("Pause", () => whileBusy(yes, async () => {
			const response = await fetch(`/api/v1/audit/schedules/${encodeURIComponent(event.subjectId)}/pause`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: reason.value }) }).catch(() => null);
			if (!response?.ok) {
				const body = await response?.json().catch(() => ({}));
				setStatus(body?.error || "The schedule could not be paused; try again shortly", true);
				return;
			}
			await read();
			setStatus(`Paused ${event.subject} of ${event.person}. They can resume it.`);
			elements.auditShow.focus();
		}), `Pause ${event.subject} of ${event.person}`);
		row.replaceChildren(question, label, yes, keep);
		reason.focus();
	}, `Pause schedule ${event.subject} of ${event.person}`);
	row.append(ask);
	return row;
}

// takeFile saves the events of the filters the list shows as a CSV file. The
// server records that before it gives them.
async function takeFile() {
	try {
		const response = await fetch(auditQuery(applied, "", "/api/v1/audit/file"), { method: "POST" });
		if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "The file could not be made");
		const link = document.createElement("a");
		link.href = URL.createObjectURL(await response.blob());
		link.download = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") || "")?.[1] || "Audit log.csv";
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 10000);
		setStatus(fileTakenText(Number(response.headers.get("X-Gridline-Events")), response.headers.get("X-Gridline-More") === "1", (value) => number.format(value)));
	} catch (error) {
		setStatus(error.message, true);
	}
}

function entry(event, mayPause) {
	const item = document.createElement("li");
	const title = document.createElement("strong");
	title.textContent = `${auditActionName(event.action)}${event.subject ? `: ${event.subject}` : ""}`;
	const who = document.createElement("span");
	who.className = "audit-who";
	const time = document.createElement("time");
	time.dateTime = event.at;
	time.textContent = when(event.at);
	who.append(event.person, " · ", time);
	item.append(title, who, ...auditLines(event, (value) => number.format(value)).map((text) => {
		const line = document.createElement("span");
		line.className = "audit-line";
		line.textContent = text;
		return line;
	}));
	if (mayPause) item.append(pauseAction(event));
	return item;
}

async function read(more = false) {
	const mine = (asked += 1);
	if (!more) applied = filters();
	const problem = auditFilterProblem(applied);
	if (problem) return setStatus(problem, true);
	try {
		const response = await fetch(auditQuery(applied, more ? next : ""));
		const body = await response.json().catch(() => ({}));
		if (mine !== asked) return undefined;
		if (!response.ok) throw new Error(body.error || "The audit log could not be read");
		next = body.next || "";
		elements.auditAbout.textContent = body.reviewer
			? "Everybody's events, newest first. You are one of the people named to review them. Cell values, filter values, formulas and messages are never recorded."
			: "Your own events, newest first. Only the people named to review the log see everybody's. Cell values, filter values, formulas and messages are never recorded.";
		elements.auditPerson.parentElement.hidden = !body.reviewer;
		if (elements.auditAction.options.length <= 1) elements.auditAction.append(...(body.actions || []).map((action) => new Option(auditActionName(action), action)));
		if (!more) met = new Set();
		const events = body.events || [];
		const offered = new Set(body.reviewer && body.schedules ? pausable(events, body.who, met) : []);
		const rows = events.map((event) => entry(event, offered.has(event)));
		if (more) elements.auditList.append(...rows);
		else elements.auditList.replaceChildren(...rows);
		elements.auditMore.hidden = !next;
		elements.auditFile.disabled = !elements.auditList.children.length;
		const count = elements.auditList.children.length;
		setStatus(`${body.trouble ? `${body.trouble} ` : ""}${count ? `${number.format(count)} ${count === 1 ? "event" : "events"} listed${next ? "; there are more" : ""}.` : "No events match."}`, Boolean(body.trouble));
		// The keyboard goes on at the first event added.
		if (more && rows[0]) {
			rows[0].tabIndex = -1;
			rows[0].focus();
		}
	} catch (error) {
		if (mine === asked) setStatus(error.message, true);
	}
	return undefined;
}

export function registerAuditLogEvents() {
	if (!elements.auditLogButton) return;
	elements.auditLogButton.hidden = !hosted().audit;
	if (!hosted().audit) return;
	elements.auditLogButton.addEventListener("click", () => {
		elements.auditForm.reset();
		elements.auditList.replaceChildren();
		elements.auditMore.hidden = true;
		setStatus("Reading the log…");
		elements.auditDialog.showModal();
		read();
	});
	elements.auditForm.addEventListener("submit", (event) => {
		event.preventDefault();
		whileBusy(elements.auditShow, () => read());
	});
	elements.auditMore.addEventListener("click", () => whileBusy(elements.auditMore, () => read(true)));
	elements.auditFile.addEventListener("click", () => whileBusy(elements.auditFile, takeFile));
	elements.auditClose.addEventListener("click", () => elements.auditDialog.close());
	elements.auditDialog.addEventListener("close", () => { asked += 1; });
}
