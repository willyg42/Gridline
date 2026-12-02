(function (root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else {
		root.GridlineConnection = api;
		api.mount(root.document, root.fetch.bind(root), root.localStorage, () => root.location.reload());
	}
})(typeof window !== "undefined" ? window : globalThis, function () {
	const workbookKey = "snowflake-spreadsheet:workbook-v2";
	const activeKey = "gridline:connection-id";

	// Each connection keeps its own workbook so worksheets that point at one
	// account's tables are never opened against another account.
	function connectionId(info) {
		if (!info || info.state !== "connected") return "demo";
		return [info.account, info.user, info.database].map((part) => String(part || "").toLowerCase()).join("|");
	}

	function switchWorkbook(storage, nextId) {
		const previousId = storage.getItem(activeKey) || "demo";
		if (previousId === nextId) return;
		const current = storage.getItem(workbookKey);
		if (current) storage.setItem(`${workbookKey}:${previousId}`, current);
		const saved = storage.getItem(`${workbookKey}:${nextId}`);
		if (saved) storage.setItem(workbookKey, saved);
		else storage.removeItem(workbookKey);
		storage.setItem(activeKey, nextId);
	}

	function requestBody(values) {
		const body = {
			account: values.account.trim(), user: values.user.trim(), authMethod: values.authMethod,
			warehouse: values.warehouse.trim(), role: values.role.trim(), database: values.database.trim(), schema: values.schema.trim(),
			countMode: values.countMode, countCacheTable: values.countMode === "async" ? values.countCacheTable.trim() : "",
		};
		if (values.authMethod === "password") {
			body.password = values.password;
			body.passcode = values.passcode.trim();
		}
		if (values.authMethod === "pat") body.token = values.token;
		if (values.authMethod === "key_pair") {
			const key = values.privateKey.trim();
			if (key.includes("BEGIN")) body.privateKey = key;
			else body.privateKeyFile = key;
			body.passphrase = values.passphrase;
		}
		if (values.remember) {
			body.remember = true;
			body.name = values.name.trim();
		}
		return body;
	}

	function mount(document, fetchImpl, storage, reload) {
		const $ = (id) => document.getElementById(id);
		const button = $("connectionButton");
		const dialog = $("connectionDialog");
		if (!button || !dialog) return;
		const names = ["account", "user", "authMethod", "password", "passcode", "token", "privateKey", "passphrase", "warehouse", "role", "database", "schema", "countMode", "countCacheTable", "profileName"];
		const fields = Object.fromEntries(names.map((name) => [name, $("conn_" + name)]));
		const status = $("connectionStatus");
		const submit = $("connectionConnect");
		let profiles = [];
		let current = { state: "demo" };

		const valuesFromForm = () => ({
			...Object.fromEntries(Object.entries(fields).map(([name, element]) => [name, element.value])),
			name: fields.profileName.value,
			remember: $("conn_remember").checked,
		});

		function syncVisibility() {
			const method = fields.authMethod.value;
			dialog.querySelectorAll("[data-auth]").forEach((element) => {
				element.hidden = !element.dataset.auth.split(" ").includes(method);
			});
			$("conn_cacheRow").hidden = fields.countMode.value !== "async";
			$("conn_nameRow").hidden = !$("conn_remember").checked;
		}

		function renderButton() {
			if (current.managed) {
				button.textContent = "Connected · hosted";
				button.disabled = true;
				button.title = "This deployment is configured by its environment";
			} else if (current.state === "connected") {
				button.textContent = `● ${current.account}`;
				button.title = `Connected as ${current.user}`;
			} else {
				button.textContent = "Connect to Snowflake";
				button.title = "Currently showing demo data";
			}
			button.classList.toggle("primary", current.state !== "connected");
			$("connectionDisconnect").hidden = current.state !== "connected";
		}

		function renderProfiles() {
			const select = $("conn_profile");
			select.replaceChildren(new Option("New connection", ""));
			profiles.forEach((profile) => select.append(new Option(`${profile.name} — ${profile.account}`, profile.name)));
			$("conn_profileRow").hidden = profiles.length === 0;
		}

		function applyProfile(name) {
			const profile = profiles.find((item) => item.name === name);
			$("conn_deleteProfile").hidden = !profile;
			if (!profile) return;
			fields.account.value = profile.account || "";
			fields.user.value = profile.user || "";
			fields.authMethod.value = profile.authMethod || "external_browser";
			fields.warehouse.value = profile.warehouse || "";
			fields.role.value = profile.role || "";
			fields.database.value = profile.database || "";
			fields.schema.value = profile.schema || "";
			fields.countMode.value = profile.countMode || "exact";
			fields.countCacheTable.value = profile.countCacheTable || "";
			fields.privateKey.value = profile.privateKeyFile || "";
			fields.profileName.value = profile.name;
			["password", "token", "passphrase", "passcode"].forEach((field) => { fields[field].value = ""; });
			syncVisibility();
		}

		async function refresh() {
			try {
				const payload = await (await fetchImpl("/api/v1/connection")).json();
				current = payload.connection || payload;
				profiles = payload.profiles || [];
			} catch {
				current = { state: "demo" };
			}
			renderButton();
			renderProfiles();
		}

		function setStatus(message, isError) {
			status.textContent = message;
			status.dataset.error = isError ? "true" : "false";
		}

		async function send(method, body) {
			const response = await fetchImpl("/api/v1/connection", {
				method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
			});
			const payload = await response.json().catch(() => ({}));
			if (!response.ok) throw new Error(payload.error || "Connection request failed");
			return payload;
		}

		function finish(payload) {
			switchWorkbook(storage, connectionId(payload.connection));
			reload();
		}

		button.addEventListener("click", () => {
			setStatus(current.state === "connected"
				? `Connected to ${current.account} as ${current.user}.`
				: "Showing built-in demo data. Connect to browse your own tables.", false);
			submit.disabled = false;
			dialog.showModal();
		});
		$("connectionCancel").addEventListener("click", () => dialog.close());
		fields.authMethod.addEventListener("change", syncVisibility);
		fields.countMode.addEventListener("change", syncVisibility);
		$("conn_remember").addEventListener("change", syncVisibility);
		$("conn_profile").addEventListener("change", (event) => applyProfile(event.target.value));
		$("conn_deleteProfile").addEventListener("click", async () => {
			const name = $("conn_profile").value;
			if (!name) return;
			const response = await fetchImpl(`/api/v1/connection/profiles/${encodeURIComponent(name)}`, { method: "DELETE" });
			if (response.ok) {
				profiles = (await response.json()).profiles || [];
				renderProfiles();
				$("conn_deleteProfile").hidden = true;
			}
		});
		$("connectionDisconnect").addEventListener("click", async () => {
			try { finish(await send("DELETE")); } catch (error) { setStatus(error.message, true); }
		});
		$("connectionForm").addEventListener("submit", async (event) => {
			event.preventDefault();
			const profile = $("conn_profile").value;
			const values = valuesFromForm();
			// A saved profile connects with the secrets held in the system keychain
			// unless the user typed fresh ones.
			const reusesSavedSecrets = profile && !values.password && !values.token && !values.privateKey.includes("BEGIN");
			const body = reusesSavedSecrets ? { profile, passcode: values.passcode.trim() } : requestBody(values);
			submit.disabled = true;
			setStatus(values.authMethod === "external_browser"
				? "Complete sign-in in the browser window Snowflake just opened…"
				: "Connecting…", false);
			try {
				finish(await send("POST", body));
			} catch (error) {
				setStatus(error.message, true);
				submit.disabled = false;
			}
		});

		syncVisibility();
		refresh();
	}

	return { connectionId, switchWorkbook, requestBody, mount, workbookKey, activeKey };
});
