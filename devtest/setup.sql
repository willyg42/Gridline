-- Gridline development account: one isolated database, one tiny warehouse with a
-- hard credit cap, and two test people who see different rows of the same table.
--
-- This file holds no secrets. scripts/devtest.ps1 fills in the two public keys
-- and writes the result to a private folder outside the repository. Run that
-- rendered copy in a Snowflake worksheet as ACCOUNTADMIN, never this template.
--
-- Everything created here starts with GRIDLINE_DEV. devtest/teardown.sql removes
-- all of it. The test harness refuses to run against anything else.

USE ROLE ACCOUNTADMIN;

-- 1. The spending cap comes first. The warehouse is suspended automatically at
--    80 percent of the quota and stopped immediately at 100 percent. Raise the
--    number only on purpose. (This does not cover compute pools; see
--    devtest/spcs-pool.sql.)
CREATE RESOURCE MONITOR IF NOT EXISTS GRIDLINE_DEV_MONITOR
  WITH CREDIT_QUOTA = 5
  FREQUENCY = MONTHLY
  START_TIMESTAMP = IMMEDIATELY
  TRIGGERS ON 50 PERCENT DO NOTIFY
           ON 80 PERCENT DO SUSPEND
           ON 100 PERCENT DO SUSPEND_IMMEDIATE;

CREATE WAREHOUSE IF NOT EXISTS GRIDLINE_DEV_WH
  WAREHOUSE_SIZE = 'XSMALL'
  AUTO_SUSPEND = 60
  AUTO_RESUME = TRUE
  INITIALLY_SUSPENDED = TRUE
  STATEMENT_TIMEOUT_IN_SECONDS = 300
  RESOURCE_MONITOR = GRIDLINE_DEV_MONITOR;

-- 2. Roles. The owner builds and owns everything; the two test roles only read.
CREATE ROLE IF NOT EXISTS GRIDLINE_DEV_OWNER;
CREATE ROLE IF NOT EXISTS GRIDLINE_DEV_ANA_ROLE;
CREATE ROLE IF NOT EXISTS GRIDLINE_DEV_BEN_ROLE;
GRANT ROLE GRIDLINE_DEV_OWNER TO ROLE SYSADMIN;
GRANT CREATE DATABASE ON ACCOUNT TO ROLE GRIDLINE_DEV_OWNER;
GRANT USAGE ON WAREHOUSE GRIDLINE_DEV_WH TO ROLE GRIDLINE_DEV_OWNER;
GRANT USAGE ON WAREHOUSE GRIDLINE_DEV_WH TO ROLE GRIDLINE_DEV_ANA_ROLE;
GRANT USAGE ON WAREHOUSE GRIDLINE_DEV_WH TO ROLE GRIDLINE_DEV_BEN_ROLE;

-- 3. Two service users that sign in with a key pair only (no password exists).
CREATE USER IF NOT EXISTS GRIDLINE_DEV_ANA
  TYPE = SERVICE
  RSA_PUBLIC_KEY = '{{ANA_PUBLIC_KEY}}'
  DEFAULT_ROLE = GRIDLINE_DEV_ANA_ROLE
  DEFAULT_WAREHOUSE = GRIDLINE_DEV_WH;
CREATE USER IF NOT EXISTS GRIDLINE_DEV_BEN
  TYPE = SERVICE
  RSA_PUBLIC_KEY = '{{BEN_PUBLIC_KEY}}'
  DEFAULT_ROLE = GRIDLINE_DEV_BEN_ROLE
  DEFAULT_WAREHOUSE = GRIDLINE_DEV_WH;
GRANT ROLE GRIDLINE_DEV_ANA_ROLE TO USER GRIDLINE_DEV_ANA;
GRANT ROLE GRIDLINE_DEV_BEN_ROLE TO USER GRIDLINE_DEV_BEN;

-- 4. Data and policies, built by the owner role.
USE ROLE GRIDLINE_DEV_OWNER;
USE WAREHOUSE GRIDLINE_DEV_WH;
CREATE DATABASE IF NOT EXISTS GRIDLINE_DEV;
CREATE SCHEMA IF NOT EXISTS GRIDLINE_DEV.SALES;
CREATE SCHEMA IF NOT EXISTS GRIDLINE_DEV.GOVERNANCE;
CREATE SCHEMA IF NOT EXISTS GRIDLINE_DEV.SPIKE;
CREATE SCHEMA IF NOT EXISTS GRIDLINE_DEV.RAW;

