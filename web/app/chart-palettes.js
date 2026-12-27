// The colours a chart's series are drawn in: a palette for the chart, and a
// colour of its own for any series. Every colour is a token in styles.css with
// a value for the light and the dark theme; within a palette neighbours stay
// apart for colour-blind readers, and the further palettes read at 3:1
// against the card. The emailed
// picture and the Excel file use the light values (internal/server/chart_colours.go).
// Which names are saved is decided in chart-model.js; a test keeps them the same.
export const paletteLabels = { standard: "Standard", cool: "Cool", warm: "Warm", blues: "Blues" };

// seriesColorLabels name the colours one series can be given.
export const seriesColorLabels = { blue: "Blue", orange: "Orange", teal: "Teal", amber: "Amber", pink: "Pink", green: "Green", violet: "Violet", red: "Red", grey: "Grey" };

const names = Object.keys(seriesColorLabels);
const named = (name) => (name === "grey" ? "var(--series-other)" : `var(--series-${names.indexOf(name) + 1})`);

// seriesColor is the colour of a chart's series (or a pie's slice): its own,
// a name of the list or a #rrggbb, or its palette's at the place the chart
// gives it (data.colors, by name, worked out in chart-model.js). A palette has
// eight colours that are not repeated: later series share a neutral and are
// told apart by name.
export function seriesColor(data, index) {
	const { color = "", place = index } = data?.colors?.[index] || {};
	if (names.includes(color)) return named(color);
	if (/^#[0-9a-f]{6}$/.test(color)) return color;
	if (!(place >= 0 && place <= 7)) return "var(--series-other)";
	const palette = data?.config?.palette || "";
	return Object.hasOwn(paletteLabels, palette) && palette !== "standard" ? `var(--${palette}-${place + 1})` : `var(--series-${place + 1})`;
}

// The backgrounds a chart is drawn on: the card of the light theme, which is
// white as an email and a file are, and of the dark one (--surface).
export const chartBackgrounds = { light: "#ffffff", dark: "#171717" };

// contrastOf is the contrast of two #rrggbb colours, from 1 to 21 (WCAG 2).
export function contrastOf(first, second) {
	const luminance = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
		.map((part) => (part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4))
		.reduce((total, part, index) => total + part * [.2126, .7152, .0722][index], 0);
	const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
	return (light + .05) / (dark + .05);
}

// contrastHint says where a colour of one's own is hard to see: under 3:1
// against a background the chart is drawn on. "" when it reads on both.
export function contrastHint(hex) {
	if (!/^#[0-9a-f]{6}$/.test(hex || "")) return "";
	const against = (background) => contrastOf(hex, background);
	// Cut, not rounded, so 2.96:1 is not written as the 3:1 it falls short of.
	const ratio = (value) => `${(Math.floor(value * 10) / 10).toFixed(1)}:1`;
	const [light, dark] = [against(chartBackgrounds.light), against(chartBackgrounds.dark)];
	const weak = [...(light < 3 ? [`on white, as in emails and files (${ratio(light)})`] : []), ...(dark < 3 ? [`in the dark theme (${ratio(dark)})`] : [])];
	return weak.length ? `Hard to see ${weak.join(" and ")}. Aim for 3:1 or more.` : "";
}
