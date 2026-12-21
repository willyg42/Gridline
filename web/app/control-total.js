// Control totals: comparing a column's total with a figure the person expects from
// another system. Money is compared as exact decimals, never as floating point, so
// a difference of one cent shows as one cent.

// parseDecimal reads a figure as typed or as the warehouse returned it: "1,234.50",
// "$1,234.50", "(1,234.50)", "-1234.5", "1.2E3". It returns { units, scale } (the value
// is units / 10^scale) or null when the text is not a number.
export function parseDecimal(input) {
	let text = String(input ?? "").trim();
	if (!text) return null;
	let negative = false;
	if (/^\(.*\)$/.test(text)) {
		negative = true;
		text = text.slice(1, -1).trim();
	}
	if (text.startsWith("-") || text.startsWith("+")) {
		negative = negative !== (text[0] === "-");
		text = text.slice(1).trim();
	}
	text = text.replace(/^[$€£¥]\s*/, "");
	const match = text.match(/^(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/);
	if (!match || (match[1] === undefined && !match[2])) return null;
	const whole = (match[1] || "0").replaceAll(",", "");
	const fraction = match[2] || "";
	let units = BigInt(whole + fraction);
	let scale = fraction.length;
	const exponent = match[3] ? Number(match[3]) : 0;
	if (Math.abs(exponent) > 40) return null;
	if (exponent > 0) {
		const shift = Math.min(exponent, scale);
		scale -= shift;
		units *= 10n ** BigInt(exponent - shift);
	} else if (exponent < 0) {
		scale += -exponent;
	}
	return { units: negative ? -units : units, scale };
}

function align(left, right) {
	const scale = Math.max(left.scale, right.scale);
	return {
		scale,
		left: left.units * 10n ** BigInt(scale - left.scale),
		right: right.units * 10n ** BigInt(scale - right.scale),
	};
}

// decimalText writes { units, scale } as plain digits with no trailing zeros after the point.
export function decimalText({ units, scale }) {
	const negative = units < 0n;
	const digits = (negative ? -units : units).toString().padStart(scale + 1, "0");
	const whole = digits.slice(0, digits.length - scale);
	const fraction = scale ? digits.slice(digits.length - scale).replace(/0+$/, "") : "";
	return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

// controlComparison compares a total with the figure typed in. status is "empty" (nothing
// typed), "invalid" (not a number), "match" or "differs"; difference is total minus
// expected, as exact decimal text.
export function controlComparison(total, expectedText) {
	if (!String(expectedText ?? "").trim()) return { status: "empty", difference: "" };
	const expected = parseDecimal(expectedText);
	const actual = parseDecimal(total);
	if (!expected || !actual) return { status: "invalid", difference: "" };
	const { left, right, scale } = align(actual, expected);
	const difference = left - right;
	return { status: difference === 0n ? "match" : "differs", difference: decimalText({ units: difference, scale }) };
}
