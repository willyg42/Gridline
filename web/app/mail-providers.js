// The settings of common email providers, so a person with a personal account
// need not know a server's name or port. Each is as the provider's own help
// page gives it (read December 2026):
//   Gmail       support.google.com/mail/answer/7104828 and accounts/answer/185833
//   Outlook.com support.microsoft.com "POP, IMAP, and SMTP settings for Outlook.com"
//   Yahoo       help.yahoo.com/kb/SLN4075 and SLN15241
//   iCloud      support.apple.com/102525 and 102654
export const mailProviders = [
	{
		id: "gmail", name: "Gmail", host: "smtp.gmail.com", port: 587, security: "starttls", domain: /^(gmail|googlemail)\.com$/,
		note: "Gmail does not take your usual password here. Turn on 2-Step Verification, make an app password, and type or paste its 16 letters as Password. A work or school account may not offer one: ask its administrator.",
		link: { href: "https://myaccount.google.com/apppasswords", text: "Make a Gmail app password" },
	},
	{
		id: "outlook", name: "Outlook.com", host: "smtp-mail.outlook.com", port: 587, security: "starttls", domain: /^(outlook|hotmail|live|msn)\.[a-z.]+$/,
		note: "Outlook.com accounts now take only a sign-in that Gridline does not have, not a password, so sending from one is likely to be refused. Send from a Gmail, Yahoo or iCloud account, or through a company mail server.",
		link: null,
	},
	{
		id: "yahoo", name: "Yahoo", host: "smtp.mail.yahoo.com", port: 465, security: "tls", domain: /^(yahoo\.[a-z.]+|ymail\.com|rocketmail\.com)$/,
		note: "Yahoo does not take your usual password here. Make an app password under External connections in your account's security page, and enter it as Password.",
		link: { href: "https://login.yahoo.com/account/security", text: "Open Yahoo account security" },
	},
	{
		id: "icloud", name: "iCloud", host: "smtp.mail.me.com", port: 587, security: "starttls", domain: /^(icloud|me|mac)\.com$/,
		note: "iCloud does not take your usual password here. With two-factor authentication on, make an app-specific password under Sign-In and Security, and enter it as Password.",
		link: { href: "https://account.apple.com", text: "Open your Apple Account" },
	},
];

// providerOfAddress is the provider an address is at, or null.
export function providerOfAddress(address) {
	const domain = /^[^@\s]+@([^@\s]+)$/.exec(String(address || "").trim())?.[1]?.toLowerCase();
	return (domain && mailProviders.find((provider) => provider.domain.test(domain))) || null;
}

// providerOfHost is the provider whose server this is, or null.
export const providerOfHost = (host) => mailProviders.find((provider) => provider.host === String(host || "").trim().toLowerCase()) || null;

// appPassword is a password as sent: an app password of Gmail's is shown in
// groups of four with spaces that are not part of it.
export function appPassword(password, host) {
	const grouped = /^\s*([a-z]{4}\s+){3}[a-z]{4}\s*$/i.test(password);
	return grouped && providerOfHost(host)?.id === "gmail" ? password.replace(/\s+/g, "") : password;
}
