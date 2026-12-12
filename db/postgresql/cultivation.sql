CREATE TABLE cultivation_membership (
  source_id numeric(20,0) PRIMARY KEY,
  enterprise_id bigint NOT NULL REFERENCES enterprise(id),
  library_code text,
  batch text,
  remark text
);
CREATE INDEX cultivation_membership_enterprise_idx ON cultivation_membership(enterprise_id);

CREATE TABLE cultivation_application (
  source_id integer PRIMARY KEY,
  enterprise_id bigint NOT NULL REFERENCES enterprise(id),
  declare_year integer
);
CREATE INDEX cultivation_application_enterprise_idx ON cultivation_application(enterprise_id, declare_year DESC NULLS LAST, source_id DESC);

CREATE TABLE mentoring_session (
  source_id integer PRIMARY KEY,
  application_id integer NOT NULL REFERENCES cultivation_application(source_id),
  round_number integer,
  conducted_at timestamp,
  issue_description text,
  next_step_suggestion text,
  organizer_opinion text,
  department_opinion text
);
CREATE INDEX mentoring_session_application_idx ON mentoring_session(application_id, round_number, conducted_at DESC NULLS LAST, source_id DESC);

COMMENT ON TABLE cultivation_membership IS '培育库成员关系，一企可有多条';
COMMENT ON COLUMN cultivation_membership.source_id IS '培育成员原单号 enterprise_cultivation_info.id';
COMMENT ON COLUMN cultivation_membership.enterprise_id IS '企业基础库编号';
COMMENT ON COLUMN cultivation_membership.library_code IS '培育库别原值';
COMMENT ON COLUMN cultivation_membership.batch IS '小巨人培育批次';
COMMENT ON COLUMN cultivation_membership.remark IS '小巨人培育备注';
COMMENT ON TABLE cultivation_application IS '企业历次申报，同年可有多条';
COMMENT ON COLUMN cultivation_application.source_id IS '申报原单号 enterprise_mentoring.id';
COMMENT ON COLUMN cultivation_application.enterprise_id IS '企业基础库编号';
COMMENT ON COLUMN cultivation_application.declare_year IS '申报年度，空值不参与最新年度选择';
COMMENT ON TABLE mentoring_session IS '申报对应的历次辅导，同轮可有多条';
COMMENT ON COLUMN mentoring_session.source_id IS '辅导原单号 enterprise_mentoring_detail_ai.id';
COMMENT ON COLUMN mentoring_session.application_id IS '所属申报原单号';
COMMENT ON COLUMN mentoring_session.round_number IS '辅导轮次';
COMMENT ON COLUMN mentoring_session.conducted_at IS '辅导时间，保留源端当地时间';
COMMENT ON COLUMN mentoring_session.issue_description IS '存在问题';
COMMENT ON COLUMN mentoring_session.next_step_suggestion IS '下一步辅导建议';
COMMENT ON COLUMN mentoring_session.organizer_opinion IS '承办人意见';
COMMENT ON COLUMN mentoring_session.department_opinion IS '处室意见';
