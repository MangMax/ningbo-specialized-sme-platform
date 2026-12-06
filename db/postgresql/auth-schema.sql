CREATE TABLE IF NOT EXISTS business.auth_user (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  email_verified boolean NOT NULL DEFAULT false,
  image text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  banned boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS business.auth_session (
  id text PRIMARY KEY,
  token text NOT NULL UNIQUE,
  user_id text NOT NULL REFERENCES business.auth_user(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  ip_address text,
  user_agent text
);
CREATE INDEX IF NOT EXISTS auth_session_user_id_idx ON business.auth_session (user_id);

CREATE TABLE IF NOT EXISTS business.auth_account (
  id text PRIMARY KEY,
  account_id text NOT NULL,
  provider_id text NOT NULL,
  user_id text NOT NULL REFERENCES business.auth_user(id) ON DELETE CASCADE,
  password text,
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  scope text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (provider_id, account_id)
);
CREATE INDEX IF NOT EXISTS auth_account_user_id_idx ON business.auth_account (user_id);

CREATE TABLE IF NOT EXISTS business.auth_verification (
  id text PRIMARY KEY,
  identifier text NOT NULL,
  value text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_verification_identifier_idx ON business.auth_verification (identifier);

CREATE TABLE IF NOT EXISTS business.auth_api_key (
  id text PRIMARY KEY,
  config_id text NOT NULL DEFAULT 'default',
  name text,
  start text,
  reference_id text NOT NULL REFERENCES business.auth_user(id) ON DELETE CASCADE,
  prefix text,
  key text NOT NULL,
  refill_interval integer,
  refill_amount integer,
  last_refill_at timestamptz,
  enabled boolean NOT NULL DEFAULT true,
  rate_limit_enabled boolean DEFAULT true,
  rate_limit_time_window integer,
  rate_limit_max integer,
  request_count integer DEFAULT 0,
  remaining integer,
  last_request timestamptz,
  expires_at timestamptz,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  permissions text,
  metadata text
);
CREATE INDEX IF NOT EXISTS auth_api_key_config_id_idx ON business.auth_api_key (config_id);
CREATE INDEX IF NOT EXISTS auth_api_key_reference_id_idx ON business.auth_api_key (reference_id);
CREATE INDEX IF NOT EXISTS auth_api_key_key_idx ON business.auth_api_key (key);
