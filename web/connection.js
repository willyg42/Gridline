(function (root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else {
		root.GridlineConnection = api;
		api.mount(root.document, root.fetch.bind(root), root.localStorage, () => root.location.reload(), root.GridlineWorkbookStore);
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

	// storage holds which connection is active (local storage); workbooks is
	// where workbooks are kept (the workbook store, or the same local storage).
	async function switchWorkbook(storage, nextId, workbooks = storage) {
		const previousId = storage.getItem(activeKey) || "demo";
		if (previousId === nextId) return;
		const current = await workbooks.getItem(workbookKey);
		if (current) await workbooks.setItem(`${workbookKey}:${previousId}`, current);
		const saved = await workbooks.getItem(`${workbookKey}:${nextId}`);
		if (saved) await workbooks.setItem(workbookKey, saved);
		else await workbooks.removeItem(workbookKey);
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

	// addRequestBody is the body for adding a connection beside the current one.
	// It remembers the connection (secrets in this computer's password store) when asked, as
	// the main sign-in does; the server names it after who and which role when
	// no name was typed.
	function addRequestBody(values) {
		return requestBody(values);
	}

	// savedProfileFor finds the saved connection a table's remembered label names
	// (who, where and role), so signing in to it again needs no typing.
	function savedProfileFor(profiles, label) {
		const wanted = parseLabel(label);
		if (!wanted.account) return null;
		const same = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
		return (profiles || []).find((profile) => same(profile.account, wanted.account) && same(profile.user, wanted.user) && same(profile.role, wanted.role)) || null;
	}

	// extraLabel names an added connection the way connection-scope.js does, so
	// a table's remembered label finds it again.
	function extraLabel(info) {
		if (!info || info.state === "demo" || !info.account) return "";
		const who = [info.user, info.account].filter(Boolean).join(" @ ");
		return info.role ? `${who} · ${info.role}` : who;
	}

	// parseLabel is extraLabel run backwards: the user, account and role a
	// remembered label names, so the dialog can open with them filled in.
	function parseLabel(label) {
		const [who, role = ""] = String(label || "").split(" · ");
		const at = who.indexOf(" @ ");
		if (at < 0) return { user: "", account: who.trim(), role: role.trim() };
		return { user: who.slice(0, at).trim(), account: who.slice(at + 3).trim(), role: role.trim() };
	}

	const methodLabels = { external_browser: "Single sign-on", password: "Password", key_pair: "Key pair", pat: "Access token" };

	// What is kept to sign in with each method: held in memory, or remembered.
	const secrets = {
		password: ["Your password is held", "Your password goes"],
		key_pair: ["Your key and its passphrase are held", "The passphrase, and a key you paste, go"],
		pat: ["Your access token is held", "Your access token goes"],
	};

	// secretNote says what Gridline keeps to sign in with this method, and where.
	function secretNote(method, remember) {
		// The driver keeps a sign-in token where the system keeps passwords when
		// the account allows it, whether or not the connection is remembered.
		if (!secrets[method]) return `You sign in on your company's page in the browser, so Gridline never sees your password. If your account allows it, a sign-in token is kept in this computer's secure store, so the browser opens less often.${remember ? " Remembering saves the details above (not a password) on this computer." : ""}`;
		const [held, goes] = secrets[method];
		return remember ? `${goes} to this computer's password store, not to a file.` : `Not remembered: ${held[0].toLowerCase()}${held.slice(1)} in Gridline's memory only until you quit it.`;
	}

	// welcomeModel decides whether the welcome card shows and what is on it. It
	// shows while the app is on the demo data and not managed by a deployment, until
	// the person dismisses it: as the whole first screen when no worksheet has a
	// table yet ("first"), or as a slim reconnect card above a worksheet ("banner")
	// when they have saved connections.
	function welcomeModel({ current, profiles, dismissed, pickerOpen, lastProfile = "" }) {
		const none = { visible: false, mode: "", cards: [] };
		if (!current || current.state === "connected" || current.managed || dismissed) return none;
		const cards = (profiles || []).map((profile) => ({
			name: profile.name,
			title: profile.name,
			detail: [profile.user, profile.account].filter(Boolean).join(" @ ") || profile.account || "",
			method: methodLabels[profile.authMethod] || "",
			last: profile.name === lastProfile,
		}));
		// The connection used last comes first.
		cards.sort((a, b) => Number(b.last) - Number(a.last));
		if (pickerOpen) return { visible: true, mode: "first", cards };
		if (cards.length) return { visible: true, mode: "banner", cards };
		return none;
	}

	// accountFromInput mirrors the server: it reduces a pasted sign-in address, a
	// Snowsight address or a host name to the account identifier it names.
	function accountFromInput(raw) {
		let account = String(raw || "").trim();
		const scheme = account.indexOf("://");
		if (scheme >= 0) account = account.slice(scheme + 3);
		account = account.split(/[?#]/)[0];
		const slash = account.indexOf("/");
		if (slash >= 0) {
			const host = account.slice(0, slash);
			const lowered = host.toLowerCase();
			if (lowered.endsWith(".snowflake.com") && !lowered.endsWith(".snowflakecomputing.com")) {
				const segments = account.slice(slash + 1).split("/").filter(Boolean);
				if (segments.length >= 2) return segments[0].includes(".") ? `${segments[1]}.${segments[0]}` : `${segments[0]}-${segments[1]}`;
			}
			account = host;
		}
		return account.replace(/\.snowflakecomputing\.com.*$/i, "").replace(/^[/ ]+|[/ ]+$/g, "");
	}

	// missingField is the first box that must be filled and is not, with what to
	// say of it, or null.
	function missingField({ account, user }) {
		if (!String(account || "").trim()) return { field: "account", message: "Type your account, or paste the address you sign in to Snowflake at." };
		if (!String(user || "").trim()) return { field: "user", message: "Type the name you sign in to Snowflake with." };
		return null;
	}

	// accountHint says which account a pasted value resolves to; empty when the
	// text already is an identifier, so only a conversion is announced.
	function accountHint(raw) {
		const typed = String(raw || "").trim();
		if (!typed) return "";
		const account = accountFromInput(typed);
		if (!account || /\s/.test(account)) return "Paste your account identifier (like myorg-myaccount) or the address you sign in to.";
		return account === typed ? "" : `Will connect to account ${account}`;
	}

	// sentence makes a server message read as a sentence: capital first, ending in punctuation.
	function sentence(message) {
		const text = String(message || "").trim();
		if (!text) return "";
		const capital = text[0].toUpperCase() + text.slice(1);
		return /[.!?]$/.test(capital) ? capital : capital + ".";
	}

	// Sign-in methods that need nothing from the person once the secret is in the
	// password store. Single sign-on opens a browser and a password may need a fresh MFA
	// code, so those are offered, not started.
	const silentMethods = ["key_pair", "pat"];

	// reconnectPlan says which saved connection to reopen on launch, if any: the
	// one used last, when it can sign in silently, the app is on the demo, the
	// person has not dismissed the welcome card, and it was not already tried in
	// this session (so a failure is never retried in a loop).
	function reconnectPlan({ current, profiles, lastProfile, dismissed, attempted }) {
		if (!current || current.state !== "demo" || current.managed || dismissed || attempted || !lastProfile) return null;
		const profile = (profiles || []).find((item) => item.name === lastProfile);
		return profile && silentMethods.includes(profile.authMethod) ? profile.name : null;
	}

	// reconnectingText says what a Gridline that started by itself is doing
	// about its connection, which the page then leaves to it.
	function reconnectingText({ profile, trying }) {
		return trying ? `Reconnecting to ${profile}…` : `Snowflake cannot be reached yet. Gridline tries ${profile} again by itself; choose it to try now.`;
	}

	function mount(document, fetchImpl, storage, reload, workbooks = storage) {
		const $ = (id) => document.getElementById(id);
		const button = $("connectionButton");
		const dialog = $("connectionDialog");
		if (!button || !dialog) return;
		const names = ["account", "user", "authMethod", "password", "passcode", "token", "privateKey", "passphrase", "warehouse", "role", "database", "schema", "countMode", "countCacheTable", "profileName"];
		const fields = Object.fromEntries(names.map((name) => [name, $("conn_" + name)]));
		const status = $("connectionStatus");
		const submit = $("connectionConnect");
		let profiles = [];
		let lastProfile = "";
		let current = { state: "demo" };
		// reconnecting is set while the server, started without a person there,
		// signs in by itself: { profile, trying }.
		let serverReconnecting = null;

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
			// A connection that counts rows another way shows that setting.
			const more = $("conn_more");
			if (more && fields.countMode.value !== "exact") more.open = true;
			$("conn_nameRow").hidden = !$("conn_remember").checked;
			if ($("conn_secretNote")) $("conn_secretNote").textContent = secretNote(method, $("conn_remember").checked);
			// Adding is offered once signed in, and never by a hosted deployment.
			if ($("conn_addRow")) $("conn_addRow").hidden = current.state !== "connected" || Boolean(current.managed);
			submit.textContent = adding() ? "Add connection" : "Connect";
		}
		function adding() { return Boolean($("conn_add")?.checked) && current.state === "connected" && !current.managed; }

		const welcome = $("welcome");
		const dismissedKey = "gridline:welcome-dismissed";
		const sessionStore = (() => { try { return document.defaultView?.sessionStorage; } catch { return null; } })();
		const dismissed = () => { try { return sessionStore?.getItem(dismissedKey) === "1"; } catch { return false; } };

		// nothingOpenedYet is a first run: one worksheet and no table chosen.
		function nothingOpenedYet() {
			const picker = $("sourceSetup");
			const tabs = $("sheetTabs");
			return Boolean(picker && !picker.hidden && (!tabs || tabs.children.length <= 1));
		}

		function renderWelcome() {
			if (!welcome) return;
			// The welcome replaces the picker only on a true first run. Adding a
			// worksheet later must show the picker.
			const firstRun = nothingOpenedYet();
			const model = welcomeModel({ current, profiles, lastProfile, dismissed: dismissed(), pickerOpen: firstRun });
			welcome.hidden = !model.visible;
			welcome.dataset.mode = model.mode;
			if (!model.visible) return;
			$("welcomeDemo").textContent = model.mode === "first" ? "Explore the demo data" : "Not now";
			const list = $("welcomeProfiles");
			list.replaceChildren(...model.cards.map((card) => {
				const item = document.createElement("button");
				item.type = "button";
				item.className = "welcome-card";
				item.dataset.profile = card.name;
				const title = document.createElement("strong");
				title.textContent = card.title;
				const detail = document.createElement("span");
				detail.textContent = card.detail;
				const method = document.createElement("small");
				method.textContent = card.last ? `${card.method} · last used` : card.method;
				item.append(title, detail, method);
				item.addEventListener("click", () => connectProfile(card.name));
				return item;
			}));
			$("welcomeSaved").hidden = model.cards.length === 0;
		}

		function setWelcomeStatus(message, isError) {
			const element = $("welcomeStatus");
			element.textContent = message;
			element.dataset.error = isError ? "true" : "false";
		}

		// connectProfile signs in with a saved connection in one click. Secrets come
		// from the password store; single sign-on opens the browser.
		async function connectProfile(name, automatic = false) {
			const profile = profiles.find((item) => item.name === name);
			setWelcomeStatus(profile?.authMethod === "external_browser"
				? "Complete sign-in in the browser window Snowflake just opened…"
				: automatic ? `Reconnecting to ${name}…` : `Connecting to ${name}…`, false);
			welcome.querySelectorAll(".welcome-card").forEach((card) => { card.disabled = true; });
			try {
				await finish(await send("POST", { profile: name }));
			} catch (error) {
				setWelcomeStatus(`${sentence(error.message)} Use "Connect to Snowflake" to edit this connection.`, true);
				welcome.querySelectorAll(".welcome-card").forEach((card) => { card.disabled = false; });
			}
		}

		let extras = [];
		function renderExtras() {
			const box = $("conn_extras");
			if (!box) return;
			box.hidden = extras.length === 0;
			box.replaceChildren(...extras.map((extra) => {
				const row = document.createElement("div");
				row.className = "connect-extra";
				const name = document.createElement("span");
				name.textContent = extraLabel(extra.connection);
				const close = document.createElement("button");
				close.type = "button";
				close.className = "button ghost";
				close.textContent = "Close";
				close.addEventListener("click", () => closeExtra(extra.id));
				row.append(name, close);
				return row;
			}));
		}
		async function loadExtras() {
			try {
				const response = await fetchImpl("/api/v1/connections");
				extras = response.ok ? (await response.json()).connections || [] : [];
			} catch {
				extras = [];
			}
			renderExtras();
		}
		async function closeExtra(id) {
			try {
				const response = await fetchImpl(`/api/v1/connections/${encodeURIComponent(id)}`, { method: "DELETE" });
				if (!response.ok && response.status !== 404) throw new Error("Could not close that connection");
				await loadExtras();
				document.dispatchEvent(new document.defaultView.CustomEvent("gridline:connections-changed"));
				setStatus("Connection closed. Tables that used it ask you to add it again.", false);
			} catch (error) {
				setStatus(error.message, true);
			}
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
			// The welcome card's Connect is the first choice; while the demo is
			// explored, the header says it is demo data at no charge and keeps
			// Connect at hand without pressing it on every screen.
			button.classList.remove("primary");
			const badge = $("demoBadge");
			if (badge) badge.hidden = current.state === "connected" || Boolean(current.managed);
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
			showAccountHint();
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
				lastProfile = payload.lastProfile || "";
				serverReconnecting = current.state === "demo" && payload.reconnecting || null;
			} catch {
				current = { state: "demo" };
				serverReconnecting = null;
			}
			renderButton();
			renderProfiles();
			renderWelcome();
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

		async function finish(payload) {
			try {
				await switchWorkbook(storage, connectionId(payload.connection), workbooks);
			} finally {
				reload();
			}
		}

		// Once connected, the warehouses and roles this sign-in can use are offered
		// as suggestions; the fields still take any typed name.
		async function loadChoices() {
			if (current.state !== "connected" || !$("conn_warehouseChoices")) return;
			try {
				const choices = await (await fetchImpl("/api/v1/connection-choices")).json();
				fillChoices($("conn_warehouseChoices"), choices.warehouses);
				fillChoices($("conn_roleChoices"), choices.roles);
			} catch {
				// Suggestions are optional.
			}
		}
		function fillChoices(list, names) {
			list.replaceChildren(...(Array.isArray(names) ? names : []).map((name) => {
				const option = document.createElement("option");
				option.value = name;
				return option;
			}));
		}

		let reconnecting = "";
		function openDialog() {
			loadChoices();
			loadExtras();
			syncVisibility();
			setStatus(current.state === "connected"
				? `Connected to ${current.account} as ${current.user}.`
				// Before any sheet is made there is nothing of the demo's to keep.
				: nothingOpenedYet() ? "" : "Showing built-in demo data. Connecting opens a separate workbook. Your demo sheets are kept. To see them again later, choose Use demo data in this window.", false);
			submit.disabled = false;
			for (const field of ["account", "user"]) fields[field].removeAttribute?.("aria-invalid");
			dialog.showModal();
			// The fields scroll, and a browser puts the keyboard on what scrolls:
			// it belongs in the first box.
			const scrolled = document.activeElement;
			if (scrolled?.classList?.contains("connect-body")) [...scrolled.querySelectorAll("input, select, button")].find((control) => control.offsetParent && !control.disabled)?.focus();
		}
		button.addEventListener("click", openDialog);
		dialog.addEventListener("close", () => { reconnecting = ""; });
		// A table whose connection was closed asks to sign in to it again: the
		// dialog opens as "add a connection" with who it was filled in. The
		// secret is never remembered, so it is typed again.
		document.addEventListener("gridline:reconnect-connection", (event) => {
			reconnecting = event.detail?.label || "";
			const wanted = parseLabel(event.detail?.label);
			if (!wanted.account) return;
			fields.account.value = wanted.account;
			if (wanted.user) fields.user.value = wanted.user;
			if (wanted.role) fields.role.value = wanted.role;
			// A saved connection signs in with its saved secrets: pick it, and
			// only a one-time passcode (if any) is left to type.
			const saved = savedProfileFor(profiles, event.detail.label);
			if (saved) {
				$("conn_profile").value = saved.name;
				applyProfile(saved.name);
			}
			if ($("conn_add") && current.state === "connected" && !current.managed) $("conn_add").checked = true;
			showAccountHint();
			openDialog();
			setStatus(saved ? `Sign in again to ${event.detail.label} with its saved connection.` : `Sign in again to ${event.detail.label}.`, false);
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
			try { await finish(await send("DELETE")); } catch (error) { setStatus(error.message, true); }
		});
		$("connectionForm").addEventListener("submit", async (event) => {
			event.preventDefault();
			const profile = $("conn_profile").value;
			const values = valuesFromForm();
			const missing = missingField(values);
			for (const field of ["account", "user"]) fields[field].setAttribute?.("aria-invalid", String(missing?.field === field));
			if (missing) {
				setStatus(missing.message, true);
				fields[missing.field].focus();
				return;
			}
			// A saved profile connects with the secrets held in the password store
			// unless the user typed fresh ones.
			const reusesSavedSecrets = profile && !values.password && !values.token && !values.privateKey.includes("BEGIN");
			const addingNow = adding();
			const body = reusesSavedSecrets ? { profile, passcode: values.passcode.trim() } : addingNow ? addRequestBody(values) : requestBody(values);
			submit.disabled = true;
			setStatus(values.authMethod === "external_browser"
				? "Complete sign-in in the browser window Snowflake just opened…"
				: "Connecting…", false);
			try {
				if (addingNow) {
					await addConnection(body);
					return;
				}
				await finish(await send("POST", body));
			} catch (error) {
				setStatus(error.message, true);
				submit.disabled = false;
			}
		});

		// addConnection opens another connection and keeps the page, the workbook and the
		// main connection exactly as they are.
		async function addConnection(body) {
			// Two connections with one name could not be told apart by a table that remembers it.
			const wanted = extraLabel({ state: "connected", account: accountFromInput(body.account), user: body.user, role: body.role });
			if (wanted && [extraLabel(current), ...extras.map((extra) => extraLabel(extra.connection))].includes(wanted)) {
				throw new Error(`${wanted} is already open. Give the new connection a different role to tell them apart.`);
			}
			const response = await fetchImpl("/api/v1/connections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
			const payload = await response.json().catch(() => ({}));
			if (!response.ok) throw new Error(payload.error || "Could not add the connection");
			["password", "token", "passphrase", "passcode", "privateKey"].forEach((field) => { fields[field].value = ""; });
			$("conn_add").checked = false;
			syncVisibility();
			await loadExtras();
			if (body.remember || body.profile) await refresh();
			document.dispatchEvent(new document.defaultView.CustomEvent("gridline:connections-changed"));
			const added = extraLabel(payload.connection);
			submit.disabled = false;
			if (reconnecting && added === reconnecting) {
				// The table that asked for this connection reads again; nothing more to do here.
				reconnecting = "";
				dialog.close();
				return;
			}
			setStatus(payload.warning ? `Added ${added}, but ${payload.warning.replace(/^connected, but /, "")}.` : `Added ${added}. Choose it for a worksheet when you pick its table.`, payload.warning ? true : false);
		}
		$("conn_add")?.addEventListener("change", syncVisibility);

		if (welcome) {
			$("welcomeConnect").addEventListener("click", () => button.click());
			$("welcomeDemo").addEventListener("click", () => {
				try { sessionStore?.setItem(dismissedKey, "1"); } catch { /* dismissed for now only */ }
				if (serverReconnecting) stopReconnecting();
				renderWelcome();
				// The picker shows next: the keyboard starts in its search box, as
				// it does each time the picker opens.
				$("sourceSearchInput")?.focus({ preventScroll: true });
			});
			// The picker opens and closes after this script runs; follow it.
			const picker = $("sourceSetup");
			const Observer = document.defaultView?.MutationObserver;
			if (picker && Observer) new Observer(renderWelcome).observe(picker, { attributes: true, attributeFilter: ["hidden"] });
		}

		const accountHintElement = $("conn_accountHint");
		const showAccountHint = () => {
			if (!accountHintElement) return;
			const hint = accountHint(fields.account.value);
			accountHintElement.textContent = hint;
			accountHintElement.hidden = !hint;
		};
		fields.account.addEventListener("input", showAccountHint);
		showAccountHint();

		syncVisibility();
		const reconnectKey = "gridline:reconnect-attempted";
		// stopReconnecting keeps the demo data a person chose from being swapped
		// under them.
		function stopReconnecting() {
			serverReconnecting = null;
			fetchImpl("/api/v1/connection/stop-reconnecting", { method: "POST" }).catch(() => {});
		}
		// followReconnecting waits for the server's own sign-in, then opens that
		// connection's workbook; one that failed leaves the page to its own try.
		async function followReconnecting() {
			while (serverReconnecting) {
				if (!welcome?.querySelector(".welcome-card[disabled]")) setWelcomeStatus(reconnectingText(serverReconnecting), false);
				await new Promise((resolve) => setTimeout(resolve, serverReconnecting.trying ? 1000 : 5000));
				if (!serverReconnecting) return;
				const payload = await fetchImpl("/api/v1/connection").then((response) => response.json()).catch(() => null);
				if (!payload || !serverReconnecting) continue;
				if (payload.connection?.state === "connected") {
					serverReconnecting = null;
					await finish(payload);
					return;
				}
				serverReconnecting = payload.reconnecting || null;
			}
			setWelcomeStatus("", false);
		}
		refresh().then(followReconnecting).then(() => {
			const attempted = (() => { try { return sessionStore?.getItem(reconnectKey) === "1"; } catch { return true; } })();
			const name = reconnectPlan({ current, profiles, lastProfile, dismissed: dismissed(), attempted });
			if (!name) return;
			try { sessionStore?.setItem(reconnectKey, "1"); } catch { return; }
			connectProfile(name, true);
		});
	}

	return { accountFromInput, accountHint, missingField, addRequestBody, extraLabel, parseLabel, savedProfileFor, connectionId, switchWorkbook, requestBody, mount, workbookKey, activeKey, welcomeModel, methodLabels, reconnectPlan, reconnectingText, secretNote, silentMethods, sentence };
});
