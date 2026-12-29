#!/usr/bin/env node
// Browser smoke test: drives the real UI against the built-in demo dataset in a
// headless Chrome or Edge and checks the main workflows end to end.
//
//   node scripts/smoke.mjs                 run every feature; skip (exit 0) if no browser is found
//   node scripts/smoke.mjs pivots charts   run only the named features
//   node scripts/smoke/pivots.mjs          run one feature file directly
//   node scripts/smoke.mjs --require       fail instead of skipping (use in CI)
//   node scripts/smoke.mjs --headed        show the browser window while it runs
//   node scripts/smoke.mjs --bin PATH      test an existing gridline binary
//   node scripts/smoke.mjs --browser P     use a specific Chrome/Edge executable
//
// Each feature lives in scripts/smoke/<name>.mjs and starts from a known state
// (see fresh() in scripts/smoke/harness.mjs), so any one can run on its own.
import { runSmoke } from "./smoke/harness.mjs";
import * as start from "./smoke/start.mjs";
import * as layout from "./smoke/layout.mjs";
import * as scrollbar from "./smoke/scrollbar.mjs";
import * as accessibility from "./smoke/accessibility.mjs";
import * as sortFilter from "./smoke/sort-filter.mjs";
import * as formulas from "./smoke/formulas.mjs";
import * as columns from "./smoke/columns.mjs";
import * as countsExports from "./smoke/counts-exports.mjs";
import * as pivots from "./smoke/pivots.mjs";
import * as charts from "./smoke/charts.mjs";
import * as editing from "./smoke/editing.mjs";
import * as worksheets from "./smoke/worksheets.mjs";
import * as files from "./smoke/files.mjs";
import * as connection from "./smoke/connection.mjs";
import * as loadFailure from "./smoke/load-failure.mjs";
import * as exportFormats from "./smoke/export-formats.mjs";
import * as appearance from "./smoke/appearance.mjs";
import * as keyboardMenus from "./smoke/keyboard-menus.mjs";
import * as financeFormats from "./smoke/finance-formats.mjs";
import * as hosted from "./smoke/hosted.mjs";

const features = [start, layout, scrollbar, accessibility, sortFilter, formulas, columns, countsExports, pivots, charts, editing, worksheets, files, connection, loadFailure, exportFormats, appearance, keyboardMenus, financeFormats, hosted];

// Arguments that are not options (or an option's value) name features to run.
const args = process.argv.slice(2);
const takesValue = new Set(["--bin", "--browser"]);
const named = args.filter((arg, index) => !arg.startsWith("--") && !takesValue.has(args[index - 1]));
const unknown = named.filter((name) => !features.some((feature) => feature.name === name));
if (unknown.length) {
	console.error(`unknown feature: ${unknown.join(", ")}\nfeatures: ${features.map((feature) => feature.name).join(", ")}`);
	process.exit(2);
}
runSmoke(named.length ? features.filter((feature) => named.includes(feature.name)) : features);
