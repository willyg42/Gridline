// File › Scheduled exports › Email settings: the mail server scheduled files
// are emailed through. The server keeps the settings; the password goes to
// this computer's password store and is never sent back, so the field is
// left empty to keep the one saved.
import { scopedFetch } from "./connection-scope.js";
import { elements } from "./elements.js";
import { keepFocus, whileBusy } from "./busy-button.js";
import { endingQuestion } from "./scheduled-exports-model.js";

const path = "/api/v1/mail-server";
let current = { configured: false };
let changed = () => {};

async function request(url, options = {}) {
	const response = await scopedFetch(url, options);
	const body = response.status === 204 ? {} : await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(body.error || "Email settings are not available");
	return body;
}

// mailServer is the mail server as last read: { configured, host, from, … }.
export const mailServer = () => current;

// loadMailServer reads the settings, or none where email is not offered.
export async function loadMailServer() {
	try {
		current = await request(path);
	} catch {
		current = { configured: false, unavailable: true };
	}
	return current;
}

function setStatus(text, error = false) {
	elements.mailSettingsStatus.textContent = text;
	elements.mailSettingsStatus.dataset.error = String(error);
}

// firstAddress is the first address in a list typed in Email to, or "".
export const firstAddress = (text) => String(text || "").split(/[\s,;]+/).find((part) => /^[^@]+@[^@]+$/.test(part)) || "";
let offeredTestTo = "";

function fill() {
	elements.mailHost.value = current.host || "";
	elements.mailSecurity.value = current.security || "starttls";
	elements.mailPort.value = current.port || "";
	elements.mailFrom.value = current.from || "";
	elements.mailUsername.value = current.username || "";
	elements.mailPassword.value = "";
	elements.mailPassword.placeholder = current.passwordSaved ? "Saved; type to change it" : "";
	elements.mailPasswordNote.textContent = current.sessionOnly
		? "This computer has no password store Gridline can use, so the password is kept only until Gridline closes."
		: "The password is kept in this computer's password store, not in a file.";
	elements.mailRemove.hidden = !current.configured;
	// The test starts with whom the schedule being made is for, until an address is typed.
	if (!elements.mailTestTo.value || elements.mailTestTo.value === offeredTestTo) {
		offeredTestTo = firstAddress(elements.scheduleEmailTo?.value) || current.from || "";
		elements.mailTestTo.value = offeredTestTo;
	}
	syncPort();
}

// syncPort shows the usual port for the security chosen.
function syncPort() {
	elements.mailPort.placeholder = { starttls: "587", tls: "465", none: "25" }[elements.mailSecurity.value] || "587";
}

function formBody() {
	const port = Number(elements.mailPort.value);
	return {
		host: elements.mailHost.value.trim(),
		security: elements.mailSecurity.value,
		...(Number.isInteger(port) && port > 0 ? { port } : {}),
		from: elements.mailFrom.value.trim(),
		username: elements.mailUsername.value.trim(),
		...(elements.mailPassword.value ? { password: elements.mailPassword.value } : {}),
	};
}

// failedTest is the server, as typed, whose last test send failed, so saving
// the same settings says the email may not arrive.
let failedTest = null;
const serverOf = (body) => JSON.stringify([body.host, body.port || 0, body.security, body.from, body.username]);

// firstSentence is what went wrong, without what to check. A server's name has
// dots too, but no space after them.
const firstSentence = (text) => String(text).split(/\.(?:\s|$)/)[0];

async function store() {
	try {
		const body = formBody();
		current = await request(path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
		fill();
		const warning = failedTest && failedTest.server === serverOf(body) ? ` The last test send failed (${firstSentence(failedTest.message)}), so scheduled emails may not arrive.` : "";
		// The dialog closes on a save, so the scheduled exports behind it say
		// so, once: writing it here too would be read from two places.
		changed(`Email settings saved. Scheduled exports with people to email send through ${current.host}.${warning}`);
		return true;
	} catch (error) {
		setStatus(error.message, true);
		return false;
	}
}

// save keeps the settings and, as a settings dialog does, closes; the
// scheduled exports behind it say they were saved, and the keyboard goes
// back to the button that opened it. A problem keeps the dialog open.
async function save(event) {
	event?.preventDefault();
	await whileBusy(elements.mailSave, async () => {
		if (await store()) {
			elements.mailSettingsDialog.close();
			// Back to Email settings…, the button that opened it.
			keepFocus(elements.mailSettingsButton);
		}
	});
}

async function test() {
	const to = elements.mailTestTo.value.trim();
	if (!to) {
		setStatus("Give the address to send the test to.", true);
		elements.mailTestTo.focus();
		return;
	}
	const question = endingQuestion([to], "send the test");
	if (question) {
		setStatus(question, true);
		elements.mailTestTo.focus();
		return;
	}
	await whileBusy(elements.mailTest, async () => {
		// The test uses the settings as typed, without saving them: Save
		// (or Close, to leave them as they were) is still the choice.
		const settings = formBody();
		setStatus(`Sending a test to ${to}…`);
		try {
			await request(`${path}/test`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to, settings }) });
			failedTest = null;
			const unsaved = !current.configured || serverOf(settings) !== serverOf(current) || Boolean(settings.password);
			setStatus(`Sent a test to ${to}. If it does not arrive, look in its junk folder.${unsaved ? " Save keeps these settings." : ""}`);
		} catch (error) {
			failedTest = { server: serverOf(formBody()), message: String(error.message || "it could not be sent") };
			setStatus(error.message, true);
		}
	});
}

async function remove() {
	try {
		await request(path, { method: "DELETE" });
		current = { configured: false, sessionOnly: current.sessionOnly };
		// Nothing of the settings removed stays in the form, the test address included.
		elements.mailTestTo.value = "";
		fill();
		setStatus("Removed, with its password. Schedules keep their people but send nothing until email is set up again.");
		changed();
		// The Remove button is gone with the settings: the keyboard starts again at the server.
		keepFocus(elements.mailHost);
	} catch (error) {
		setStatus(error.message, true);
	}
}

// openMailSettings shows the dialog over the scheduled exports.
export async function openMailSettings() {
	setStatus("");
	await loadMailServer();
	fill();
	elements.mailSettingsDialog.showModal();
	(current.configured ? elements.mailTestTo : elements.mailHost).focus();
}

// registerMailSettingsEvents wires the dialog; onChange runs after a save or a
// removal, for the schedules list to say what it now does.
export function registerMailSettingsEvents(onChange = () => {}) {
	if (!elements.mailSettingsDialog) return;
	changed = onChange;
	elements.mailSettingsForm.addEventListener("submit", save);
	elements.mailSecurity.addEventListener("change", syncPort);
	elements.mailTest.addEventListener("click", test);
	// Enter in the test's address sends the test, not Save, which closes the dialog.
	elements.mailTestTo.addEventListener("keydown", (event) => {
		if (event.key !== "Enter" || event.isComposing) return;
		event.preventDefault();
		if (!elements.mailTest.disabled && !event.repeat) test();
	});
	elements.mailRemove.addEventListener("click", remove);
	elements.mailClose.addEventListener("click", () => elements.mailSettingsDialog.close());
}
