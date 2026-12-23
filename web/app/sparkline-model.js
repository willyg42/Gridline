// Sparklines, the rules without the page: the shapes of a small line or column
// chart in one cell, drawn from a pivot row's values across its columns (which
// the warehouse has already summarized), and the words that describe it.
export const sparklineKinds = ["line", "column"];
export const sparklineWidth = 96;
export const sparklineHeight = 20;
const inset = 2;

const finite = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
const round = (number) => Math.round(number * 10) / 10;

// sparkline works out what to draw for `values` (a number or nothing for each
// column, in order) in a box of width × height. For a line: the segments of
// the line (broken where a value is missing) and the high, low and last
// points (no high or low when every value is equal); for columns: one bar
// per value from a zero line, negatives below, the highest and lowest marked.
// Returns null when no value (columns) or fewer than two values (a line) are
// numbers, as there is nothing to show then.
export function sparkline(values, { kind = "line", width = sparklineWidth, height = sparklineHeight } = {}) {
	const numbers = values.map((value) => (finite(value) ? Number(value) : null));
	const present = numbers.filter((value) => value !== null);
	if (present.length < (kind === "line" ? 2 : 1)) return null;
	const lowest = Math.min(...present);
	const highest = Math.max(...present);
	// Columns stand on zero, so zero is always in their range.
	const low = kind === "column" ? Math.min(lowest, 0) : lowest;
	const high = kind === "column" ? Math.max(highest, 0) : highest;
	const span = high - low;
	const y = (value) => (span === 0 ? height / 2 : inset + (high - value) / span * (height - inset * 2));
	// Equal values have no high or low to mark.
	const level = lowest === highest;
	const highAt = level ? -1 : numbers.indexOf(highest);
	const lowAt = level ? -1 : numbers.indexOf(lowest);
	if (kind === "column") {
		const slot = width / numbers.length;
		const gap = Math.min(2, slot * 0.25);
		const zero = y(0);
		const bars = numbers.flatMap((value, index) => {
			if (value === null) return [];
			const top = Math.min(y(value), zero);
			return [{
				x: round(index * slot + gap / 2),
				y: round(top),
				width: round(slot - gap),
				height: round(Math.max(1, Math.abs(y(value) - zero))),
				negative: value < 0,
				high: index === highAt,
				low: index === lowAt,
			}];
		});
		return { kind, width, height, bars, zero: round(zero) };
	}
	const step = numbers.length > 1 ? (width - inset * 2) / (numbers.length - 1) : 0;
	const point = (index) => ({ x: round(inset + index * step), y: round(y(numbers[index])) });
	const segments = [];
	let current = [];
	numbers.forEach((value, index) => {
		if (value === null) {
			if (current.length) segments.push(current);
			current = [];
		} else current.push(point(index));
	});
	if (current.length) segments.push(current);
	const lastAt = numbers.reduce((last, value, index) => (value === null ? last : index), -1);
	return { kind, width, height, segments, high: level ? null : point(highAt), low: level ? null : point(lowAt), last: point(lastAt) };
}

// sparklineSummary describes the trend in words, for a screen reader and a
// tooltip: from the first value to the last, and where the high and low are.
// `labels` name the columns; `format` writes a number as the grid shows it.
export function sparklineSummary(values, labels, format = String) {
	const points = values.map((value, index) => ({ value: finite(value) ? Number(value) : null, label: labels[index] ?? "" })).filter((point) => point.value !== null);
	if (!points.length) return "No values to chart";
	if (points.length === 1) return `${points[0].label}: ${format(points[0].value)}`;
	if (points.every((point) => point.value === points[0].value)) return `Level at ${format(points[0].value)} from ${points[0].label} to ${points.at(-1).label}`;
	const first = points[0];
	const last = points.at(-1);
	const high = points.reduce((best, point) => (point.value > best.value ? point : best));
	const low = points.reduce((best, point) => (point.value < best.value ? point : best));
	return `From ${format(first.value)} (${first.label}) to ${format(last.value)} (${last.label}); high ${format(high.value)} (${high.label}), low ${format(low.value)} (${low.label})`;
}
