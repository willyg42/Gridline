// File › Scheduled exports › Email settings: the mail server scheduled files
// are emailed through. The server keeps the settings; the password goes to
// this computer's password store and is never sent back, so the field is
// left empty to keep the one saved. That one is only for the server and user
// name it was saved with: for any other it is typed again.
import { scopedFetch } from "./connection-scope.js";
import { elements } from "./elements.js";
import { keepFocus, whileBusy } from "./busy-button.js";
import { endingQuestion, namesText } from "./scheduled-exports-model.js";
import { appPassword, mailProviders, providerOfAddress, providerOfHost } from "./mail-providers.js";

const path = "/api/v1/mail-server";
let current = { configured: false };
let changed = () => {};
// The schedules that email through these settings, by name.
let emailing = () => [];
// What to do once the dialog closes, told whether settings were saved: set
// where a form sent the person here before it could go on.
let goBack = null;
let savedHere = false;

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
	// A user name that is the saved address, at a known provider, was filled
	// in with it, and goes on following the address.
	offeredUser = providerOfHost(current.host) && current.username === current.from ? current.username || "" : "";
	movedSaid = false;
	elements.mailPasswordNote.textContent = current.sessionOnly
		? "This computer has no password store Gridline can use, so the password is kept only until Gridline closes."
		: "The password is kept in this computer's password store, not in a file.";
	elements.mailRemove.hidden = !current.configured;
	// The test starts with whom the schedule being made is for, until an address is typed.
	if (!elements.mailTestTo.value || elements.mailTestTo.value === offeredTestTo) {
		offeredTestTo = firstAddress(elements.scheduleEmailTo?.value) || current.from || "";
		elements.mailTestTo.value = offeredTestTo;
	}
	filledFor = "";
	showProvider();
	syncPort();
}

// filledFor is the provider whose server was filled in from the address typed,
// so an address changed to another's takes its server out again.
let filledFor = "";

// offeredUser is the user name filled in from the address, and movedSaid that
// the status says the address changed the saved server.
let offeredUser = "";
let movedSaid = false;

const hostName = (host) => String(host || "").trim().replace(/^\[|\]$/g, "").toLowerCase();

// needsPassword says the server or user in the form is not the one the saved
// password was typed for.
const needsPassword = () => Boolean(current.configured && current.passwordSaved) &&
	(hostName(elements.mailHost.value) !== hostName(current.host) || elements.mailUsername.value.trim() !== (current.username || ""));

function showPassword() {
	elements.mailPassword.placeholder = !current.passwordSaved ? "" : needsPassword() ? "Type the password for this server" : "Saved; type to change it";
}

// showProvider says which provider the server is, and what its password is.
function showProvider() {
	showPassword();
	if (!elements.mailProvider) return;
	const provider = providerOfHost(elements.mailHost.value);
	elements.mailProvider.value = provider?.id || "";
	elements.mailProviderNote.hidden = !provider;
	elements.mailProviderText.textContent = provider?.note || "";
	elements.mailProviderLink.hidden = !provider?.link;
	if (provider?.link) Object.assign(elements.mailProviderLink, { href: provider.link.href, textContent: provider.link.text });
	// Said for every other server, in general.
	elements.mailSignInHint.hidden = Boolean(provider);
	elements.mailSecurityHint.hidden = Boolean(provider) || elements.mailSecurity.value === "none";
}

// useProvider fills in a provider's server, and the user name it signs in
// with: the address sent from.
function useProvider(provider) {
	elements.mailHost.value = provider.host;
	elements.mailPort.value = String(provider.port);
	elements.mailSecurity.value = provider.security;
	const from = elements.mailFrom.value.trim();
	const filled = offeredUser && elements.mailUsername.value === offeredUser;
	if (from && (filled || !elements.mailUsername.value.trim() && providerOfAddress(from) === provider)) {
		elements.mailUsername.value = offeredUser = from;
	}
	syncPort();
	showProvider();
}

