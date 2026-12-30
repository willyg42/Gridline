// Where scheduled exports run: on this computer while Gridline is open, or on
// a hosted deployment's server, which emails the files, keeps none, and reads
// as whoever made the schedule. The server says which with the list.
import { elements } from "./elements.js";

let current = { hosted: false, owner: "" };
export const hosting = () => current;

export function noteHosting(body) {
	current = { hosted: body?.hosted === true, owner: body?.owner || "" };
	if (!current.hosted) return;
	if (elements.scheduledExportsFolder) elements.scheduledExportsFolder.hidden = true;
	if (elements.scheduleCaveat) {
		const strong = document.createElement("strong");
		strong.textContent = "The server runs it, with your computer off.";
		elements.scheduleCaveat.replaceChildren(strong, ` It reads as you, ${current.owner}, with the access you have at that time, and never as anyone else. After the server restarts, or if you have not come for 35 days, it waits until you open Gridline once. ${waitingText(body.schedules)}`);
	}
	if (elements.scheduleEmailLabel) elements.scheduleEmailLabel.textContent = "Email to";
	if (elements.scheduleNeeds) elements.scheduleNeeds.textContent = "Email is not set up here, and scheduled exports are only emailed. Tell whoever runs Gridline here.";
}

// waitingText says who is told when a schedule waits: only one with an address
// to be told at emails anyone.
export function waitingText(schedules = []) {
	if (schedules.length && schedules.every((schedule) => schedule.noticeTo)) return "You are emailed then.";
	return "You are emailed then only for a schedule that has an address under Email me here if it has to wait.";
}

// noticeAddress is what the form starts with for where the owner is told a
// schedule waits: the schedule's own, the last one they gave, or their sign-in
// name where that is an address.
export function noticeAddress(editing, schedules) {
	const given = editing?.noticeTo || [...schedules].reverse().find((schedule) => schedule.noticeTo)?.noticeTo;
	if (given) return given;
	return current.owner.includes("@") ? current.owner : "";
}

// noticeField shows the form's field on a hosted deployment, filled in until
// the person types their own.
export function noticeField(editing, schedules) {
	if (!elements.scheduleNoticeField) return;
	elements.scheduleNoticeField.hidden = !current.hosted;
	const input = elements.scheduleNoticeTo;
	if (input && !input.value) input.value = noticeAddress(editing, schedules);
}

// typedNotice is the field's part of what the form sends.
export const typedNotice = () => (current.hosted ? { noticeTo: String(elements.scheduleNoticeTo?.value || "").trim() } : {});

// browserZone is this browser's time zone, "America/Chicago": a schedule's
// time on a server is told in it.
export function browserZone() {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
	} catch {
		return "UTC";
	}
}

// hostedRecipientsProblem is what is missing where files are only emailed. An
// address outside the domains allowed is for the server to refuse, which
// records that it was asked for.
export function hostedRecipientsProblem(list, server) {
	if (!current.hosted) return "";
	if (!server.configured) return "Email is not set up here, and scheduled exports are only emailed. Tell whoever runs Gridline here.";
	if (!list.length) return "Give at least one person to email: the server keeps no files.";
	return "";
}

// whereText is the list's line on where the files go.
export const whereText = (folderName) => (current.hosted ? `The server runs these as you, ${current.owner}, and emails the files.` : `Files go to the ${folderName} folder.`);

// writtenStayText says what deleting a schedule leaves.
export const writtenStayText = () => (current.hosted ? "Files already emailed are not taken back, and its runs stay in Query history." : "Files it already wrote stay in the folder.");

// managedMailText is how the operator's mail server sends a file.
export function managedMailText(server) {
	const allowed = server.allowedDomains || [];
	return `Each run's file is emailed, attached, from ${server.from}.${allowed.length ? ` Only to addresses at ${allowed.join(", ")}.` : ""}`;
}
