ALTER TABLE enterprise_indicator_value
  ADD COLUMN formula text,
  ADD COLUMN numerator_id bigint REFERENCES enterprise_indicator_value(id),
  ADD COLUMN denominator_id bigint REFERENCES enterprise_indicator_value(id),
  ADD COLUMN unavailable_reason text;