-- Row-access and masking policies need Enterprise edition or higher. This setup
-- works on Standard by doing the same job with a secure view that filters and
-- masks by the querying role. Gridline reads the view like any table, and the
-- result differs per person in the same way. Real policies remain untested here.

-- A first run on Standard may have left a table where the view now goes.
DROP TABLE IF EXISTS GRIDLINE_DEV.SALES.ORDERS;

-- One million rows, fully deterministic: ORDER_ID is 0..999999 and REGION is
-- ORDER_ID modulo 4, so each region holds exactly 250000 rows. Nobody but the
-- owner can read this table.
CREATE OR REPLACE TABLE GRIDLINE_DEV.RAW.ORDERS_BASE AS
SELECT
  SEQ4()                                                   AS ORDER_ID,
  DECODE(MOD(SEQ4(), 4), 0, 'West', 1, 'East', 2, 'North', 'South') AS REGION,
  'customer' || SEQ4() || '@example.com'                   AS CUSTOMER_EMAIL,
  ROUND(MOD(SEQ4() * 37, 100000) / 100.0, 2)               AS AMOUNT,
  DATEADD(day, -MOD(SEQ4(), 365), DATE '2026-01-01')       AS ORDER_DATE
FROM TABLE(GENERATOR(ROWCOUNT => 1000000));

-- Who may see which region. Ana: West and East (500000 rows). Ben: North (250000).
CREATE OR REPLACE TABLE GRIDLINE_DEV.GOVERNANCE.REGION_ACCESS (ROLE_NAME STRING, REGION STRING);
INSERT INTO GRIDLINE_DEV.GOVERNANCE.REGION_ACCESS VALUES
  ('GRIDLINE_DEV_ANA_ROLE', 'West'),
  ('GRIDLINE_DEV_ANA_ROLE', 'East'),
  ('GRIDLINE_DEV_BEN_ROLE', 'North');

-- The source people open. Rows are limited to the querying role's regions, and
-- Ana sees real email addresses while everyone else sees a mask.
CREATE OR REPLACE SECURE VIEW GRIDLINE_DEV.SALES.ORDERS AS
SELECT
  O.ORDER_ID,
  O.REGION,
  CASE WHEN CURRENT_ROLE() = 'GRIDLINE_DEV_ANA_ROLE' THEN O.CUSTOMER_EMAIL ELSE '*** masked ***' END AS CUSTOMER_EMAIL,
  O.AMOUNT,
  O.ORDER_DATE
FROM GRIDLINE_DEV.RAW.ORDERS_BASE O
WHERE O.REGION IN (
  SELECT A.REGION FROM GRIDLINE_DEV.GOVERNANCE.REGION_ACCESS A WHERE A.ROLE_NAME = CURRENT_ROLE()
);

-- 5. Read access for the test people: the view only. They get no access to the
--    base table or to GOVERNANCE.
GRANT USAGE ON DATABASE GRIDLINE_DEV TO ROLE GRIDLINE_DEV_ANA_ROLE;
GRANT USAGE ON DATABASE GRIDLINE_DEV TO ROLE GRIDLINE_DEV_BEN_ROLE;
GRANT USAGE ON SCHEMA GRIDLINE_DEV.SALES TO ROLE GRIDLINE_DEV_ANA_ROLE;
GRANT USAGE ON SCHEMA GRIDLINE_DEV.SALES TO ROLE GRIDLINE_DEV_BEN_ROLE;
GRANT SELECT ON VIEW GRIDLINE_DEV.SALES.ORDERS TO ROLE GRIDLINE_DEV_ANA_ROLE;
GRANT SELECT ON VIEW GRIDLINE_DEV.SALES.ORDERS TO ROLE GRIDLINE_DEV_BEN_ROLE;

-- 6. Check: the owner is in neither region list, so the view shows it nothing.
USE ROLE GRIDLINE_DEV_OWNER;
SELECT COUNT(*) AS ROWS_VISIBLE_TO_OWNER FROM GRIDLINE_DEV.SALES.ORDERS;  -- expect 0
SELECT COUNT(*) AS ROWS_STORED FROM GRIDLINE_DEV.RAW.ORDERS_BASE;         -- expect 1000000
