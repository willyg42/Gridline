-- OPTIONAL and the only part of the development setup that can keep costing
-- money: a compute pool bills for as long as it is up, and resource monitors do
-- not cover it. Run this only when you are about to run the hosted-identity
-- probe (spikes/callers-rights/README.md), and run devtest/teardown.sql, or at
-- least the two lines below, as soon as you are done.
--
--   ALTER COMPUTE POOL GRIDLINE_DEV_POOL STOP ALL;
--   DROP COMPUTE POOL GRIDLINE_DEV_POOL;
--
-- One smallest node, and it suspends itself after five idle minutes.
USE ROLE ACCOUNTADMIN;
CREATE COMPUTE POOL IF NOT EXISTS GRIDLINE_DEV_POOL
  MIN_NODES = 1
  MAX_NODES = 1
  INSTANCE_FAMILY = CPU_X64_XS
  AUTO_RESUME = TRUE
  AUTO_SUSPEND_SECS = 300;
GRANT USAGE, MONITOR ON COMPUTE POOL GRIDLINE_DEV_POOL TO ROLE GRIDLINE_DEV_OWNER;
GRANT BIND SERVICE ENDPOINT ON ACCOUNT TO ROLE GRIDLINE_DEV_OWNER;
-- Deploy the probe into GRIDLINE_DEV.SPIKE as GRIDLINE_DEV_OWNER (see the spike README).
