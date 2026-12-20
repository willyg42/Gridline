// Smoke test: menus, side panels and dialogs work with real key presses (Tab order,
// Enter, arrows, Escape) and give focus back to where the person was.
// Run on its own with: node scripts/smoke/keyboard-menus.mjs
import { assert, fresh, runFeature, step } from "./harness.mjs";

export const name = "keyboard-menus";

export async function run(page, baseUrl) {
	await fresh(page, baseUrl);
	const active = () => page.eval("document.activeElement?.id || document.activeElement?.tagName");

	await step("the File menu opens with Enter, moves with the arrows and gives focus back on Escape", async () => {
		await page.eval("$('fileMenuButton').focus(); true");
		await page.press("Enter");
		await page.until("$('fileMenu').open", "the File menu to open");
		await page.press("ArrowDown");
		assert(await active() === "newWorkbookButton", `ArrowDown should reach the first item, got ${await active()}`);
		await page.press("End");
		const last = await page.eval("(() => { const items = [...document.querySelectorAll('#fileMenuList [role=menuitem]:not(:disabled)')].filter((item) => item.offsetParent !== null); return items[items.length - 1] === document.activeElement; })()");
		assert(last, "End should move to the last item in the menu");
		await page.press("Home");
		assert(await active() === "newWorkbookButton", "Home should return to the first item");
		await page.press("Escape");
		assert(!(await page.eval("$('fileMenu').open")) && await active() === "fileMenuButton", `Escape should close the menu and focus File, got ${await active()}`);
	});

	await step("the Filter and Columns panels open from the keyboard and Escape returns to the button", async () => {
		for (const [button, panel] of [["filterButton", "filterPanel"], ["columnsButton", "columnsPanel"]]) {
			await page.eval(`$('${button}').focus(); true`);
			await page.press("Enter");
			await page.until(`!$('${panel}').hidden && $('${panel}').contains(document.activeElement)`, `${panel} to open with focus inside it`);
			await page.press("Escape");
			await page.until(`$('${panel}').hidden`, `${panel} to close`);
			assert(await active() === button, `Escape should return focus to ${button}, got ${await active()}`);
		}
	});

	await step("the connection dialog takes focus when opened and returns it on Escape", async () => {
		await page.eval("$('connectionButton').focus(); true");
		await page.press("Enter");
		await page.until("$('connectionDialog').open && $('connectionDialog').contains(document.activeElement)", "the dialog to open with focus inside");
		await page.press("Escape");
		await page.until("!$('connectionDialog').open", "the dialog to close");
		assert(await active() === "connectionButton", `focus should return to the button, got ${await active()}`);
	});

	await step("the cell menu opens with Shift+F10 and closes with Escape", async () => {
		await page.eval("smokePick(2, 1); $('gridWrap').focus(); true");
		await page.press("F10", { shift: true });
		await page.until("document.querySelector('.context-menu')", "the cell menu");
		assert(await page.eval("document.querySelector('.context-menu').contains(document.activeElement)"), "focus should move into the cell menu");
		await page.press("Escape");
		await page.until("!document.querySelector('.context-menu')", "the cell menu to close");
	});

	await step("every control is named, reachable by Tab and shows where focus is", async () => {
		const unnamed = await page.eval(`[...document.querySelectorAll('button, input, select, summary, [role=button]')].filter((e) => e.offsetParent !== null && !(e.getAttribute('aria-label') || e.title || (e.textContent || '').trim() || e.labels?.length || e.getAttribute('placeholder'))).map((e) => e.id || e.className || e.tagName)`);
		assert(unnamed.length === 0, `controls without a name: ${unnamed.join(", ")}`);
		const skipped = await page.eval(`[...document.querySelectorAll('button, input, select')].filter((e) => e.offsetParent !== null && e.tabIndex < 0 && !e.disabled).map((e) => e.id || e.className)`);
		assert(skipped.length === 0, `visible controls outside the tab order: ${skipped.join(", ")}`);
		await page.eval("$('themeButton').focus(); true");
		await page.press("Tab");
		const ring = await page.eval("(() => { const style = getComputedStyle(document.activeElement); return { outline: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 1, shadow: style.boxShadow !== 'none' }; })()");
		assert(ring.outline || ring.shadow, "the focused control should show a focus ring");
	});

	await step("typing in the Go to box replaces the cell it starts with", async () => {
		await page.eval("smokePick(4, 2); $('gridWrap').focus(); pressKey('g', { ctrlKey: true }); true");
		await page.until("$('goToDialog').open && document.activeElement === $('goToInput')", "Go to to open with its box focused");
		assert(await page.eval("$('goToInput').value") === "C5", "the box should start with the selected cell");
		for (const key of ["B", "7"]) await page.press(key);
		assert(await page.eval("$('goToInput').value") === "B7", `typing should replace the starting cell, got ${await page.eval("$('goToInput').value")}`);
		await page.press("Enter");
		await page.until("!$('goToDialog').open && $('cellReference').value === 'B7'", "Enter to jump to B7");
	});
}

runFeature(import.meta.url, { name, run });
