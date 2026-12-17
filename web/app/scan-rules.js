// When to ask before an action that reads every row of a very large table.
// Pure rules only; the dialog lives in scan-guard.js.
import { largeSourceRows } from "./pivot-draft.js";

// scanConfirmation is the question to ask before `what` runs over a table of
// `rows` rows, or null when no question is needed: the table is not large (or
// its size is unknown), or the person already agreed for this table this session.
export function scanConfirmation({ rows, what, approved }) {
	const count = Number(rows);
	if (!Number.isFinite(count) || count < largeSourceRows || approved) return null;
	const size = count >= 1_000_000_000 ? `${(count / 1_000_000_000).toFixed(1).replace(/\.0$/, "")} billion` : `${Math.round(count / 1_000_000).toLocaleString("en-US")} million`;
	return {
		title: "Read the whole table?",
		text: `${what} reads about ${size} rows in Snowflake. It can take a while and uses warehouse credits. A filter or search narrows it.`,
		confirm: "Continue",
	};
}
