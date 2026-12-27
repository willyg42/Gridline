// Which Snowflake connection a request runs on. The server can hold a few
// connections beside the main one (docs/multi-connection-design.md); a request
// names one in a header, and a request without it runs on the main connection.
//
// Every request that reaches Snowflake goes through scopedFetch, so the header
// is set in this one place. A table that names a connection which is not open
// gets an error instead of quietly reading from the main one: that would show
// the wrong account's data.
//
// This module holds no DOM and no workbook state; connections.js feeds it.

export const connectionHeader = "X-Gridline-Connection";
// A table pinned to an earlier time names it, for the requests that read its rows.
export const asOfHeader = "X-Gridline-As-Of";

// connectionLabel is the non-secret name a connected table remembers for its
// connection: who, where and in which role. It never holds a credential.
export function connectionLabel(info) {
	if (!info || info.state === "demo" || !info.account) return "";
	const who = [info.user, info.account].filter(Boolean).join(" @ ");
	return info.role ? `${who} · ${info.role}` : who;
}

// resolveConnection finds the open connection a table's label names. An empty
// label is the main connection. A label that matches nothing is not open.
export function resolveConnection(label, extras = []) {
	if (!label) return { id: "", open: true };
	const match = extras.find((extra) => connectionLabel(extra.connection) === label);
	return match ? { id: match.id, open: true } : { id: "", open: false };
}

// Paths that read from Snowflake and so must run on the table's connection.
// The connection, workbook and export-job endpoints are not among them. Starting
// an export is: without the header it would read from the main connection.
const scopedPaths = /^\/api\/v1\/(query-sessions|count|counts|matching-count|sources|databases|source-search|source-columns|source-sample|source-info|source-changes|row-diff|query-stats|distinct-values|column-statistics|pivot|exports)(?:[/?]|$)/;

export function scopesRequest(url) {
	return scopedPaths.test(String(url));
}

// Only requests that read the table's rows carry the pinned time: not the
// catalog, the table's columns or its history.
const asOfPaths = /^\/api\/v1\/(query-sessions|count|counts|matching-count|distinct-values|column-statistics|pivot|exports)(?:[/?]|$)/;

export function readsAsOf(url) {
	return asOfPaths.test(String(url));
}

export function notOpenMessage(label) {
	return `This table uses ${label}, which is not signed in. Choose Connect to Snowflake and add that connection again.`;
}

let activeLabel = () => "";
let activeAsOf = () => "";
let openExtras = () => connections.extras;
let connections = { primary: "", extras: [] };

// configureScope tells the module where to read the active table's connection
// label and, for tests, the list of open added connections.
export function configureScope({ label, extras, asOf }) {
	if (label) activeLabel = label;
	if (asOf) activeAsOf = asOf;
	if (extras) openExtras = extras;
}

// setConnections records the main connection's label and the added connections
// the server holds open, as GET /api/v1/connections lists them.
export function setConnections({ primary = "", extras = [] } = {}) {
	connections = { primary, extras };
}

export const openConnections = () => connections.extras;
// primaryLabel names the main connection; it is empty on demo data.
export const primaryLabel = () => connections.primary;
export const isOpen = (label) => resolveConnection(label, openExtras()).open;

// connectionChoices lists what a table's connection picker offers: the main
// connection, each added one, and, when the table remembers one that is not
// open, that one marked as not signed in.
export function connectionChoices(label = "") {
	const choices = [{ value: "", label: connections.primary ? `${connections.primary} (main)` : "Main connection" }];
	for (const extra of connections.extras) {
		const name = connectionLabel(extra.connection);
		choices.push({ value: name, label: name });
	}
	if (label && !choices.some((choice) => choice.value === label)) choices.push({ value: label, label: `${label} (not signed in)`, missing: true });
	return choices;
}

// scopeFor returns the id to send for a label, or throws when it is not open.
export function scopeFor(label = activeLabel(), extras = openExtras()) {
	const found = resolveConnection(label, extras);
	if (!found.open) throw new Error(notOpenMessage(label));
	return found.id;
}

// withConnectionHeader returns request options carrying the connection header
// when the table is on an added connection.
export function withConnectionHeader(init = {}, id = "", asOf = "") {
	if (!id && !asOf) return init;
	const headers = new Headers(init.headers || {});
	if (id) headers.set(connectionHeader, id);
	if (asOf) headers.set(asOfHeader, asOf);
	return { ...init, headers };
}

// scopedFetch is fetch for the Snowflake-backed endpoints, for the table on screen.
export function scopedFetch(url, init = {}, fetchImpl = (...args) => fetch(...args)) {
	return fetchInScope(url, init, activeLabel(), activeAsOf(), fetchImpl);
}

// scopedFetchFor is the same for another worksheet's table: a formula that
// reads it runs on that table's connection, as of its time, not the open one's.
export const scopedFetchFor = ({ connection = "", asOf = "" }, fetchImpl) => (url, init = {}) => fetchInScope(url, init, connection, asOf, fetchImpl);

function fetchInScope(url, init, label, asOf, fetchImpl = (...args) => fetch(...args)) {
	if (!scopesRequest(url)) return fetchImpl(url, init);
	let id;
	try {
		id = scopeFor(label);
	} catch (error) {
		return Promise.reject(error);
	}
	return fetchImpl(url, withConnectionHeader(init, id, readsAsOf(url) ? asOf : ""));
}
