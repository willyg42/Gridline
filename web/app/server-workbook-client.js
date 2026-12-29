// Talking to the server's workbook API (docs/workbook-repository-design.md),
// remembering which server workbook this window is bound to, and deciding what
// to do with it when the page loads. No DOM here; server-workbooks.js has the
// controls.

// The binding is kept beside the browser copy of the workbook, so a reload
// reopens the same server workbook.
export const serverBindingKey = (storageKey) => `${storageKey}:server`;

export function readServerBinding(storage, key) {
	try {
		const value = JSON.parse(storage.getItem(key) || "null");
		if (value && typeof value.id === "string" && value.id && typeof value.name === "string" && Number.isInteger(value.revision)) {
			return { id: value.id, name: value.name, revision: value.revision, role: value.role === "viewer" ? "viewer" : "owner", owner: typeof value.owner === "string" ? value.owner : "" };
		}
	} catch {
		// A damaged binding is treated as none.
	}
	return null;
}

export function writeServerBinding(storage, key, binding) {
	try {
		if (binding) storage.setItem(key, JSON.stringify({ id: binding.id, name: binding.name, revision: binding.revision, role: binding.role || "owner", owner: binding.owner || "" }));
		else storage.removeItem(key);
	} catch {
		// Without storage the window forgets the binding on reload.
	}
}

// A WorkbookConflict means someone saved the workbook since this window's
// revision; latest describes that save.
export class WorkbookConflict extends Error {
	constructor(latest) {
		super("Not saved: someone saved this workbook after you opened it");
		this.latest = latest || null;
	}
}

// WorkbookGone means the workbook is no longer on the server for this person
// (deleted, or never theirs).
export class WorkbookGone extends Error {}

// Requests from a closing page are sent with keepalive, which browsers allow
// only for small bodies.
const keepaliveLimit = 60 * 1024;

export function createWorkbookClient(fetchImpl = (...args) => fetch(...args)) {
	async function call(path, options = {}) {
		const response = await fetchImpl(path, options);
		const payload = await response.json().catch(() => ({}));
		return { response, payload };
	}
	function failure(payload, fallback) {
		return new Error(payload?.error || fallback);
	}
	const json = { "Content-Type": "application/json" };
	const path = (id) => `/api/v1/workbooks/${encodeURIComponent(id)}`;

	return {
		// available reports whether this server keeps workbooks.
		async available() {
			try {
				const { response, payload } = await call("/api/v1/connection");
				return response.ok && payload.workbooks === true;
			} catch {
				return false;
			}
		},
		async list() {
			const { response, payload } = await call("/api/v1/workbooks");
			if (!response.ok) throw failure(payload, "The workbook list could not be loaded");
			return Array.isArray(payload.workbooks) ? payload.workbooks : [];
		},
		// open returns the workbook with its content (the workbook file object).
		async open(id) {
			const { response, payload } = await call(path(id));
			if (response.status === 404) throw new WorkbookGone(payload.error || "workbook not found");
			if (!response.ok) throw failure(payload, "The workbook could not be opened");
			return payload;
		},
		// create stores fileText (a workbook file) under name and returns its summary.
		async create(name, fileText) {
			const body = `{"name":${JSON.stringify(name)},"content":${fileText}}`;
			const { response, payload } = await call("/api/v1/workbooks", { method: "POST", headers: json, body });
			if (!response.ok) throw failure(payload, "The workbook could not be saved");
			return payload;
		},
		// save replaces the bound workbook's content if it is still at the bound
		// revision; kind is "save" (recorded in the history) or "autosave".
		async save(binding, fileText, kind) {
			const body = `{"baseRevision":${binding.revision},"kind":${JSON.stringify(kind)},"content":${fileText}}`;
			const { response, payload } = await call(path(binding.id), { method: "PUT", headers: json, body, keepalive: body.length < keepaliveLimit });
			if (response.status === 409) throw new WorkbookConflict(payload.workbook);
			if (response.status === 404) throw new WorkbookGone(payload.error || "workbook not found");
			if (!response.ok) throw failure(payload, "The workbook could not be saved");
			return payload;
		},
		// shares returns the people the owner's workbook is shared with.
		async shares(id) {
			const { response, payload } = await call(`${path(id)}/shares`);
			if (response.status === 404) throw new WorkbookGone(payload.error || "workbook not found");
			if (!response.ok) throw failure(payload, "The sharing list could not be loaded");
			return Array.isArray(payload.people) ? payload.people : [];
		},
		// setShares replaces the people the workbook is shared with and returns
		// { people }, the list as the server keeps it. With `ask` nothing is
		// changed when nobody of an added name has used Gridline here: it
		// returns { unknown }, those names.
		async setShares(id, people, { ask = false } = {}) {
			const { response, payload } = await call(`${path(id)}/shares`, { method: "PUT", headers: json, body: JSON.stringify({ people, ...(ask ? { ask } : {}) }) });
			if (response.status === 404) throw new WorkbookGone(payload.error || "workbook not found");
			if (!response.ok) throw failure(payload, "The workbook could not be shared");
			if (Array.isArray(payload.unknown) && payload.unknown.length) return { unknown: payload.unknown };
			return { people: Array.isArray(payload.people) ? payload.people : [] };
		},
		// remove moves the owner's workbook to the trash.
		async remove(id) {
			const { response, payload } = await call(path(id), { method: "DELETE" });
			if (response.status === 404) throw new WorkbookGone(payload.error || "workbook not found");
			if (!response.ok) throw failure(payload, "The workbook could not be deleted");
		},
		// trash lists the caller's deleted workbooks.
		async trash() {
			const { response, payload } = await call("/api/v1/workbooks/trash");
			if (!response.ok) throw failure(payload, "The trash could not be loaded");
			return Array.isArray(payload.workbooks) ? payload.workbooks : [];
		},
		// untrash takes a workbook out of the trash and returns its summary.
		async untrash(id) {
			const { response, payload } = await call(`${path(id)}/restore`, { method: "POST" });
			if (response.status === 404) throw new WorkbookGone(payload.error || "workbook not found");
			if (!response.ok) throw failure(payload, "The workbook could not be restored");
			return payload;
		},
		// versions lists a workbook's history, newest first.
		async versions(id) {
			const { response, payload } = await call(`${path(id)}/versions`);
			if (response.status === 404) throw new WorkbookGone(payload.error || "workbook not found");
			if (!response.ok) throw failure(payload, "The version history could not be loaded");
			return Array.isArray(payload.versions) ? payload.versions : [];
		},
		// version returns one version with its content.
		async version(id, versionId) {
			const { response, payload } = await call(`${path(id)}/versions/${encodeURIComponent(versionId)}`);
			if (response.status === 404) throw new WorkbookGone(payload.error || "version not found");
			if (!response.ok) throw failure(payload, "The version could not be opened");
			return payload;
		},
		// restoreVersion makes a version the bound workbook's current content and
		// returns the workbook with that content.
		async restoreVersion(binding, versionId) {
			const body = JSON.stringify({ baseRevision: binding.revision });
			const { response, payload } = await call(`${path(binding.id)}/versions/${encodeURIComponent(versionId)}/restore`, { method: "POST", headers: json, body });
			if (response.status === 409) throw new WorkbookConflict(payload.workbook);
			if (response.status === 404) throw new WorkbookGone(payload.error || "workbook not found");
			if (!response.ok) throw failure(payload, "The version could not be restored");
			return payload;
		},
	};
}

