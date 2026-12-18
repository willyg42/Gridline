// Saving a download. In the desktop window the person picks the file in a save
// dialog and can then open its folder; in a browser the download goes to the
// browser's own download folder, as a link click.
import { showToast } from "./toast.js";

const nativeFiles = () => window.go?.desktop?.DesktopFiles || null;

// canSaveNatively is true in the desktop window, which has a save dialog.
export function canSaveNatively(native = nativeFiles()) {
	return typeof native?.SaveDownload === "function";
}

function clickDownload(path, fileName) {
	const link = document.createElement("a");
	link.href = path;
	link.download = fileName;
	document.body.append(link);
	link.click();
	link.remove();
}

// saveDownload saves the file served at path. It returns "saved", "cancelled"
// (the person closed the dialog) or "failed" (already reported), or "started"
// when a browser took over the download.
export async function saveDownload(path, fileName, { native = nativeFiles(), toast = showToast, browserDownload = clickDownload, savedMessage = (name) => `Saved ${name}` } = {}) {
	if (!canSaveNatively(native)) {
		browserDownload(path, fileName);
		return "started";
	}
	try {
		const saved = await native.SaveDownload(path, fileName);
		if (!saved) return "cancelled";
		toast(savedMessage(savedName(saved)), { label: "Show in folder", run: () => native.ShowExportInFolder().catch((error) => toast(String(error?.message || error))) });
		return "saved";
	} catch (error) {
		toast(String(error?.message || error) || "The export could not be saved");
		return "failed";
	}
}

// savedName is the file's name without its folder, for either kind of separator.
export function savedName(path) {
	return String(path).split(/[\\/]/).pop();
}
