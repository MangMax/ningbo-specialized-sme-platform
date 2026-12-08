ALTER TABLE business.auth_user ADD COLUMN IF NOT EXISTS account_manager boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN business.auth_user.account_manager IS '运维按人授予的浏览器账号管理资格，默认未授予。';

-- Serialize new credentials with disable-admin's update of the owner row.
CREATE OR REPLACE FUNCTION business.require_active_auth_owner() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  owner_id text;
BEGIN
  IF TG_TABLE_NAME = 'auth_session' THEN
    owner_id := NEW.user_id;
  ELSE
    owner_id := NEW.reference_id;
  END IF;
  PERFORM id FROM business.auth_user
  WHERE id = owner_id AND NOT banned
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE check_violation USING MESSAGE = 'Active account required';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER auth_session_active_owner
  BEFORE INSERT ON business.auth_session
  FOR EACH ROW EXECUTE FUNCTION business.require_active_auth_owner();
CREATE OR REPLACE TRIGGER auth_api_key_active_owner
  BEFORE INSERT ON business.auth_api_key
  FOR EACH ROW EXECUTE FUNCTION business.require_active_auth_owner();
