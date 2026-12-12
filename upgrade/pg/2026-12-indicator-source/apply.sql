\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path TO business, pg_catalog;
\ir ../../../db/postgresql/indicator-source.sql
\ir ../../../db/postgresql/indicator-source-comments.sql
COMMIT;
