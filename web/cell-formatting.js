(function initializeCellFormatting(root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlineCellFormatting = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function cellFormattingFactory() {
	"use strict";

	const numberFormats = new Set(["number", "currency", "percent", "date", "text"]);
	const alignments = new Set(["left", "center", "right"]);

	function normalizeCellFormat(input) {
		const result = {};
		if (numberFormats.has(input?.numberFormat)) result.numberFormat = input.numberFormat;
		const decimals = Number(input?.decimals);
		if (Number.isInteger(decimals) && decimals >= 0 && decimals <= 6) result.decimals = decimals;
		if (alignments.has(input?.alignment)) result.alignment = input.alignment;
		return Object.keys(result).length ? result : null;
	}

	function mergeCellFormat(current, patch) {
		const next = { ...(normalizeCellFormat(current) || {}) };
		for (const [key, value] of Object.entries(patch || {})) {
			if (value === null || value === "default" || value === "automatic") delete next[key];
			else next[key] = value;
		}
		return normalizeCellFormat(next);
	}

	function applyFormatChanges(formats, changes, property) {
		if (property !== "previous" && property !== "next") throw new Error("A format change direction is required");
		for (const change of changes) {
			const format = normalizeCellFormat(change[property]);
			if (format) formats[change.key] = format;
			else delete formats[change.key];
		}
	}

	function commonFormatValue(formats, property, fallback) {
		if (!formats.length) return fallback;
		const values = formats.map((format) => format?.[property] ?? fallback);
		return values.every((value) => value === values[0]) ? values[0] : "mixed";
	}

	return { applyFormatChanges, commonFormatValue, mergeCellFormat, normalizeCellFormat };
});
