CREATE TABLE business.job (
  id text COLLATE "C" PRIMARY KEY,
  kind text NOT NULL,
  params text NOT NULL,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'done', 'failed', 'cancelled')),
  progress text NOT NULL DEFAULT '{"done":0,"total":1}',
  result text,
  error text,
  created_at text COLLATE "C" NOT NULL,
  started_at text,
  finished_at text,
  claim_token uuid,
  cancel_requested boolean NOT NULL DEFAULT false,
  request_key text COLLATE "C",
  input_snapshot text,
  initiated_by_type text,
  initiated_by_id text,
  initiated_via text,
  last_reopened_by_id text,
  last_reopened_via text,
  CONSTRAINT job_initiator_ck CHECK (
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
  ),
  CONSTRAINT job_reopened_by_ck CHECK (
    (
      (last_reopened_by_id IS NULL AND last_reopened_via IS NULL)
      OR (
        last_reopened_by_id IS NOT NULL
        AND length(btrim(last_reopened_by_id)) > 0
        AND last_reopened_via IN ('session', 'api_key')
      )
    ) IS TRUE
  )
);
