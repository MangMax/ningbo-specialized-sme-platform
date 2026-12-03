ALTER TABLE enterprise_indicator_value
  ADD COLUMN formula text,
  ADD COLUMN numerator_id bigint REFERENCES enterprise_indicator_value(id),
  ADD COLUMN denominator_id bigint REFERENCES enterprise_indicator_value(id),
  ADD COLUMN unavailable_reason text;
COMMENT ON COLUMN enterprise_indicator_value.formula IS '计算时采用的公式；直接填报为空';
COMMENT ON COLUMN enterprise_indicator_value.numerator_id IS '计算时采用的研发费用材料值';
COMMENT ON COLUMN enterprise_indicator_value.denominator_id IS '计算时采用的营业收入材料值';
COMMENT ON COLUMN enterprise_indicator_value.unavailable_reason IS '当次无法计算的原因';
