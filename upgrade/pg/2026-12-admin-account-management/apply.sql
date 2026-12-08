\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
  IF current_setting('server_version_num')::integer NOT BETWEEN 190000 AND 199999
    OR current_setting('server_encoding') <> 'UTF8' THEN
    RAISE EXCEPTION 'Account management upgrade requires UTF-8 PostgreSQL 19';
  END IF;
END
$$;
\ir ../../../db/postgresql/auth-account-management.sql
COMMIT;
