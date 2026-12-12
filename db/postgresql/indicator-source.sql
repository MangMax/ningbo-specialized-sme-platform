ALTER TABLE enterprise_indicator_value ADD COLUMN source_row_id integer;
COMMENT ON COLUMN business.enterprise_indicator_value.source_row_id IS '旧源 enterprise_zjtx_summary 行号，列名见 locator；本地材料为空';
