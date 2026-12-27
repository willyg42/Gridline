# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability** ([direct link](https://github.com/willyg42/Gridline/security/advisories/new)). Do not open a public issue for security problems.

Include what you found, how to reproduce it, and the version (`gridline --version`). You can expect an acknowledgement within a few days. Fixes are released as soon as practical and credited to the reporter unless you prefer otherwise.

## Supported versions

Gridline is pre-1.0. Only the latest release receives security fixes. From 1.0, the policy in [CONTRIBUTING.md](CONTRIBUTING.md#after-10) applies.

## Security model

Understanding what Gridline does and does not protect helps you judge reports and deployments.

- **Local mode (default).** The server listens on the loopback interface only and rejects requests whose `Host` is not a loopback name or whose `Origin` is a different site, which blocks DNS-rebinding and cross-site requests. It also asks for an access token, so other accounts on the same computer cannot use your session; the desktop window opens no port at all. Anyone who can run code as you, or read your files, can still reach it.
- **Credentials.** You type Snowflake credentials into the local UI. They are held in server memory and sent only to Snowflake. If you choose "Remember this connection", secrets go to the password store of your operating system and everything else to `connections.json` in your user config directory; secrets are never written to that file, logs, or API responses.
- **Queries run as you.** Gridline issues read queries with your Snowflake identity, so Snowflake roles, row access policies, and masking policies apply. The browser sends structured query definitions, not SQL; the server validates identifiers, operators, and limits and builds parameterized SQL.
- **Optional background counts** write to a cache table that you name and own. They are off by default.
- **Hosted deployments** (`APP_DATA_MODE=snowflake`) use one service identity for every user and have no end-user authentication of their own; put them behind Snowflake endpoint authentication or an equivalent access layer. Do not expose a hosted instance to the public internet without one. Setting `GRIDLINE_LISTEN_ADDR` to a non-loopback address disables the loopback protections described above.
