CREATE TABLE IF NOT EXISTS business.enterprise_visit (
  source_id integer PRIMARY KEY,
  enterprise_id bigint NOT NULL REFERENCES business.enterprise(id),
  declare_year integer,
  visit_date date,
  visit_type integer,
  save_status integer,
  enterprise_appeal_record text,
  appeal_resolution_suggestion text
);
CREATE INDEX IF NOT EXISTS enterprise_visit_owner_idx
  ON business.enterprise_visit(enterprise_id, visit_date DESC, source_id DESC);

CREATE TABLE IF NOT EXISTS business.enterprise_transfer (
  source_id text PRIMARY KEY,
  enterprise_id bigint NOT NULL REFERENCES business.enterprise(id),
  transfer_no text NOT NULL,
  source_visit_id text,
  visit_link_status text NOT NULL CHECK (visit_link_status IN ('linked', 'missing', 'conflict')),
  review_status text NOT NULL,
  transfer_note text,
  review_comment text,
  submitted_at timestamp,
  reviewed_at timestamp,
  CHECK (source_visit_id IS NOT NULL OR visit_link_status = 'missing')
);
CREATE INDEX IF NOT EXISTS enterprise_transfer_owner_idx
  ON business.enterprise_transfer(enterprise_id, submitted_at DESC, source_id DESC);
