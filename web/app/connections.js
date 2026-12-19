// The connections the local server holds open beside the main one, and the
// bridge from the Connect dialog (a classic script) to the rest of the app.
// Requests are tagged in connection-scope.js; see docs/multi-connection-design.md.
import { configureScope, connectionLabel, isOpen, setConnections } from "./connection-scope.js";
import { elements } from "./elements.js";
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
	configureScope({ label: () => activeConnectedTable()?.connection || "", asOf: () => activeConnectedTable()?.asOf || "" });
	// The Connect dialog says when it adds or closes a connection.
	document.addEventListener("gridline:connections-changed", async () => {
		const label = activeConnectedTable()?.connection || "";
		const wasOpen = !label || isOpen(label);
		await loadConnections();
		// Signing back in to the table's own connection reads the table again.
		if (!wasOpen && isOpen(label)) elements.refresh?.click();
	});
	// Selecting "not signed in" on a table asks the dialog to sign in again.
	const badge = document.getElementById("connectedTableConnection");
	const reconnect = () => {
		const label = activeConnectedTable()?.connection || "";
		if (!label || isOpen(label)) return;
		document.dispatchEvent(new CustomEvent("gridline:reconnect-connection", { detail: { label } }));
	};
	badge?.addEventListener("click", reconnect);
	badge?.addEventListener("keydown", (event) => {
		if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			reconnect();
		}
	});
}