// addressTyped fills the server in from the address sent from. A server typed
// by hand, such as a company's, is left as it is.
function addressTyped() {
	const host = elements.mailHost.value.trim();
	const from = elements.mailFrom.value.trim();
	const provider = providerOfAddress(from);
	if (provider && (!host || providerOfHost(host))) {
		useProvider(provider);
		filledFor = provider.id;
	} else if (!provider && filledFor && providerOfHost(host)?.id === filledFor) {
		// Gone to another address: what was filled in for the last one goes,
		// and the saved server, if any, comes back.
		elements.mailHost.value = current.host || "";
		elements.mailPort.value = current.port || "";
		elements.mailSecurity.value = current.security || "starttls";
		if (elements.mailUsername.value === offeredUser) {
			elements.mailUsername.value = offeredUser = current.configured && firstAddress(from) ? from : "";
		}
		filledFor = "";
		syncPort();
		showProvider();
	} else if (offeredUser && elements.mailUsername.value === offeredUser && firstAddress(from)) {
		elements.mailUsername.value = offeredUser = from;
		showProvider();
	}
	sayMoved();
}

// sayMoved says that the address changed a server already saved, so that is
// never done unnoticed.
function sayMoved() {
	const host = elements.mailHost.value.trim();
	const moved = Boolean(current.configured && current.host && filledFor && host && hostName(host) !== hostName(current.host));
	if (moved) setStatus(`The server is now ${host}, filled in for this address; ${current.host} was saved. Close keeps what was saved.`);
	else if (movedSaid) setStatus("");
	movedSaid = moved;
}

function providerChosen() {
	const provider = mailProviders.find((each) => each.id === elements.mailProvider.value);
	filledFor = "";
	if (provider) return useProvider(provider);
	// "Another": the server is typed by hand.
	for (const field of [elements.mailHost, elements.mailPort]) field.value = "";
	elements.mailSecurity.value = "starttls";
	syncPort();
	showProvider();
	elements.mailHost.focus();
}

// syncPort shows the usual port for the security chosen.
function syncPort() {
	// The advice about STARTTLS is not for a server with no encryption.
	if (elements.mailSecurityHint) elements.mailSecurityHint.hidden = elements.mailSecurity.value === "none";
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
		...(elements.mailPassword.value ? { password: appPassword(elements.mailPassword.value, elements.mailHost.value) } : {}),
	};
}

// failedTest is the server, as typed, whose last test send failed, so saving
// the same settings says the email may not arrive.
let failedTest = null;
const serverOf = (body) => JSON.stringify([body.host, body.port || 0, body.security, body.from, body.username]);

// firstSentence is what went wrong, without what to check. A server's name has
// dots too, but no space after them.
const firstSentence = (text) => String(text).split(/\.(?:\s|$)/)[0];

// askPassword says the password is wanted for a server or user the saved one
// is not for, and takes the keyboard to it. A server signed in to with no user
// name needs none.
function askPassword() {
	if (elements.mailPassword.value || !elements.mailHost.value.trim() || !elements.mailUsername.value.trim() || !needsPassword()) return false;
	setStatus(`Type the password for ${elements.mailHost.value.trim()}. The saved one is only used with ${current.username ? `${current.username} on ` : ""}${current.host}.`, true);
	elements.mailPassword.focus();
	return true;
}

