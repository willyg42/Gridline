// Paste Special (Ctrl+Alt+V, or Paste special… in the right-click menu):
// choose to paste all, only values, only formulas or only formats, to turn
// rows into columns, and to skip blank copied cells. The rules are in
// paste-special-model.js; the paste itself is clipboard-actions.js.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { showToast } from "./toast.js";
import { lastCopied, lastCopiedPayload, readPayload, requestPaste } from "./clipboard-actions.js";
import { refuseSeparateCells } from "./grid-selection.js";
import { pasteModes } from "./paste-special-model.js";
import { editRefusal, refuseEdit } from "./protection.js";
import { onClosed } from "./dialog-close.js";

// What the dialog will paste: the clipboard text and, when it was copied in
// Gridline, the block with its formulas and formats.
let source = null;

async function readSource() {
	try {
		const text = await navigator.clipboard.readText();
		return { text, payload: lastCopiedPayload(text) };
	} catch {
		// The browser would not read the clipboard: the last copy made here still can be pasted.
		const last = lastCopied();
		return last.text ? { text: last.text, payload: last.payload } : null;
	}
}

// openPasteSpecial opens the dialog once the clipboard is read; a failure is
// reported rather than left as an unhandled promise.
export function openPasteSpecial() {
	return showPasteSpecial().catch(() => {
		try { showToast("Paste Special could not open. Press Ctrl+V to paste."); } catch { /* no page to report on */ }
	});
}

async function showPasteSpecial() {
	if (!state.page?.rows.length || state.pivotResult) {
		showToast("Paste Special works on the cells of a connected table");
		return;
	}
	if (refuseSeparateCells("Paste Special")) return;
	// Formats alone may be allowed on a protected sheet; anything else is refused when pasted.
	if (editRefusal("content") && refuseEdit("format")) return;
	source = await readSource();
	if (!source || !source.text) {
		showToast("Nothing to paste. Copy some cells first.");
		return;
	}
	const fromHere = Boolean(readPayload(source.payload));
	elements.pasteSpecialModes.replaceChildren(...pasteModes.map((mode, index) => {
		const label = document.createElement("label");
		const input = document.createElement("input");
		input.type = "radio";
		input.name = "pasteSpecialMode";
		input.value = mode.id;
		input.checked = index === 0;
		// Only cells copied here carry formulas and formats.
		input.disabled = !fromHere && mode.id === "formats";
		const name = document.createElement("span");
		name.textContent = mode.label;
		const description = document.createElement("small");
		description.textContent = input.disabled ? "Only for cells copied in Gridline" : mode.description;
		label.append(input, name, description);
		return label;
	}));
	elements.pasteSpecialTranspose.checked = false;
	elements.pasteSpecialSkipBlanks.checked = false;
	elements.pasteSpecialSource.textContent = fromHere ? "Pasting cells copied in Gridline." : "Pasting text copied from another app: its values only.";
	elements.pasteSpecialDialog.showModal();
	elements.pasteSpecialModes.querySelector("input:checked")?.focus();
}

function submitPasteSpecial(event) {
	event.preventDefault();
	const pending = source;
	elements.pasteSpecialDialog.close();
	if (!pending) return;
	const mode = elements.pasteSpecialModes.querySelector("input:checked")?.value || "all";
	requestPaste(pending.text, pending.payload, {
		mode,
		transpose: elements.pasteSpecialTranspose.checked,
		skipBlanks: elements.pasteSpecialSkipBlanks.checked,
		direct: true,
	});
	elements.grid.focus({ preventScroll: true });
}

export function registerPasteSpecial() {
	if (!elements.pasteSpecialForm) return;
	elements.pasteSpecialForm.addEventListener("submit", submitPasteSpecial);
	elements.pasteSpecialCancel.addEventListener("click", () => elements.pasteSpecialDialog.close());
	onClosed(elements.pasteSpecialDialog, () => {
		source = null;
		elements.grid.focus({ preventScroll: true });
	});
}
