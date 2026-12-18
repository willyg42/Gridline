// The connections the local server holds open beside the main one, and the
// bridge from the Connect dialog (a classic script) to the rest of the app.
// Requests are tagged in connection-scope.js; see docs/multi-connection-design.md.
import { configureScope, connectionLabel, setConnections } from "./connection-scope.js";
import { renderConnectedTableHeader } from "./connected-table-header.js";
import { renderSourceConnection } from "./source-setup.js";
import { activeConnectedTable } from "./workbook-access.js";

// loadConnections reads what the server holds open. A deployment that allows
// one connection answers with an error and the list stays empty.
export async function loadConnections(fetchImpl = (...args) => fetch(...args)) {
	let primary = "";
	let extras = [];
	try {
		const [list, main] = await Promise.all([fetchImpl("/api/v1/connections"), fetchImpl("/api/v1/connection")]);
		if (list.ok) extras = (await list.json()).connections || [];
		if (main.ok) primary = connectionLabel((await main.json()).connection);
	} catch {
		extras = [];
	}
	setConnections({ primary, extras });
	renderSourceConnection();
	renderConnectedTableHeader();
}

export function registerConnectionEvents() {
	configureScope({ label: () => activeConnectedTable()?.connection || "" });
	// The Connect dialog says when it adds or closes a connection.
	document.addEventListener("gridline:connections-changed", () => loadConnections());
}
