// Safe file names for what the app saves.

// workbookFileName makes a safe .gridline file name from a worksheet name.
export function workbookFileName(name) {
	const safe = String(name || "").replace(/[^a-z0-9_ -]+/gi, "").trim().replace(/\s+/g, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "") || "Workbook";
	return `${safe}.gridline`;
}