async function store() {
	if (askPassword()) return false;
	try {
		const body = formBody();
		current = await request(path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
		savedHere = true;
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
			// Back to Email settings…, the button that opened it, unless a form
			// sent the person here: its close takes them back to that.
			if (!goBack) keepFocus(elements.mailSettingsButton);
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
	if (askPassword()) return;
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

// removeQuestion is what Remove asks first: what goes, and which schedules
// (`names`) stop emailing.
export function removeQuestion(names, passwordSaved) {
	const what = `Remove these email settings${passwordSaved ? " and the saved password" : ""}?`;
	if (!names.length) return `${what} No schedule emails through them.`;
	const [emails, their, they] = names.length === 1 ? ["schedule emails", "its", "it sends"] : ["schedules email", "their", "they send"];
	return `${what} ${names.length} ${emails} through them: ${namesText(names)}. ${their[0].toUpperCase()}${their.slice(1)} files are still written, but ${they} nothing until email is set up again.`;
}

// askRemove shows the question in place of the dialog's buttons; Keep, or
// Escape, brings them back.
function askRemove(asking) {
	elements.mailRemoveAsk.hidden = !asking;
	elements.mailActions.hidden = asking;
	if (!asking) return;
	setStatus("");
	elements.mailRemoveQuestion.textContent = removeQuestion(emailing(), current.passwordSaved);
	elements.mailRemoveKeep.focus();
}

function keepSettings() {
	askRemove(false);
	elements.mailRemove.focus();
}

async function remove() {
	askRemove(false);
	try {
		await request(path, { method: "DELETE" });
		current = { configured: false, sessionOnly: current.sessionOnly };
		// Nothing of the settings removed stays in the form, the test address included.
		elements.mailTestTo.value = "";
		fill();
		setStatus("Removed, with its password. Schedules keep their people but send nothing until email is set up again.");
		changed();
		// The Remove button is gone with the settings: the keyboard starts again at the address.
		keepFocus(elements.mailFrom);
	} catch (error) {
		setStatus(error.message, true);
		elements.mailRemove.focus();
	}
}

// openMailSettings shows the dialog over the scheduled exports. A form that
// needs email first says so (`why`), and `back(saved)` runs as it closes.
export async function openMailSettings({ why = "", back = null } = {}) {
	setStatus(why);
	goBack = back;
	savedHere = false;
	askRemove(false);
	await loadMailServer();
	fill();
	elements.mailSettingsDialog.showModal();
	(current.configured ? elements.mailTestTo : elements.mailFrom).focus();
}

// registerMailSettingsEvents wires the dialog; onChange runs after a save or a
// removal, for the schedules list to say what it now does.
// `emailingNow` names the schedules that email through the settings.
export function registerMailSettingsEvents(onChange = () => {}, emailingNow = () => []) {
	if (!elements.mailSettingsDialog) return;
	changed = onChange;
	emailing = emailingNow;
	elements.mailSettingsForm.addEventListener("submit", save);
	elements.mailSecurity.addEventListener("change", () => {
		syncPort();
		showProvider();
	});
	elements.mailProvider?.addEventListener("change", () => { providerChosen(); sayMoved(); });
	elements.mailFrom.addEventListener("input", addressTyped);
	elements.mailHost.addEventListener("input", () => {
		filledFor = "";
		showProvider();
		sayMoved();
	});
	elements.mailUsername.addEventListener("input", showPassword);
	elements.mailTest.addEventListener("click", test);
	// Enter in the test's address sends the test, not Save, which closes the dialog.
	elements.mailTestTo.addEventListener("keydown", (event) => {
		if (event.key !== "Enter" || event.isComposing) return;
		event.preventDefault();
		if (!elements.mailTest.disabled && !event.repeat) test();
	});
	elements.mailRemove.addEventListener("click", () => askRemove(true));
	elements.mailRemoveKeep.addEventListener("click", keepSettings);
	elements.mailRemoveConfirm.addEventListener("click", remove);
	elements.mailRemoveAsk.addEventListener("keydown", (event) => {
		if (event.key !== "Escape") return;
		// Escape answers the question, not the whole dialog.
		event.preventDefault();
		event.stopPropagation();
		keepSettings();
	});
	elements.mailSettingsDialog.addEventListener("close", () => {
		const back = goBack;
		goBack = null;
		back?.(savedHere);
	});
	elements.mailClose.addEventListener("click", () => elements.mailSettingsDialog.close());
}
