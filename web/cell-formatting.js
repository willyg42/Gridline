(function initializeCellFormatting(root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlineCellFormatting = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function cellFormattingFactory() {
	"use strict";

	const maximumPartialLength = 300;
	const numberFormats = new Set(["number", "currency", "percent", "date", "text", "custom"]);
	// A custom format is a code (see web/app/number-format-code.js), kept with the format.
	const maximumCodeLength = 100;
	// As many places as Automatic can show, so a step from there is one place.
	const maximumCellDecimals = 15;
	const alignments = new Set(["left", "center", "right"]);

	function normalizeCellFormat(input) {
		const result = {};
		if (numberFormats.has(input?.numberFormat)) result.numberFormat = input.numberFormat;
		if (result.numberFormat === "custom") {
			const code = typeof input.code === "string" ? input.code : "";
			if (code.trim() && code.length <= maximumCodeLength) result.code = code;
			else delete result.numberFormat;
		}
		const decimals = Number(input?.decimals);
		if (Number.isInteger(decimals) && decimals >= 0 && decimals <= maximumCellDecimals) result.decimals = decimals;
		if (alignments.has(input?.alignment)) result.alignment = input.alignment;
		// Pasted from a list cut to its first rows (cut-pasted.js).
		if (Number.isInteger(input?.cutList) && input.cutList > 0) result.cutList = input.cutList;
		// Pasted from a period the data covers only in part (cut-pasted.js).
		if (typeof input?.partial === "string" && input.partial.trim()) result.partial = input.partial.slice(0, maximumPartialLength);
		return Object.keys(result).length ? result : null;
	}

	function mergeCellFormat(current, patch) {
		const next = { ...(normalizeCellFormat(current) || {}) };
		for (const [key, value] of Object.entries(patch || {})) {
			if (value === null || value === "default" || value === "automatic") delete next[key];
			else next[key] = value;
		}
		// A code belongs to the custom format only.
		if (next.numberFormat !== "custom") delete next.code;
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

	return { applyFormatChanges, commonFormatValue, maximumCellDecimals, mergeCellFormat, normalizeCellFormat };
});
