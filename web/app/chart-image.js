// A chart as a picture: one self-contained SVG with the chart's title, legend
// and plot, which can be downloaded as it is or drawn into a PNG to copy or
// download. Styles come from the stylesheet, so they are written onto each
// shape; the picture then looks the same pasted into a slide or an email.

import { pictureNote } from "./chart-view.js";

// The style properties a chart's shapes and text use.
export const inlinedProperties = [
	"fill", "fill-opacity", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray", "stroke-linecap", "stroke-linejoin",
	"opacity", "paint-order", "font-family", "font-size", "font-weight", "font-style", "text-anchor", "dominant-baseline", "visibility",
];

const escapeXml = (text) => String(text).replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[character]);

// chartImageFileName is a safe file name for a chart's picture.
export function chartImageFileName(title, extension) {
	const safe = String(title || "").replace(/[^a-z0-9_-]+/gi, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "chart";
	return `${safe}.${extension}`;
}

// legendRows lays legend entries out left to right, wrapping at width. Text
// width is estimated from its length, so long names do not run into each other.
export function legendRows(items, width, { fontSize = 11, swatch = 10, gap = 16 } = {}) {
	const rows = [];
	let row = [];
	let x = 0;
	for (const item of items) {
		const label = String(item.label);
		const itemWidth = swatch + 6 + Math.ceil(label.length * fontSize * 0.58);
		if (row.length && x + itemWidth > width) {
			rows.push(row);
			row = [];
			x = 0;
		}
		row.push({ ...item, label, x });
		x += itemWidth + gap;
	}
	if (row.length) rows.push(row);
	return rows;
}

// wrappedText breaks a note into lines of at most `width`, between words, by
// the same estimate of a letter's width as the legend.
export function wrappedText(text, width, fontSize = 11) {
	const most = Math.max(10, Math.floor(width / (fontSize * 0.58)));
	const lines = [];
	for (const word of String(text || "").split(" ").filter(Boolean)) {
		if (lines.length && lines.at(-1).length + 1 + word.length <= most) lines[lines.length - 1] += ` ${word}`;
		else lines.push(word);
	}
	return lines;
}

// chartImageSvg puts the title, the legend, the plot (an SVG's markup, with
// its own width and height) and its footnote on one page with a margin, on a solid background.
export function chartImageSvg({ title = "", legend = [], plot = "", plotWidth, plotHeight, note = "", noteRoom = 0, background = "#ffffff", ink = "#1f2a44", muted = "#52607a", font = "DM Sans, system-ui, sans-serif" }) {
	const margin = 16;
	const width = Math.ceil(plotWidth + margin * 2);
	let y = margin;
	const parts = [];
	if (title) {
		parts.push(`<text x="${margin}" y="${y + 14}" fill="${escapeXml(ink)}" font-family="${escapeXml(font)}" font-size="15" font-weight="700">${escapeXml(title)}</text>`);
		y += 26;
	}
	for (const row of legendRows(legend, plotWidth)) {
		for (const item of row) {
			const x = margin + item.x;
			parts.push(`<rect x="${x}" y="${y + 2}" width="10" height="10" rx="2" fill="${escapeXml(item.color)}"/>`);
			parts.push(`<text x="${x + 16}" y="${y + 11}" fill="${escapeXml(muted)}" font-family="${escapeXml(font)}" font-size="11" font-weight="600">${escapeXml(item.label)}</text>`);
		}
		y += 18;
	}
	if (legend.length) y += 4;
	parts.push(`<svg x="${margin}" y="${y}" width="${plotWidth}" height="${plotHeight}" viewBox="0 0 ${plotWidth} ${plotHeight}">${plot}</svg>`);
	// The footnote (what a * means) starts in the room the plot leaves for it.
	const lines = wrappedText(note, plotWidth);
	const noteTop = y + plotHeight - Math.min(noteRoom, plotHeight);
	lines.forEach((line, index) => parts.push(`<text x="${margin}" y="${noteTop + 11 + index * 15}" fill="${escapeXml(muted)}" font-family="${escapeXml(font)}" font-size="11">${escapeXml(line)}</text>`));
	const height = Math.ceil(Math.max(y + plotHeight, noteTop + lines.length * 15) + margin);
	return {
		width,
		height,
		text: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="${escapeXml(background)}"/>${parts.join("")}</svg>`,
	};
}

// inlineStyles writes each original shape's computed style onto its copy.
// The two trees must have the same shape (the copy is a clone of the original).
export function inlineStyles(original, copy, computed = (element) => getComputedStyle(element)) {
	const originals = [original, ...original.querySelectorAll("*")];
	const copies = [copy, ...copy.querySelectorAll("*")];
	originals.forEach((element, index) => {
		const target = copies[index];
		if (!target) return;
		const style = computed(element);
		const declarations = inlinedProperties.map((property) => [property, style.getPropertyValue(property)]).filter(([, value]) => value && value !== "normal" && value !== "auto");
		if (declarations.length) target.setAttribute("style", declarations.map(([property, value]) => `${property}:${value}`).join(";"));
		target.removeAttribute("class");
		// A colour named by a page variable means nothing in a file; the style holds it.
		for (const attribute of [...target.attributes]) {
			if (attribute.value.includes("var(--")) target.removeAttribute(attribute.name);
		}
	});
}

// swatchColour is a legend swatch's colour as the browser drew it, since its
// style names a series variable that means nothing outside the page.
function swatchColour(swatch, computed) {
	if (!swatch) return "#888888";
	const drawn = computed(swatch).getPropertyValue("background-color");
	return drawn && drawn !== "rgba(0, 0, 0, 0)" ? drawn : swatch.style.background || "#888888";
}

// cardImage is the picture of one chart card, or null when it has no plot to
// draw (a KPI, or the chart shown as a table).
export function cardImage(card, { computed = (element) => getComputedStyle(element) } = {}) {
	const plot = card.querySelector(".chart-card-body svg");
	if (!plot) return null;
	const box = plot.getBoundingClientRect();
	const notice = card.querySelector(".chart-truncation");
	const copy = plot.cloneNode(true);
	inlineStyles(plot, copy, computed);
	// Hover tooltips belong to the screen, not the picture.
	copy.querySelectorAll("title").forEach((element) => element.remove());
	const page = computed(document.documentElement);
	const colour = (name, fallback) => page.getPropertyValue(name).trim() || fallback;
	const legend = [...card.querySelectorAll(".chart-legend span")].map((item) => ({ label: item.querySelector("b")?.textContent || "", color: swatchColour(item.querySelector("i"), computed) }));
	return chartImageSvg({
		title: card.querySelector(".chart-card-header strong")?.textContent || "",
		legend,
		// XML, not HTML, so text such as a non-breaking space stays valid in the file.
		plot: [...copy.childNodes].map((node) => new XMLSerializer().serializeToString(node)).join(""),
		note: pictureNote(notice?.textContent),
		noteRoom: notice?.getBoundingClientRect().height || 0,
		plotWidth: Math.round(box.width || Number(plot.getAttribute("width")) || 600),
		plotHeight: Math.round(box.height || Number(plot.getAttribute("height")) || 300),
		background: colour("--surface", "#ffffff"),
		ink: colour("--ink", "#1f2a44"),
		muted: colour("--blue-47", "#52607a"),
	});
}

// svgDataUrl is the picture as a data address, which the page may load as an
// image (it does not allow blob addresses for images).
export function svgDataUrl(text) {
	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
}

// pngBlob draws an SVG picture into a PNG at twice its size, for sharp pastes.
export function pngBlob(image, scale = 2) {
	return new Promise((resolve, reject) => {
		const picture = new Image();
		picture.onload = () => {
			const canvas = document.createElement("canvas");
			canvas.width = image.width * scale;
			canvas.height = image.height * scale;
			const context = canvas.getContext("2d");
			context.scale(scale, scale);
			context.drawImage(picture, 0, 0);
			canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The chart could not be drawn as a picture"))), "image/png");
		};
		picture.onerror = () => reject(new Error("The chart could not be drawn as a picture"));
		picture.src = svgDataUrl(image.text);
	});
}
