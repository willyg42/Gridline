// File › Download support bundle: a zip with the version, the platform and the
// recent log lines with secrets removed, for sending to whoever is helping.
import { elements } from "./elements.js";
import { actions } from "./actions.js";

const bundlePath = "/api/v1/support-bundle";

// downloadSupportBundle checks that the server offers the bundle (a managed
// deployment does not) and then starts the download.
export async function downloadSupportBundle({ fetchImpl = (...args) => fetch(...args), documentImpl = document } = {}) {
	try {
		const check = await fetchImpl(bundlePath, { method: "HEAD" });
		if (!check.ok) {
			actions.showToast("A support bundle is not available here");
			return false;
		}
	} catch {
		actions.showToast("The support bundle could not be created");
		return false;
	}
	const link = documentImpl.createElement("a");
	link.href = bundlePath;
	link.download = "gridline-support.zip";
	documentImpl.body.append(link);
	link.click();
	link.remove();
	actions.showToast("Downloaded a support bundle. Read it before sending it: it lists recent activity.");
	return true;
}

// openLogFolder asks the server to show the folder that holds its log file in
// the computer's file manager. Only a local run has one: the browser and the
// server are then on the same computer.
export async function openLogFolder({ fetchImpl = (...args) => fetch(...args) } = {}) {
	try {
		const response = await fetchImpl("/api/v1/open-log-folder", { method: "POST" });
		if (response.ok) return true;
		const body = await response.json().catch(() => ({}));
		actions.showToast(body.error || "The log folder could not be opened");
	} catch {
		actions.showToast("The log folder could not be opened");
	}
	return false;
}

export function registerSupportBundleEvents() {
	elements.openLogFolder?.addEventListener("click", () => openLogFolder());
	elements.supportBundle?.addEventListener("click", () => downloadSupportBundle());
}
