// Drawing a sparkline into a grid cell as a small SVG, from the shapes in
// sparkline-model.js. The cell says the trend in words for screen readers and
// as its tooltip.
import { sparkline, sparklineHeight, sparklineSummary, sparklineWidth } from "./sparkline-model.js";

const svgNamespace = "http://www.w3.org/2000/svg";

function shape(page, name, attributes) {
	const element = page.createElementNS(svgNamespace, name);
	for (const [attribute, value] of Object.entries(attributes)) element.setAttribute(attribute, String(value));
	return element;
}

// fillSparkline draws `values` (one per column, in order) into `cell` as a
// line or columns; `labels` name the columns for the description and
// `format` writes a number in it.
export function fillSparkline(cell, values, labels, kind, format = String) {
	cell.classList.add("sparkline-cell");
	const drawn = sparkline(values, { kind, width: sparklineWidth, height: sparklineHeight });
	const summary = sparklineSummary(values, labels, format);
	cell.title = summary;
	cell.setAttribute("aria-label", summary);
	if (!drawn) {
		cell.textContent = "—";
		return;
	}
	const make = (name, attributes) => shape(cell.ownerDocument, name, attributes);
	const svg = make("svg", { class: `sparkline sparkline-${kind}`, viewBox: `0 0 ${drawn.width} ${drawn.height}`, width: drawn.width, height: drawn.height, "aria-hidden": "true", focusable: "false" });
	if (kind === "column") {
		if (drawn.bars.some((bar) => bar.negative)) svg.append(make("line", { class: "sparkline-axis", x1: 0, x2: drawn.width, y1: drawn.zero, y2: drawn.zero }));
		for (const bar of drawn.bars) {
			const classes = ["sparkline-bar", bar.negative ? "negative" : "", bar.high ? "high" : "", bar.low ? "low" : ""].filter(Boolean).join(" ");
			svg.append(make("rect", { class: classes, x: bar.x, y: bar.y, width: bar.width, height: bar.height, rx: Math.min(1, bar.width / 2) }));
		}
	} else {
		for (const segment of drawn.segments) {
			if (segment.length === 1) svg.append(make("circle", { class: "sparkline-point", cx: segment[0].x, cy: segment[0].y, r: 1.5 }));
			else svg.append(make("polyline", { class: "sparkline-line", points: segment.map((point) => `${point.x},${point.y}`).join(" ") }));
		}
		// The last point goes underneath, so a high or low that is also the last
		// value keeps its own mark: the high a solid dot, the low a hollow ring.
		svg.append(make("circle", { class: "sparkline-marker last", cx: drawn.last.x, cy: drawn.last.y, r: 1.75 }));
		if (drawn.low) svg.append(make("circle", { class: "sparkline-marker low", cx: drawn.low.x, cy: drawn.low.y, r: 2.25 }));
		if (drawn.high) svg.append(make("circle", { class: "sparkline-marker high", cx: drawn.high.x, cy: drawn.high.y, r: 2.25 }));
	}
	cell.replaceChildren(svg);
}

// fillSparklineNote fills a trend cell that has nothing to draw, saying why.
export function fillSparklineNote(cell, reason) {
	cell.classList.add("sparkline-cell");
	cell.textContent = "—";
	cell.title = reason;
	cell.setAttribute("aria-label", reason);
}
