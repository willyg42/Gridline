### Added

- **Start Gridline when I sign in to this computer**, a switch in Scheduled exports, so that a weekly file or email no longer depends on remembering to open Gridline. It is off until you turn it on, needs no administrator, and says what is still needed: the computer on and awake, and you signed in to it. No window opens; the desktop app starts minimized.
- After such a start Gridline signs in to Snowflake by itself with a saved key pair, access token or password. The switch says beforehand when it cannot, as when you sign in on a page in your browser, and a schedule that is due then waits and says why. It never opens a sign-in page by itself.

### Changed

- Starting Gridline while it already runs shows the one that runs. A second one with the same saved files is no longer started, at another address either.

### Fixed

- Starting Gridline a second time could run a schedule that was due twice, or cut it short.
