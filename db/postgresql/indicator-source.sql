ALTER TABLE enterprise_indicator_value
  ADD COLUMN source_row_id integer,
  ADD COLUMN source_uscc text,
  ADD CONSTRAINT indicator_source_identity_ck CHECK ((source_row_id IS NULL) = (source_uscc IS NULL));
COMMENT ON COLUMN business.enterprise_indicator_value.source_uscc IS '观察时的规范化来源信用代码，区分归并企业的不同来源并识别源行换号';
COMMENT ON COLUMN business.enterprise_indicator_value.source_row_id IS '旧源 enterprise_zjtx_summary 行号，列名见 locator；本地材料为空';
