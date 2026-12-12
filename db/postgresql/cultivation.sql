CREATE TABLE IF NOT EXISTS cultivation_membership (
  source_id numeric(20,0) PRIMARY KEY,
  enterprise_id bigint REFERENCES enterprise(id),
  library_code text,
  batch text,
  remark text
);
CREATE INDEX IF NOT EXISTS cultivation_membership_enterprise_idx ON cultivation_membership(enterprise_id);

CREATE TABLE IF NOT EXISTS cultivation_application (
  source_id integer PRIMARY KEY,
  enterprise_id bigint REFERENCES enterprise(id),
  declare_year integer
);
CREATE INDEX IF NOT EXISTS cultivation_application_enterprise_idx ON cultivation_application(enterprise_id, declare_year DESC NULLS LAST, source_id DESC);

CREATE TABLE IF NOT EXISTS mentoring_session (
  source_id integer PRIMARY KEY,
  application_id integer REFERENCES cultivation_application(source_id),
  round_number integer,
  conducted_at timestamp,
  issue_description text,
  next_step_suggestion text,
  organizer_opinion text,
  department_opinion text
);
CREATE INDEX IF NOT EXISTS mentoring_session_application_idx ON mentoring_session(application_id, round_number, conducted_at DESC NULLS LAST, source_id DESC);
