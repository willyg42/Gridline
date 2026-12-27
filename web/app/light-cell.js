// A stand-in for a table cell, a row or what is inside one, for the rows of a
// large pivot that are not drawn. It is filled by the same code as a drawn
// cell and keeps what the rest of the page reads from one (its text, number,
// format, classes and what it is for), at a small part of the cost: nothing is
// laid out, and listeners, styles and drawings are left out.
const noStyle = { setProperty() {} };

class LightClasses {
	constructor(owner) { this.owner = owner; }
	list() { return this.owner.className ? this.owner.className.split(" ") : []; }
	contains(name) { return this.owner.className !== "" && ` ${this.owner.className} `.includes(` ${name} `); }
	add(...names) { for (const name of names) if (!this.contains(name)) this.owner.className += this.owner.className ? ` ${name}` : name; }
	remove(...names) { this.owner.className = this.list().filter((name) => !names.includes(name)).join(" "); }
	toggle(name, on = !this.contains(name)) {
		if (on) this.add(name);
		else this.remove(name);
		return on;
	}
	[Symbol.iterator]() { return this.list()[Symbol.iterator](); }
}

export class LightCell {
	constructor(tag = "td") {
		this.tag = tag;
		this.className = "";
		this.title = "";
		this.text = "";
		this.dataset = {};
		this.children = [];
		this.attributes = null;
	}

	get tagName() { return this.tag.toUpperCase(); }
	get classList() { return new LightClasses(this); }
	// Styles only matter where a cell is drawn.
	get style() { return noStyle; }

	get textContent() { return this.children.length ? this.children.reduce((text, child) => text + (child.textContent ?? child), this.text) : this.text; }
	set textContent(text) {
		this.text = String(text ?? "");
		if (this.children.length) this.children = [];
	}

	// A drawing in a cell (a trend) is light too.
	get ownerDocument() { return { createElementNS: (_, tag) => new LightCell(tag) }; }

	replaceChildren(...nodes) {
		this.text = "";
		this.children = nodes;
	}
	append(...nodes) { this.children.push(...nodes); }
	setAttribute(name, value) { (this.attributes ??= {})[name] = String(value); }
	getAttribute(name) { return this.attributes?.[name] ?? null; }
	removeAttribute(name) { if (this.attributes) delete this.attributes[name]; }
	addEventListener() {}

	// querySelectorAll finds what is inside by its tag or its class (button, .pivot-label).
	querySelectorAll(selector) {
		const wanted = (child) => (selector.startsWith(".") ? child.classList?.contains(selector.slice(1)) : child.tagName === selector.toUpperCase());
		return this.children.flatMap((child) => [...(wanted(child) ? [child] : []), ...(child.querySelectorAll?.(selector) || [])]);
	}
	querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

// newElement makes the cells of a pivot's row: drawn ones, or light ones while
// lightly() runs.
let light = false;
export const newElement = (tag) => (light ? new LightCell(tag) : document.createElement(tag));

// setExact keeps the full text of an amount drawn without its cents, for the
// formula bar: worked out at once for a drawn cell, when asked for a light one.
export function setExact(cell, textOf) {
	if (cell instanceof LightCell) cell.exact = textOf;
	else cell.dataset.exact = textOf();
}

// exactOf is that text, or "" when the cell shows its amount in full.
export const exactOf = (cell) => cell.exact?.() || cell.dataset?.exact || "";

// lightly runs `build` with every cell it makes a light one.
export function lightly(build) {
	const before = light;
	light = true;
	try {
		return build();
	} finally {
		light = before;
	}
}
