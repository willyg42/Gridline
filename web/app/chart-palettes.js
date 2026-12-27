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

// seriesColor is the colour of a chart's series (or a pie's slice) by its
// place: its own, or its palette's. A palette has eight colours that are not
// repeated: later series share a neutral and are told apart by name.
export function seriesColor(config, index) {
	const own = config?.seriesColors?.[index];
	if (names.includes(own)) return named(own);
	if (index > 7) return "var(--series-other)";
	return Object.hasOwn(paletteLabels, config?.palette || "") && config.palette !== "standard" ? `var(--${config.palette}-${index + 1})` : `var(--series-${index + 1})`;
}
