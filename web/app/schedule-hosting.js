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
		elements.scheduleCaveat.replaceChildren(strong, ` It reads as you, ${current.owner}, with the access you have at that time, and never as anyone else. After the server restarts, or if you have not come for 35 days, it waits until you open Gridline once.`);
	}
	if (elements.scheduleEmailLabel) elements.scheduleEmailLabel.textContent = "Email to";
	if (elements.scheduleNeeds) elements.scheduleNeeds.textContent = "Email is not set up here, and scheduled exports are only emailed. Tell whoever runs Gridline here.";
}

// browserZone is this browser's time zone, "America/Chicago": a schedule's
// time on a server is told in it.
export function browserZone() {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
	} catch {
		return "UTC";
	}
}

// hostedRecipientsProblem is what is missing where files are only emailed.
export function hostedRecipientsProblem(list, server) {
	if (!current.hosted) return "";
	if (!server.configured) return "Email is not set up here, and scheduled exports are only emailed. Tell whoever runs Gridline here.";
	if (!list.length) return "Give at least one person to email: the server keeps no files.";
	const allowed = server.allowedDomains || [];
	const refused = allowed.length ? list.find((entry) => !allowed.includes(entry.replace(/>\s*$/, "").split("@").at(-1).toLowerCase())) : "";
	return refused ? `${refused} cannot be emailed from here; the domains allowed are ${allowed.join(", ")}.` : "";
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
