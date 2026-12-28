// Lets Node import the browser modules that read the shared state: it attaches
// the classic-script modules to `window` the way index.html does, and gives the
// DOM and storage lookups something harmless to return. Used only by tests.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { registerActions, resetActions } from "./actions.js";

const require = createRequire(import.meta.url);
const web = (name) => require(fileURLToPath(new URL(`../${name}`, import.meta.url)));

const scripts = {
	GridlineWorkbook: "workbook-model.js",
	GridlineFormula: "formula-engine.js",
	GridlineCalculatedColumns: "calculated-column-engine.js",
	GridlineFormulaAuthoring: "formula-authoring.js",
	GridlineVirtualGrid: "grid-virtualization.js",
	GridlineNavigation: "grid-navigation.js",
	GridlinePivot: "pivot-model.js",
	GridlineCharts: "chart-model.js",
	GridlineQuerySessions: "query-session-client.js",
	GridlineRangeEditing: "range-editing.js",
	GridlineCellFormatting: "cell-formatting.js",
	GridlineApi: "api-client.js",
};

// The workbook store is created from the module's factory over the local-storage
// stub, as a browser without IndexedDB would.
const factories = { GridlineWorkbookStore: ["workbook-store.js", (api) => api.createWorkbookStore({ localStorage: { getItem: (key) => globalThis.localStorage.getItem(key), setItem: (key, value) => globalThis.localStorage.setItem(key, value), removeItem: (key) => globalThis.localStorage.removeItem(key) } })] };

const element = () => new Proxy({ style: {}, dataset: {}, querySelector: () => null, querySelectorAll: () => [], scrollIntoView() {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {}, append() {}, replaceChildren() {}, setAttribute() {}, removeAttribute() {}, focus() {} }, {
	get: (target, key) => (key in target ? target[key] : undefined),
	set: (target, key, value) => { target[key] = value; return true; },
});

export async function loadBrowserModules(paths) {
	globalThis.window = globalThis;
	for (const [name, file] of Object.entries(scripts)) globalThis[name] = web(file);
	globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
	for (const [name, [file, create]] of Object.entries(factories)) globalThis[name] = create(web(file));
	globalThis.document = { querySelector: element, querySelectorAll: () => [], createElement: element, addEventListener() {} };
	return Promise.all(paths.map((path) => import(path)));
}

// withActions replaces the hub with recorders for one test.
export function fakeActions(overrides = {}) {
	const calls = [];
	const record = (name) => (...args) => { calls.push([name, ...args]); return overrides[name]?.(...args); };
	globalThis.document.querySelectorAll = () => [];
	globalThis.document.createElement = element;
	resetActions();
	registerActions(Object.fromEntries(["render", "persistWorkbook", "showToast", "globalRowNumber", "createQuerySnapshot", "renderFormattingToolbar", "renderVirtualRows", "resetPaging", "updateLocationHistoryControls", "restoreColumnLayout", "restoreCalculatedColumns", "restorePivot", "restorePivotView", "growBlankSheet"].map((name) => [name, record(name)])));
	return calls;
}
