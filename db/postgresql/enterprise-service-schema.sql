CREATE TABLE IF NOT EXISTS business.enterprise_demand (
  source_id text PRIMARY KEY,
  enterprise_id bigint REFERENCES business.enterprise(id),
  type_ids text[] NOT NULL,
  type_names text[] NOT NULL,
  remark text,
  handling_status text,
  created_at timestamp,
  updated_at timestamp
);
CREATE INDEX IF NOT EXISTS enterprise_demand_owner_idx ON business.enterprise_demand(enterprise_id, source_id);

CREATE TABLE IF NOT EXISTS business.training_task (
  source_id text PRIMARY KEY,
  name text,
  scheduled_at timestamp,
  place text
);

CREATE TABLE IF NOT EXISTS business.training_assignment (
  source_id text PRIMARY KEY,
  enterprise_id bigint REFERENCES business.enterprise(id),
  task_id text,
  training_time timestamp,
  completion_state integer
);
CREATE INDEX IF NOT EXISTS training_assignment_owner_idx ON business.training_assignment(enterprise_id, source_id);

CREATE TABLE IF NOT EXISTS business.service_team_task (
  source_id text PRIMARY KEY,
  enterprise_id bigint REFERENCES business.enterprise(id),
  organization text,
  content text,
  submitted_at timestamp,
  status integer
);
CREATE INDEX IF NOT EXISTS service_team_task_owner_idx ON business.service_team_task(enterprise_id, source_id);

CREATE TABLE IF NOT EXISTS business.service_team_round (
  source_id text PRIMARY KEY,
  enterprise_id bigint REFERENCES business.enterprise(id),
  task_id text,
  contacted_at timestamp,
  feedback text,
  status integer,
  opinion text
);
CREATE INDEX IF NOT EXISTS service_team_round_owner_idx ON business.service_team_round(enterprise_id, source_id);

CREATE TABLE IF NOT EXISTS business.visit_transfer_order (
  id uuid PRIMARY KEY,
  batch_id uuid NOT NULL,
  enterprise_id bigint NOT NULL REFERENCES business.enterprise(id),
  visit_id integer NOT NULL REFERENCES business.enterprise_visit(source_id),
  district_code text NOT NULL REFERENCES business.enterprise_region(code),
  sender_id text NOT NULL,
  receiver_id text NOT NULL,
  items text[] NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','returned','approved','cancelled')),
  version integer NOT NULL CHECK (version > 0),
  UNIQUE (sender_id, batch_id, receiver_id),
  CHECK (sender_id <> receiver_id)
);
CREATE INDEX IF NOT EXISTS visit_transfer_order_owner_idx ON business.visit_transfer_order(receiver_id, status);

CREATE TABLE IF NOT EXISTS business.visit_transfer_event (
  order_id uuid NOT NULL REFERENCES business.visit_transfer_order(id),
  version integer NOT NULL,
  action text NOT NULL CHECK (action IN ('submit','return','resubmit','approve','cancel')),
  actor_id text NOT NULL,
  acted_at timestamptz NOT NULL DEFAULT now(),
  note text NOT NULL,
  PRIMARY KEY (order_id, version)
);
