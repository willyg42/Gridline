# Development Snowflake account

A disposable setup for testing Gridline against real Snowflake, with a spending
cap and nothing sensitive in this repository. It exists to answer questions the
demo provider and the unit tests cannot: that per-role row limits and masking
separate two people, that exact counts and deep paging work on a million rows,
and (optionally) that hosted identity works. Status: the five live tests
pass against a Standard-edition trial account.

## What it costs

| Part | Cost | Cap |
| --- | --- | --- |
| Warehouse queries (X-Small, suspends after 60 s, 300 s statement limit) | Minutes of compute for a whole test run | Resource monitor: 5 credits, suspends at 80 percent, stops at 100 percent |
| Storage (one million rows) | Negligible | Dropped by the teardown |
| Compute pool for the hosted probe (`spcs-pool.sql`, optional) | Bills while it exists, even idle | **No automatic cap.** Run it only when needed and tear it down the same day |

Use a trial account without a payment method attached and the worst outcome is a
suspended trial. Check the credit amount and the sign-up terms yourself.

## Steps

1. Create the account (you do this; sign-up and terms are yours).
2. Generate keys and settings, outside the repository:

   ```powershell
   scripts\devtest.ps1 init -Account <your account identifier>
   ```

   This creates `%USERPROFILE%\.gridline-dev\` with two private keys, a settings
   file, and `setup.rendered.sql`. The folder is limited to your user. The script
   refuses to use a folder inside the repository.
3. Open `setup.rendered.sql` in a Snowflake worksheet and run it as
   `ACCOUNTADMIN`. It contains public keys only. It creates the capped warehouse,
   two test people, a million-row table, and a secure view that limits rows and masks emails by role.
4. Run the live tests:

   ```powershell
   scripts\devtest.ps1 test
   ```

5. When finished, run `devtest/teardown.sql` as `ACCOUNTADMIN`. It drops every
   object this setup created, including the compute pool if you made one.

## Edition

This works on a Standard account: row-access and masking policies need Enterprise
edition, so the setup uses a secure view keyed on the querying role, which gives
the same per-person results. It does not test real policies. A trial created as
Enterprise could, and the live tests would not need to change.

## What the live tests check

- Ana has West and East rows (500000), Ben has North (250000), each by exact count.
- Ana sees real email addresses; Ben sees a mask.
- Grouping runs under each person's policies: two regions for Ana, one for Ben.
- A page 400000 rows deep returns a full page without any user-supplied key.
- A filter on a region outside a person's policy returns nothing.

## How credentials and account details are kept out

- **Nothing private is in the repo.** The account name, keys and the rendered SQL
  live only in `.gridline-dev` in your home folder. The tracked SQL has
  placeholders, and the test target is fixed to the `GRIDLINE_DEV` objects, so no
  account detail is needed in any file.
- **Ignore rules.** `.gitignore` excludes `.env` variants, key and certificate
  files, rendered SQL and the private folder, as a second layer.
- **Scanner.** `scripts/check-secrets.mjs` fails on private keys, signed tokens,
  cloud keys, secrets assigned literal values, real Snowflake hosts, and
  forbidden file names. It reports the file, line and rule, never the matched
  text. With `--values` it also looks for the literal account name, users and key
  bodies from your private settings anywhere in the files it scans.
- **When it runs.** In `scripts/test.ps1` and CI on every change; over all
  history in CI and before any release is built; on the release build folders
  before they are archived; and in `scripts\devtest.ps1 test` with your real
  values. Enable the commit hook once with
  `git config core.hooksPath .githooks`.
- **Test output.** Live test failures pass through `redactLive`, so driver errors
  that mention the account or a key path are scrubbed.
- **Release contents.** Archives hold the binary, `LICENSE`, `NOTICE` and
  `README.md`, built from the tagged source. No settings or keys are read at
  build time.

## The hosted-identity probe (optional)

Only after the warehouse tests pass and you have decided the probe is worth it.
Run `spcs-pool.sql`, deploy `spikes/callers-rights` into `GRIDLINE_DEV.SPIKE` as
`GRIDLINE_DEV_OWNER` following its README, record results in
`docs/archive/hosted-identity-spike.md`, then tear down.
