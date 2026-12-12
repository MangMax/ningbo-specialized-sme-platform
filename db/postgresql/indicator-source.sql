ALTER TABLE enterprise_indicator_value
  ADD COLUMN source_row_id integer,
  ADD COLUMN source_uscc text,
  ADD CONSTRAINT indicator_source_identity_ck CHECK ((source_row_id IS NULL) = (source_uscc IS NULL));
