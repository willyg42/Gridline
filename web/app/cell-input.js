// Turning text typed or pasted into a cell into a value overlay. Formulas are
// handled by the caller (they need the worksheet's references); this covers
// plain values, which depend on the column's type.

// valueOverlayFromText returns { kind: "value", value } or, for blank input when
// blankAsValue is false, null (meaning "no change").
export function valueOverlayFromText(text, column, blankAsValue = true) {
	if (!blankAsValue && text === "") return null;
	if (text === "") return { kind: "value", value: "" };
	if (["number", "currency"].includes(column.type)) {
		const numeric = Number(text.replaceAll(",", "").replace(/^\$/, "").trim());
		if (!Number.isFinite(numeric)) throw new Error(`${column.label} requires a numeric value`);
		return { kind: "value", value: numeric };
	}
	if (column.type === "percent") {
		const percentText = text.replaceAll(",", "").trim();
		const numeric = Number(percentText.replace(/%$/, ""));
		if (!Number.isFinite(numeric)) throw new Error(`${column.label} requires a percentage value`);
		return { kind: "value", value: percentText.endsWith("%") ? numeric / 100 : numeric };
	}
	return { kind: "value", value: text };
}
