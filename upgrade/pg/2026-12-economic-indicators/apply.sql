\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path TO business, pg_catalog;
\ir ../../../db/postgresql/economic-indicator-schema.sql
\ir ../../../db/postgresql/economic-indicator-comments.sql
COMMIT;
