// The words beside "Start Gridline when I sign in to this computer": what it
// does, what is still needed for a schedule to run, and whether Gridline can
// sign in to Snowflake with nobody there. `state` is the server's answer
// (GET /api/v1/sign-in-start). No page or storage is touched here.

const demoConnection = "demo data";

// runNeeds says, a line each, what a run needs and what happens to one missed;
// with `state`, what starting at sign-in does too.
export function runNeeds(state = null) {
	return [
		"This computer on and awake at that time, with Gridline running. Keep it open on a laptop.",
		"A run missed happens once, when Gridline next starts.",
		...(state ? [`Started when you sign in to this computer, ${state.window ? "its window opens minimized" : "no window opens: start Gridline as usual to see it"}.${state.canQuit ? " It started by itself this time and runs in the background." : ""}`] : []),
	];
}

// startProblem says what is wrong with what is registered, or why it cannot be.
export function startProblem(state) {
	if (state.blocked === "system") return "Turned off in this computer's own list of startup apps. Turn Gridline on there to use it.";
	if (state.missing) return `Gridline has moved: this computer starts it from ${state.other}, where it no longer is. ${state.blocked === "temporary" ? temporary : "Turn this on to start it from where it is now."}`;
	if (state.other) return `This computer starts another copy of Gridline: ${state.other}. To start this one, turn it off and on again.`;
	return state.blocked === "temporary" ? temporary : "";
}

const temporary = "Gridline runs from a temporary folder, which this computer empties. Move it to a folder of its own and start it there to use this.";

const kept = { key_pair: "its key pair", pat: "its saved access token", password: "its saved password" };
const then = "After each start, open Gridline and connect; a schedule that is due waits until then and says so.";
const listed = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.join(""));

// signInText says whether the schedules' connections open by themselves after
// such a start, and what to do when they do not.
export function signInText(plan, schedules) {
	const names = [...new Set((schedules || []).filter((schedule) => !schedule.paused && schedule.connection).map((schedule) => schedule.connection))];
	const accounts = names.filter((name) => name !== demoConnection);
	const own = plan?.connection || "";
	const same = (name) => name.toLowerCase() === own.toLowerCase();
	const others = accounts.filter((name) => !same(name));
	// Nothing reads Snowflake, and nothing would sign in to it.
	if (!accounts.length && !own) return { text: "", alone: true };
	const lines = [];
	let alone = !others.length;
	if (own && (!accounts.length || accounts.some(same))) {
		if (plan.alone) lines.push(`It signs in to Snowflake by itself, to ${own} with ${kept[plan.method] || "its saved sign-in"}.${plan.method === "password" ? " If your account also asks for a code or an approval, it cannot, and a schedule that is due waits." : ""}`);
		else {
			alone = false;
			if (plan.why === "browser") lines.push(`It cannot sign in to Snowflake by itself: ${own} signs in on a page in your browser. ${then}`);
			else if (plan.why === "keyFile") lines.push(`It cannot sign in to Snowflake by itself: the key file of ${own} is not where it was. ${then}`);
			else lines.push(`It cannot sign in to Snowflake by itself: the ${plan.method === "password" ? "password" : plan.method === "pat" ? "access token" : "key"} of ${own} is not saved on this computer. Connect once with “Remember this connection” ticked, or connect after each start.`);
		}
	}
	if (others.length) {
		const it = others.length > 1 ? "them" : "it";
		lines.push(own
			? `Schedules on ${listed(others)} wait until you connect there: Gridline goes back to the saved connection used last, ${own}.`
			: `It cannot sign in to Snowflake by itself: ${listed(others)} is not saved as the connection to go back to. Connect to ${it} once with “Remember this connection” ticked, or connect after each start; a schedule that is due waits until then and says so.`);
	}
	if (own && plan.alone && names.includes(demoConnection)) lines.push("Schedules on demo data wait while it is connected.");
	return { text: lines.join(" "), alone };
}

// changedText says what turning it on or off did.
export function changedStartText(state) {
	if (state.on) return "Gridline starts by itself from the next time you sign in to this computer.";
	return `Gridline no longer starts when you sign in to this computer.${state.background ? " It is still running now." : ""}`;
}

// offerText is said once, with the first schedule made on this computer.
export const offerText = "So that you need not remember to open it, tick “Start Gridline when I sign in to this computer”.";

// offered says whether to say it: only where it would work and is not on.
export const offerable = (state, schedules) => Boolean(state) && !state.on && !state.blocked && schedules.length === 1;
