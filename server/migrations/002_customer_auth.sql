-- Customer authentication, sessions, saved delivery addresses, and order ownership

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS customer_sessions (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_hash   TEXT        NOT NULL UNIQUE,
  user_id      BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  ip           TEXT,
  user_agent   TEXT
);
CREATE INDEX IF NOT EXISTS customer_sessions_user_idx ON customer_sessions (user_id);
CREATE INDEX IF NOT EXISTS customer_sessions_expiry_idx ON customer_sessions (expires_at);

CREATE TABLE IF NOT EXISTS customer_addresses (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id        BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label          TEXT        NOT NULL DEFAULT 'Home' CHECK (label IN ('Home', 'Hostel / PG', 'Office', 'Other')),
  recipient_name TEXT        NOT NULL,
  phone          TEXT        NOT NULL,
  house          TEXT        NOT NULL,
  zone_id        BIGINT REFERENCES delivery_zones(id) ON DELETE SET NULL,
  custom_area    TEXT,
  landmark       TEXT,
  instructions   TEXT,
  is_default     BOOLEAN     NOT NULL DEFAULT FALSE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_addresses_user_idx ON customer_addresses (user_id, is_default DESC, id DESC);
CREATE TRIGGER trg_customer_addresses_updated
  BEFORE UPDATE ON customer_addresses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS user_id BIGINT REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS orders_user_created_idx ON orders (user_id, created_at DESC);
