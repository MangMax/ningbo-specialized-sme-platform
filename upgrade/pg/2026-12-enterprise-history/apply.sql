\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
  IF current_setting('server_version_num')::integer NOT BETWEEN 190000 AND 199999
    OR current_setting('server_encoding') <> 'UTF8' THEN
    RAISE EXCEPTION 'Enterprise history upgrade requires UTF-8 PostgreSQL 19';
  END IF;
END
$$;
SET LOCAL search_path TO business, pg_catalog;
\ir ../../../db/postgresql/enterprise-history-schema.sql
\ir ../../../db/postgresql/enterprise-history-comments.sql
COMMIT;
