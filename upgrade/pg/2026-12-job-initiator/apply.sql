\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
  IF current_setting('server_version_num')::integer NOT BETWEEN 190000 AND 199999
    OR current_setting('server_encoding') <> 'UTF8' THEN
    RAISE EXCEPTION 'Job initiator upgrade requires UTF-8 PostgreSQL 19';
  END IF;
END
$$;
SET LOCAL search_path TO business, pg_catalog;

ALTER TABLE business.job
  ADD COLUMN IF NOT EXISTS initiated_by_type text,
  ADD COLUMN IF NOT EXISTS initiated_by_id text,
  ADD COLUMN IF NOT EXISTS initiated_via text,
  ADD COLUMN IF NOT EXISTS last_reopened_by_id text,
  ADD COLUMN IF NOT EXISTS last_reopened_via text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'business.job'::regclass AND conname = 'job_initiator_ck'
  ) THEN
    ALTER TABLE business.job ADD CONSTRAINT job_initiator_ck CHECK (
      (
        (initiated_by_type IS NULL AND initiated_by_id IS NULL AND initiated_via IS NULL)
        OR (
          initiated_by_type = 'admin'
          AND initiated_by_id IS NOT NULL
          AND length(btrim(initiated_by_id)) > 0
          AND initiated_via IN ('session', 'api_key')
        )
        OR (
          initiated_by_type = 'service'
          AND initiated_by_id IS NOT NULL
          AND initiated_by_id = 'scheduler:' || kind
          AND initiated_via = 'nitro_schedule'
        )
      ) IS TRUE
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'business.job'::regclass AND conname = 'job_reopened_by_ck'
  ) THEN
    ALTER TABLE business.job ADD CONSTRAINT job_reopened_by_ck CHECK (
      (
        (last_reopened_by_id IS NULL AND last_reopened_via IS NULL)
        OR (
          last_reopened_by_id IS NOT NULL
          AND length(btrim(last_reopened_by_id)) > 0
          AND last_reopened_via IN ('session', 'api_key')
        )
      ) IS TRUE
    );
  END IF;
END
$$;

COMMENT ON COLUMN business.job.initiated_by_type IS '首次发起主体类型：admin 或 service；历史未归属行保持 NULL。';
COMMENT ON COLUMN business.job.initiated_by_id IS '首次发起主体标识（管理员 userId 或 scheduler:<kind>）；历史未归属行保持 NULL。';
COMMENT ON COLUMN business.job.initiated_via IS '首次发起渠道：session、api_key 或 nitro_schedule；历史未归属行保持 NULL。';
COMMENT ON COLUMN business.job.last_reopened_by_id IS '最近一次原地重试授权的管理员 userId；未重试行保持 NULL。';
COMMENT ON COLUMN business.job.last_reopened_via IS '最近一次原地重试授权渠道：session 或 api_key；未重试行保持 NULL。';
COMMIT;
