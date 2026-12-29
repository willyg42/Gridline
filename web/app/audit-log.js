// File › Audit log: what people did on a hosted deployment that a steward
// answers for. A reviewer the operator named sees everybody's events, anyone
// else their own; the server decides which, whatever this page asks. A page of
// events is read at a time.
import { elements } from "./elements.js";
import { number } from "./format.js";
import { hosted } from "./hosted.js";
import { setLiveText } from "./live-text.js";
import { whileBusy } from "./busy-button.js";
import { auditActionName, auditFilterProblem, auditLines, auditQuery } from "./audit-log-model.js";

let next = "";
// asked numbers the readings, so a slow answer to earlier filters is dropped.
let asked = 0;
// The filters the list shows, for Show more: not those typed since.
let applied = {};

const filters = () => ({ person: elements.auditPerson.value, action: elements.auditAction.value, source: elements.auditSource.value, from: elements.auditFrom.value, to: elements.auditTo.value });

function setStatus(text, error = false) {
	setLiveText(elements.auditStatus, text);
	elements.auditStatus.dataset.error = String(error);
}

function when(iso) {
	const at = new Date(iso);
	return Number.isNaN(at.getTime()) ? "" : at.toLocaleString([], { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
}

function entry(event) {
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
			? "Everybody's events, newest first. You are one of the people named to review them. Cell values, filter values, typed text and messages are never recorded."
			: "Your own events, newest first. Only the people named to review the log see everybody's. Cell values, filter values, typed text and messages are never recorded.";
		elements.auditPerson.parentElement.hidden = !body.reviewer;
		if (elements.auditAction.options.length <= 1) elements.auditAction.append(...(body.actions || []).map((action) => new Option(auditActionName(action), action)));
		const rows = (body.events || []).map(entry);
		if (more) elements.auditList.append(...rows);
		else elements.auditList.replaceChildren(...rows);
		elements.auditMore.hidden = !next;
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
	elements.auditClose.addEventListener("click", () => elements.auditDialog.close());
	elements.auditDialog.addEventListener("close", () => { asked += 1; });
}