// describeVersion is a history row's second line: who saved it and how, and
// whether it is what the window has open now.
export function describeVersion(version, current = false) {
	const how = { save: "Saved", autosave: "Autosaved", restore: "Restored an earlier version" }[version?.kind] || "Saved";
	const text = version?.savedBy ? `${how} by ${version.savedBy}` : how;
	return current ? `Current version · ${text}` : text;
}

// describeTrashed is a trash row's second line.
export function describeTrashed(workbook, formatDate = (iso) => new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" })) {
	return `Deleted ${formatDate(workbook.deletedAt)} · removed for good after ${formatDate(workbook.deleteAfter)}`;
}

// parsePeople reads the names typed into the share dialog: one per line, or
// separated by commas or semicolons.
export function parsePeople(text) {
	return String(text || "").split(/[\n,;]+/).map((name) => name.trim()).filter(Boolean);
}

// describeShares is the share dialog's summary of who can open the workbook.
export function describeShares(people) {
	if (!people.length) return "Only you can open this workbook.";
	if (people.length === 1) return `Shared with ${people[0]}.`;
	return `Shared with ${people.length} people.`;
}

const named = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// describeUnknown asks about names the server knows nobody by, before sharing.
export function describeUnknown(names) {
	const [one, it] = names.length === 1 ? ["that name", "it is"] : ["one of those names", "they are"];
	return `Gridline has no record of ${names.length === 1 ? names[0] : names.length === 2 ? names.join(" or ") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`} here, so check the spelling: whoever has ${one} in Snowflake could open this workbook. Share anyway if ${it} right.`;
}

// describeRestrictions says what a restricted column means to the people a
// workbook is shared with. `labels` are the columns restricted in it.
export function describeRestrictions(labels, { logged = false } = {}) {
	const what = labels.length > 6 ? `${labels.slice(0, 6).join(", ")} and ${labels.length - 6} more are` : labels.length ? `${named(labels)} ${labels.length === 1 ? "is" : "are"}` : "";
	const log = logged ? " Lifting one is recorded in the audit log." : "";
	return `${what ? `${what} restricted in this workbook. ` : ""}A restricted column opens hidden for them, but anyone who opens the workbook can lift the restriction in their own view and then see the values their Snowflake access allows. Your copy keeps it. Only Snowflake's own access rules keep values from someone.${log}`;
}

// startupAction decides what a page bound to a server workbook does when it
// loads. latest is the server's summary, or null when the workbook is gone;
// savedHere says the browser copy is exactly what this window last saved.
//   "unbind"   the workbook is gone or no longer shared; keep the browser copy, unbound
//   "none"     nothing to do
//   "save"     the browser copy has changes the server lacks; save them
//   "adopt"    someone saved a newer copy and this window has no changes; load it
//   "conflict" both changed; ask
export function startupAction({ binding, latest, savedHere }) {
	if (!latest) return "unbind";
	// A viewer's changes are never saved, so a newer copy simply replaces them.
	if (binding.role === "viewer") return latest.revision === binding.revision ? "none" : "adopt";
	if (latest.revision === binding.revision) return savedHere ? "none" : "save";
	if (latest.revision < binding.revision) return "save";
	return savedHere ? "adopt" : "conflict";
}

// describeViewOnly is the bar shown on a workbook someone shared with you.
export function describeViewOnly(owner) {
	return `View only: ${owner || "someone"} shared this workbook with you. Your changes here are not saved; use Save as a copy to keep them.`;
}

// describeConflict is the conflict bar's message.
export function describeConflict(latest, formatTime = (iso) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })) {
	const who = latest?.updatedBy || "Someone";
	const when = latest?.updatedAt ? ` at ${formatTime(latest.updatedAt)}` : "";
	return `${who} saved this workbook${when}, after you opened it. Your changes since then are not saved.`;
}

// copyName suggests a name for a copy of a workbook.
export function copyName(name) {
	const base = String(name || "Workbook").trim() || "Workbook";
	return `${base} (copy)`.slice(0, 120);
}
