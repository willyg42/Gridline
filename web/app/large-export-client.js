// Large exports: Snowflake writes the file in the background and the person
// downloads it from File › Exports when it is ready. This module is the API
// client and the wording; large-exports.js draws it. See
// docs/staged-exports-design.md.

export function createLargeExportClient({ fetchImpl }) {
	async function call(path, options) {
		const response = await fetchImpl(path, options);
		const payload = response.status === 204 ? {} : await response.json().catch(() => ({}));
		return { response, payload };
	}
	const failure = (payload, fallback) => new Error(payload?.error || fallback);

	return {
		// settings reports whether large exports are on and the two row limits.
		async settings() {
			try {
				const { response, payload } = await call("/api/v1/connection");
				if (!response.ok || payload.largeExports !== true) return { enabled: false };
				return { enabled: true, streamLimit: Number(payload.exportRowLimit) || 0, largeLimit: Number(payload.largeExportRowLimit) || 0 };
			} catch {
				return { enabled: false };
			}
		},
		async list() {
			const { response, payload } = await call("/api/v1/export-jobs");
			if (!response.ok) throw failure(payload, "The exports could not be loaded");
			return Array.isArray(payload.exports) ? payload.exports : [];
		},
		// start asks Snowflake to prepare the file for an export definition.
		async start(definition) {
			const { response, payload } = await call("/api/v1/exports", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ ...definition, staged: true }),
			});
			if (!response.ok) throw failure(payload, "The export could not be started");
			return payload;
		},
		// remove cancels a running export or deletes a finished one's file.
		async remove(id) {
			const { response, payload } = await call(`/api/v1/export-jobs/${encodeURIComponent(id)}`, { method: "DELETE" });
			if (!response.ok && response.status !== 404) throw failure(payload, "The export could not be removed");
		},
	};
}

// offerLargeExport reports whether to ask between a direct download and a
// file prepared in Snowflake: only for rows (not pivots or Excel files), and
// only when more rows are known to match than a direct download holds.
export function offerLargeExport({ settings, format, pivotShowing, rows }) {
	if (!settings?.enabled || pivotShowing || format === "xlsx") return false;
	return Number.isFinite(rows) && settings.streamLimit > 0 && rows > settings.streamLimit;
}

// exportRows is how many rows the export would have, when that is known: the
// matching count with a search or filters, the table count without.
export function exportRows({ filtered, matching, tableRows }) {
	if (filtered) return matching?.status === "ready" && Number.isFinite(matching.rows) ? matching.rows : null;
	return Number.isFinite(tableRows) ? tableRows : null;
}

export function largeExportChoiceText({ rows, settings }, formatNumber) {
	const all = settings.largeLimit && rows > settings.largeLimit
		? `the first ${formatNumber(settings.largeLimit)} rows`
		: `all ${formatNumber(rows)} rows`;
	return `${formatNumber(rows)} rows match. A direct download holds the first ${formatNumber(settings.streamLimit)}. `
		+ `Snowflake can prepare a file with ${all}; it appears in File › Exports when it is ready, and is kept for 24 hours.`;
}

export function formatBytes(bytes) {
	const units = ["bytes", "KB", "MB", "GB", "TB"];
	let value = Number(bytes) || 0;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit += 1;
	}
	const shown = unit === 0 ? String(value) : value.toFixed(value < 10 ? 1 : 0);
	return `${shown} ${units[unit]}`;
}

// describeLargeExport is one line of the Exports list: what state the file is
// in, and what can be done with it.
export function describeLargeExport(job, formatNumber) {
	switch (job.status) {
	case "ready": {
		const rows = job.truncated ? `first ${formatNumber(job.rows)} rows` : `${formatNumber(job.rows || 0)} rows`;
		const count = job.files?.length || 0;
		const files = count > 1 ? `${formatNumber(count)} files · ` : "";
		return { detail: `Ready · ${files}${formatBytes(job.size)} · ${rows}`, actions: ["download", "record", "delete"] };
	}
	case "failed":
		return { detail: `Failed: ${job.problem || "Snowflake could not prepare the file"}`, actions: ["remove"] };
	case "cancelled":
		return { detail: "Cancelled", actions: ["remove"] };
	default:
		return { detail: job.part > 1 ? `Preparing in Snowflake · writing file ${formatNumber(job.part)}…` : "Preparing in Snowflake…", actions: ["cancel"] };
	}
}

export const anyPreparing = (jobs) => jobs.some((job) => job.status === "preparing");

// newlyReady lists the jobs that were preparing before and are ready now.
export function newlyReady(before, after) {
	const preparing = new Set(before.filter((job) => job.status === "preparing").map((job) => job.id));
	return after.filter((job) => job.status === "ready" && preparing.has(job.id));
}

// downloadPath is where one of a ready job's files is downloaded from: the
// first by default. A result split across files has one per part.
// recordPath is where the text note saying where a ready export came from is downloaded.
export function recordPath(job) {
	return `/api/v1/export-jobs/${encodeURIComponent(job.id)}/record`;
}

// recordFileName names that note after the export: report.csv gives report-record.txt.
export function recordFileName(fileName) {
	return `${String(fileName || "export").replace(/\.[^.]+$/, "")}-record.txt`;
}

export function downloadPath(job, index = 0) {
	const file = job.files?.[index];
	return file ? `/api/v1/export-jobs/${encodeURIComponent(job.id)}/files/${encodeURIComponent(file.name)}` : "";
}
