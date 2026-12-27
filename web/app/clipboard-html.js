// A copied block as the HTML table other programs paste: every number as the
// plain number it is, with the format it is shown in beside it as the
// "mso-number-format" style spreadsheets read, so a pasted cell shows
// $704,930.4M and still adds up. Pure functions; no DOM, no state.

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);

const fixed = (places) => (places > 0 ? `.${"0".repeat(places)}` : "");

// cellFormatCode is the number format code of a cell's format ({ numberFormat,
// decimals, code }), or "" when the cell shows its number as it is.
export function cellFormatCode(format) {
	const decimals = Number.isInteger(format?.decimals) ? format.decimals : null;
	switch (format?.numberFormat) {
	case "custom": return format.code || "";
	case "currency": return `"$"#,##0${fixed(decimals ?? 2)}`;
	case "percent": return `0${fixed(decimals ?? 1)}%`;
	case "number": return `#,##0${fixed(decimals ?? 2)}`;
	default: return "";
	}
}

// styleFormat is a format code as the style writes it: quoted text one
// character at a time ("M" as \M), since a quote's own escape would run into
// a letter after it, then everything but letters and digits after a backslash.
export function styleFormat(code) {
	const unquoted = String(code).replace(/"([^"]*)"/g, (whole, text) => [...text].map((character) => (character === "$" ? "$" : `\\${character}`)).join(""));
	return [...unquoted].map((character) => (/[^\p{L}\p{N}$%]/u.test(character) ? `\\${character}` : character)).join("");
}

function cellHtml(cell) {
	const { value, format } = cell && typeof cell === "object" ? cell : { value: cell };
	if (typeof value === "number" && Number.isFinite(value)) {
		const code = cellFormatCode(format);
		const text = Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(15)));
		return code ? `<td style='mso-number-format:"${styleFormat(code).replace(/[&<>']/g, escapeHtml)}"'>${text}</td>` : `<td>${text}</td>`;
	}
	// A line break inside a cell stays in the cell.
	return `<td>${escapeHtml(value ?? "").replace(/\r\n?|\n/g, "<br style='mso-data-placement:same-cell'>")}</td>`;
}

// blockHtml is rows of cells, each { value, format } or a plain value, as a table.
export function blockHtml(rows) {
	return `<table>${rows.map((row) => `<tr>${row.map(cellHtml).join("")}</tr>`).join("")}</table>`;
}
