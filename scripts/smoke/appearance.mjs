// Smoke test: dark mode stays readable and sticks, and the grid works from the keyboard alone.
// Run on its own with: node scripts/smoke/appearance.mjs
import { assert, fresh, helpers, runFeature, step } from "./harness.mjs";

export const name = "appearance";

export async function run(page, baseUrl) {
	await fresh(page, baseUrl);

	await step("dark mode is readable, applies to the grid and survives a reload", async () => {
		const colors = `(() => {
			const parse = (text) => text.match(/[\\d.]+/g).slice(0, 3).map(Number);
			const light = (rgb) => { const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
			const ratio = (a, b) => { const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
			const td = cell(1, 0); const style = getComputedStyle(td); const page = getComputedStyle(document.body);
			return { theme: document.documentElement.getAttribute('data-theme'), pageLight: light(parse(page.backgroundColor)), cellRatio: ratio(parse(style.color), parse(style.backgroundColor.startsWith('rgba(0, 0, 0, 0') ? page.backgroundColor : style.backgroundColor)), headRatio: (() => { const th = document.querySelector('#gridHead th'); const s = getComputedStyle(th); return ratio(parse(s.color), parse(s.backgroundColor.startsWith('rgba(0, 0, 0, 0') ? page.backgroundColor : s.backgroundColor)); })() };
		})()`;
		await page.eval("(async () => { for (let i = 0; i < 3 && document.documentElement.getAttribute('data-theme') !== 'dark'; i++) { $('themeButton').click(); await wait(50); } return true; })()");
		await page.until("document.documentElement.getAttribute('data-theme') === 'dark'", "dark mode");
		const dark = await page.eval(colors);
		assert(dark.pageLight < 0.2, `the page should be dark, relative luminance ${dark.pageLight}`);
		assert(dark.cellRatio >= 4.5, `cell text should keep a 4.5:1 contrast in dark mode, got ${dark.cellRatio.toFixed(2)}`);
		assert(dark.headRatio >= 4.5, `header text should keep a 4.5:1 contrast in dark mode, got ${dark.headRatio.toFixed(2)}`);
		await page.reload();
		await page.eval(helpers);
		await page.until("document.documentElement.getAttribute('data-theme') === 'dark'", "dark mode to survive a reload");
		await page.eval("(async () => { for (let i = 0; i < 3 && document.documentElement.getAttribute('data-theme') !== null; i++) { $('themeButton').click(); await wait(50); } return true; })()");
		await page.until("document.documentElement.getAttribute('data-theme') === null", "the theme to return to following the system");
		await page.until("dataRows().length > 3", "the grid after the reload");
	});

	await step("moves, jumps, edits, searches and asks for help with the keyboard alone", async () => {
		await page.until("dataRows().length > 3", "rows in the grid");
		await page.eval("$('gridWrap').focus(); true");
		const reference = () => page.eval("$('cellReference').value");
		await page.eval("smokePick(2, 1); true");
		assert(await reference() === "B3", `a click should select B3, got ${await reference()}`);
		await page.eval("pressKey('ArrowDown'); pressKey('ArrowRight'); true");
		await page.until("$('cellReference').value === 'C4'", "arrow keys to move to C4");
		await page.eval("pressKey('Home'); true");
		await page.until("$('cellReference').value === 'A4'", "Home to reach the first column");

		await page.eval("pressKey('g', { ctrlKey: true }); true");
		await page.until("$('goToDialog').open", "Ctrl+G to open Go to");
		await page.eval("$('goToInput').value = 'C10'; $('goToInput').form.requestSubmit(); true");
		await page.until("!$('goToDialog').open && $('cellReference').value === 'C10'", "Go to to land on C10");

		const before = await page.eval("cellText(9, 3)");
		await page.eval("pressKey('F2'); true");
		await page.until("document.activeElement === $('formulaValue') || document.activeElement?.tagName === 'INPUT'", "F2 to start editing");
		await page.eval("pressKey('Escape'); true");
		assert(await page.eval("cellText(9, 3)") === before, "Escape should cancel an edit and leave the value as it was");

		await page.eval("pressKey('k', { ctrlKey: true }); true");
		await page.until("document.activeElement === $('searchInput')", "Ctrl+K to focus the search box");
		await page.eval("document.activeElement.blur(); pressKey('?'); true");
		await page.until("$('shortcutsDialog')?.open || [...document.querySelectorAll('dialog')].some((d) => d.open && /shortcut/i.test(d.textContent))", "? to show the keyboard shortcuts");
		await page.eval("pressKey('Escape'); [...document.querySelectorAll('dialog')].forEach((d) => d.open && d.close()); true");
	});

	await step("Refresh keeps the selected row instead of returning to row 1", async () => {
		await page.eval("pressKey('g', { ctrlKey: true }); true");
		await page.until("$('goToDialog').open", "Go to to open");
		await page.eval("$('goToInput').value = 'B4321'; $('goToInput').form.requestSubmit(); true");
		await page.until("!$('goToDialog').open && $('cellReference').value === 'B4321'", "the jump to row 4,321");
		await page.eval("$('refreshButton').click(); true");
		await page.until("$('cellReference').value === 'B4321' && dataRows().length > 3", "Refresh to return to row 4,321");
	});
}

runFeature(import.meta.url, { name, run });
