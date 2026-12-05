\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path TO business, pg_catalog;
\ir ../../../db/postgresql/indicator-calculation.sql
\ir ../../../db/postgresql/indicator-calculation-comments.sql
COMMIT;
