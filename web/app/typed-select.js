// A closed list picks an option as its name is typed ("We" for Week), one
// change for each letter that moves it. Acting on each at once redraws the
// panel, which replaces the list, and the next letter starts a new word. The
// choice is acted on when the typing stops, or the list is left.
export const typedSettleMs = 900;

export function onSettledChange(select, act, { now = () => Date.now(), settle = typedSettleMs } = {}) {
	let typedAt = -Infinity;
	let timer = 0;
	const finish = () => {
		if (!timer) return;
		clearTimeout(timer);
		timer = 0;
		act(select.value);
	};
	const wait = () => {
		clearTimeout(timer);
		timer = setTimeout(finish, settle);
	};
	select.addEventListener("keydown", (event) => {
		if (event.key?.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
			typedAt = now();
			if (timer) wait();
		} else if (["Enter", "Tab", "Escape"].includes(event.key)) finish();
	});
	select.addEventListener("change", () => {
		if (now() - typedAt < settle) return wait();
		clearTimeout(timer);
		timer = 0;
		act(select.value);
	});
	select.addEventListener("blur", finish);
}
